// Import posts/, notes/ and pkm-pages/ into the D1 content table.
//
// Usage:
//   node --import tsx scripts/import-content/import.ts [--remote] [--dry-run] [--report <file>]
//
// Without --remote the import writes to the local D1 database that `pnpm dev` uses. With
// --remote it writes to the production database through wrangler's remote bindings, using your
// wrangler login. Rows are matched on (type, slug), so running the import again updates them.
// Running it again also overwrites any changes made to imported entries in the database.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import frontMatter from 'front-matter';
import { load } from 'cheerio/slim';
import { getPlatformProxy } from 'wrangler';
import renderer, { RENDERER_VERSION } from '../../src/lib/markdown.ts';
import { logseqHtmlToMarkdown } from './logseq-to-markdown.ts';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

type ContentType = 'article' | 'note' | 'update';

interface Entry {
  type: ContentType;
  slug: string;
  title: string | null;
  bodyMd: string;
  bodyHtml: string;
  status: 'published' | 'draft';
  publishedAt: string;
  updatedAt: string;
  tags: string[];
  meta: Record<string, unknown>;
  source: 'posts' | 'notes' | 'logseq';
  file: string;
  warnings: string[];
  /** Share of the old page's words found in the new HTML, for converted entries. */
  textMatch?: number;
}

interface Source {
  dir: string;
  ext: '.md' | '.html';
  type: ContentType;
  source: Entry['source'];
}

const SOURCES: Source[] = [
  { dir: 'posts', ext: '.md', type: 'article', source: 'posts' },
  { dir: 'notes', ext: '.md', type: 'note', source: 'notes' },
  { dir: 'pkm-pages/writing', ext: '.html', type: 'article', source: 'logseq' },
  { dir: 'pkm-pages/notes', ext: '.html', type: 'note', source: 'logseq' },
  { dir: 'pkm-pages/journals', ext: '.html', type: 'update', source: 'logseq' },
];

/** Front matter keys that have their own columns. The rest go into `meta`. */
const COLUMN_KEYS = new Set(['title', 'tags', 'date', 'updated', 'draft']);

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const dryRun = args.includes('--dry-run');
const reportIndex = args.indexOf('--report');
const reportPath = path.resolve(
  reportIndex >= 0 ? args[reportIndex + 1] : 'import-report.md'
);

/** front-matter turns date-like strings into Date objects; turn them back into YYYY-MM-DD. */
function dateString(value: unknown): string | undefined {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (value == null || value === '') {
    return undefined;
  }
  return String(value);
}

function urlFor(type: ContentType, slug: string) {
  if (type === 'article') {
    return `/writing/${slug}`;
  } else if (type === 'note') {
    return `/notes/${slug}`;
  }
  const [year, month] = slug.split('-');
  return `/journals/${year}/${month}/${slug}`;
}

