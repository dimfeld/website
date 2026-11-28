// Read site content from the D1 `content` table.
import { env, waitUntil } from 'cloudflare:workers';
import renderer, { RENDERER_VERSION } from '../markdown.js';
import { journalLink } from '../transforms.js';
import type { Post, PostInfo, PostType } from '../content-types.js';

type DbType = 'article' | 'note' | 'update';

const DB_TYPE: Record<PostType, DbType> = {
  post: 'article',
  note: 'note',
  journal: 'update',
};

const POST_TYPE: Record<DbType, PostType> = {
  article: 'post',
  note: 'note',
  update: 'journal',
};

/** The `meta` keys that PostInfo carries. Other keys stay in the database only. */
const META_KEYS = [
  'summary',
  'frontPageSummary',
  'cardType',
  'cardImage',
  'cardImageFilter',
  'confidence',
  'status_code',
] as const;

interface InfoRow {
  id: number;
  type: DbType;
  slug: string;
  title: string | null;
  published_at: string;
  updated_at: string;
  tags: string;
  meta: string;
  source: string;
}

interface BodyRow extends InfoRow {
  body_md: string;
  body_html: string;
  renderer_version: number;
}

const INFO_COLUMNS =
  'id, type, slug, title, published_at, updated_at, tags, meta, source';
const BODY_COLUMNS = `${INFO_COLUMNS}, body_md, body_html, renderer_version`;

/** The site path of an entry. */
export function contentPath(type: PostType, id: string) {
  if (type === 'post') {
    return `/writing/${id}`;
  } else if (type === 'note') {
    return `/notes/${id}`;
  }
  return journalLink(id);
}

function toInfo(row: InfoRow): PostInfo {
  let type = POST_TYPE[row.type];
  let meta = JSON.parse(row.meta) as Record<string, unknown>;
  let info: PostInfo = {
    id: row.slug,
    type,
    title: row.title ?? row.slug,
    tags: JSON.parse(row.tags),
    date: row.published_at,
    updated: row.updated_at === row.published_at ? undefined : row.updated_at,
  };

  if (row.source === 'logseq') {
    info.source = 'pkm';
  }

  for (let key of META_KEYS) {
    if (meta[key] != null) {
      info[key] = String(meta[key]);
    }
  }

  return info;
}

let render: ReturnType<typeof renderer> | undefined;

/** The HTML of an entry. Rendered again when it came from an older renderer version. */
function bodyHtml(row: BodyRow) {
  if (row.renderer_version >= RENDERER_VERSION) {
    return row.body_html;
  }

  render ??= renderer();
  let html = render(row.body_md, {
    url: contentPath(POST_TYPE[row.type], row.slug),
  });

  // Store the new HTML for later requests, without making this one wait.
  waitUntil(
    env.DB.prepare(
      `UPDATE content SET body_html = ?1, renderer_version = ?2
        WHERE id = ?3 AND renderer_version < ?2`
    )
      .bind(html, RENDERER_VERSION, row.id)
      .run()
      .catch((e) =>
        console.error('Could not store the rendered HTML', row.id, e)
      )
  );

  return html;
}

function toPost(row: BodyRow): Post {
  return { ...toInfo(row), content: bodyHtml(row) };
}

export interface ListOptions {
  /** Sort by 'published' (the default) or 'updated', newest first. */
  orderBy?: 'published' | 'updated';
  limit?: number;
  /** Only entries published on dates that start with this prefix, such as '2025-01-'. */
  datePrefix?: string;
}

function listQuery(columns: string, type: PostType, options: ListOptions) {
  let order = options.orderBy === 'updated' ? 'updated_at' : 'published_at';
  let sql = `SELECT ${columns} FROM content WHERE type = ?1 AND status = 'published'`;
  let params: unknown[] = [DB_TYPE[type]];

  if (options.datePrefix) {
    params.push(`${options.datePrefix}%`);
    sql += ` AND published_at LIKE ?${params.length}`;
  }

  sql += ` ORDER BY ${order} DESC, title ASC`;

  if (options.limit) {
    params.push(options.limit);
    sql += ` LIMIT ?${params.length}`;
  }

  return env.DB.prepare(sql).bind(...params);
}

/** Published entries of one type, without their bodies. */
export async function listContent(type: PostType, options: ListOptions = {}) {
  let { results } = await listQuery(INFO_COLUMNS, type, options).all<InfoRow>();
  return results.map(toInfo);
}

/** Published entries of one type, with their HTML. */
export async function listContentWithBody(
  type: PostType,
  options: ListOptions = {}
) {
  let { results } = await listQuery(BODY_COLUMNS, type, options).all<BodyRow>();
  return results.map(toPost);
}

/** One published entry, or null. */
export async function getContent(type: PostType, id: string) {
  let row = await env.DB.prepare(
    `SELECT ${BODY_COLUMNS} FROM content
      WHERE type = ?1 AND slug = ?2 AND status = 'published'`
  )
    .bind(DB_TYPE[type], id)
    .first<BodyRow>();
  return row ? toPost(row) : null;
}

export interface YearlyCounts {
  [year: string]: {
    [month: string]: number;
  };
}

/** The number of published journal entries in each month. */
export async function journalCounts() {
  let { results } = await env.DB.prepare(
    `SELECT substr(published_at, 1, 4) AS year, substr(published_at, 6, 2) AS month,
        count(*) AS n
      FROM content WHERE type = 'update' AND status = 'published'
      GROUP BY year, month`
  ).all<{ year: string; month: string; n: number }>();

  let counts: YearlyCounts = {};
  for (let { year, month, n } of results) {
    (counts[year] ??= {})[month] = n;
  }
  return counts;
}

/**
 * A value that changes whenever any content changes. Page caches use it in their keys, so a
 * change to content makes every cached page stale at once.
 */
export async function contentVersion() {
  let row = await env.DB.prepare(
    `SELECT value FROM site_state WHERE key = 'content_version'`
  ).first<{ value: string }>();
  return row?.value ?? '0';
}