/** The words in a page, with math removed (it renders differently on each side). */
function words(html: string) {
  let $ = load(html);
  $('.katex, .katex-display, eq, eqn').remove();
  return $.root()
    .text()
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** The share of the words in `a`, counted with repeats, that are also in `b`. */
function wordsFound(a: string[], b: string[]) {
  if (!a.length) {
    return 1;
  }
  let counts = new Map<string, number>();
  for (let w of b) {
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  let found = 0;
  for (let w of a) {
    let n = counts.get(w) ?? 0;
    if (n > 0) {
      found += 1;
      counts.set(w, n - 1);
    }
  }
  return found / a.length;
}

/**
 * How closely the words of the new HTML match the old HTML, checked in both directions: words
 * lost in conversion, and words that appear only in the new HTML (such as markup that became
 * visible text). 1 is an exact match.
 */
function textMatch(oldHtml: string, newHtml: string) {
  let oldWords = words(oldHtml);
  let newWords = words(newHtml);
  return Math.min(
    wordsFound(oldWords, newWords),
    wordsFound(newWords, oldWords)
  );
}

function listFiles(source: Source) {
  let dir = path.join(root, source.dir);
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(source.ext))
    .sort()
    .map((f) => path.join(dir, f));
}

/** Block ids that some page links to with `#uuid`. Only these are kept as anchors. */
function findLinkedBlockIds() {
  let ids = new Set<string>();
  for (let source of SOURCES) {
    for (let file of listFiles(source)) {
      let text = fs.readFileSync(file, 'utf8');
      for (let m of text.matchAll(
        /#([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g
      )) {
        ids.add(m[1]);
      }
    }
  }
  return ids;
}

function readEntries() {
  let render = renderer();
  let linkedBlockIds = findLinkedBlockIds();
  let entries: Entry[] = [];

  for (let source of SOURCES) {
    for (let file of listFiles(source)) {
      let slug = path.basename(file, source.ext);
      let { attributes, body } = frontMatter<Record<string, unknown>>(
        fs.readFileSync(file, 'utf8')
      );
      let warnings: string[] = [];

      let bodyMd: string;
      let oldHtml: string | undefined;
      if (source.ext === '.html') {
        oldHtml = body.trim();
        let converted = logseqHtmlToMarkdown(oldHtml, { linkedBlockIds });
        bodyMd = converted.markdown;
        warnings.push(...converted.warnings);
      } else {
        bodyMd = body.trim() + '\n';
      }

      let url = urlFor(source.type, slug);
      let bodyHtml = render(bodyMd, { url });

      let publishedAt = dateString(attributes.date);
      if (!publishedAt) {
        warnings.push(
          'No date in front matter; using the file modification date'
        );
        publishedAt = fs.statSync(file).mtime.toISOString().slice(0, 10);
      }

      let tags = String(attributes.tags ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      let meta: Record<string, unknown> = {};
      for (let [key, value] of Object.entries(attributes)) {
        if (!COLUMN_KEYS.has(key) && value != null && value !== '') {
          meta[key] = value instanceof Date ? dateString(value) : value;
        }
      }

      let title =
        source.type === 'update' ? null : String(attributes.title ?? slug);

      let entry: Entry = {
        type: source.type,
        slug,
        title,
        bodyMd,
        bodyHtml,
        status: attributes.draft ? 'draft' : 'published',
        publishedAt,
        updatedAt: dateString(attributes.updated) ?? publishedAt,
        tags,
        meta,
        source: source.source,
        file: path.relative(root, file),
        warnings,
      };

      if (oldHtml !== undefined) {
        entry.textMatch = textMatch(oldHtml, bodyHtml);
        if (entry.textMatch < 0.98) {
          warnings.push(
            `The old and new text match only ${(entry.textMatch * 100).toFixed(1)}%`
          );
        }
      }

      entries.push(entry);
    }
  }

  // Two files must not map to the same URL.
  let seen = new Map<string, Entry>();
  for (let entry of entries) {
    let key = `${entry.type}:${entry.slug}`;
    let other = seen.get(key);
    if (other) {
      throw new Error(
        `${entry.file} and ${other.file} both map to ${urlFor(entry.type, entry.slug)}`
      );
    }
    seen.set(key, entry);
  }

  return entries;
}

/** Entries that the import did not write because Micropub has edited them. */
let skipped: Entry[] = [];

async function write(entries: Entry[]) {
  let configPath = remote
    ? path.join(root, 'scripts/import-content/wrangler.remote.jsonc')
    : path.join(root, 'wrangler.jsonc');
  let proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath });
  try {
    let statement = proxy.env.DB.prepare(`
      INSERT INTO content (type, slug, title, body_md, body_html, renderer_version, status,
        published_at, updated_at, tags, meta, source)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
      ON CONFLICT (type, slug) DO UPDATE SET
        title = excluded.title,
        body_md = excluded.body_md,
        body_html = excluded.body_html,
        renderer_version = excluded.renderer_version,
        status = excluded.status,
        published_at = excluded.published_at,
        updated_at = excluded.updated_at,
        tags = excluded.tags,
        meta = excluded.meta,
        source = excluded.source,
        modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      -- Micropub increases the revision on every save. Never overwrite those edits.
      WHERE content.revision = 0
    `);

    // D1 runs a batch as one transaction. Small batches keep each request well under its limits.
    const BATCH_SIZE = 25;
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      let batch = entries
        .slice(i, i + BATCH_SIZE)
        .map((e) =>
          statement.bind(
            e.type,
            e.slug,
            e.title,
            e.bodyMd,
            e.bodyHtml,
            RENDERER_VERSION,
            e.status,
            e.publishedAt,
            e.updatedAt,
            JSON.stringify(e.tags),
            JSON.stringify(e.meta),
            e.source
          )
        );
      let results = await proxy.env.DB.batch(batch);
      results.forEach((result, j) => {
        if (result.meta.changes === 0) {
          skipped.push(entries[i + j]);
        }
      });
    }

    let counts = await proxy.env.DB.prepare(
      'SELECT type, status, count(*) AS n FROM content GROUP BY type, status ORDER BY type, status'
    ).all();
    return counts.results;
  } finally {
    await proxy.dispose();
  }
}

function writeReport(entries: Entry[], dbCounts: unknown[] | null) {
  let lines: string[] = [];
  lines.push(`# Content import report`, '');
  lines.push(
    `- Target: ${dryRun ? 'none (dry run)' : remote ? 'remote D1' : 'local D1'}`
  );
  lines.push(`- Renderer version: ${RENDERER_VERSION}`);
  lines.push(`- Entries: ${entries.length}`);
  for (let type of ['article', 'note', 'update'] as const) {
    let ofType = entries.filter((e) => e.type === type);
    lines.push(
      `  - ${type}: ${ofType.length} (${ofType.filter((e) => e.status === 'draft').length} drafts)`
    );
  }
  if (dbCounts) {
    lines.push(
      `- Rows in the database after the import: ${JSON.stringify(dbCounts)}`
    );
  }

  if (skipped.length) {
    lines.push(
      '',
      `## Not imported: edited through Micropub (${skipped.length})`,
      ''
    );
    for (let e of skipped) {
      lines.push(`- \`${e.file}\` → ${urlFor(e.type, e.slug)}`);
    }
  }

  let withWarnings = entries.filter((e) => e.warnings.length);
  lines.push('', `## Warnings (${withWarnings.length} entries)`, '');
  for (let e of withWarnings) {
    lines.push(`- \`${e.file}\` → ${urlFor(e.type, e.slug)}`);
    for (let w of e.warnings) {
      lines.push(`  - ${w}`);
    }
  }

  lines.push(
    '',
    '## All entries',
    '',
    '| URL | Type | Status | Source | Text match |',
    '| --- | --- | --- | --- | --- |'
  );
  for (let e of entries) {
    let match =
      e.textMatch === undefined ? '' : `${(e.textMatch * 100).toFixed(1)}%`;
    lines.push(
      `| ${urlFor(e.type, e.slug)} | ${e.type} | ${e.status} | ${e.source} | ${match} |`
    );
  }

  fs.writeFileSync(reportPath, lines.join('\n') + '\n');
}

let entries = readEntries();
let dbCounts = dryRun ? null : await write(entries);
writeReport(entries, dbCounts);

let warningCount = entries.filter((e) => e.warnings.length).length;
console.log(
  `${dryRun ? 'Checked' : 'Imported'} ${entries.length - skipped.length} entries; ${warningCount} with warnings; ${skipped.length} skipped because Micropub edited them. Report: ${reportPath}`
);
