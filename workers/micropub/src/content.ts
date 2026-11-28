// Read and write entries in the D1 `content` table.
import renderer, { RENDERER_VERSION } from '../../../src/lib/markdown.ts';
import { CHANNELS, type ContentStatus, type ContentType } from './types.ts';

export interface Entry {
  id: number;
  type: ContentType;
  slug: string;
  title: string | null;
  bodyMd: string;
  status: ContentStatus;
  publishedAt: string;
  updatedAt: string;
  tags: string[];
  meta: Record<string, unknown>;
  source: string;
  /** Increases on every write. Saves check it, so concurrent edits do not overwrite each other. */
  revision: number;
}

/** Thrown when an entry changed between reading and saving it. */
export class ConflictError extends Error {
  constructor() {
    super('The post changed while this request was saving it');
  }
}

interface Row {
  id: number;
  type: ContentType;
  slug: string;
  title: string | null;
  body_md: string;
  status: ContentStatus;
  published_at: string;
  updated_at: string;
  tags: string;
  meta: string;
  source: string;
  revision: number;
}

const COLUMNS =
  'id, type, slug, title, body_md, status, published_at, updated_at, tags, meta, source, revision';

function fromRow(row: Row): Entry {
  return {
    id: row.id,
    type: row.type,
    slug: row.slug,
    title: row.title,
    bodyMd: row.body_md,
    status: row.status,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    tags: JSON.parse(row.tags),
    meta: JSON.parse(row.meta),
    source: row.source,
    revision: row.revision,
  };
}

/** The site path of an entry. */
export function entryPath(type: ContentType, slug: string) {
  if (type === 'article') {
    return `/writing/${slug}`;
  } else if (type === 'note') {
    return `/notes/${slug}`;
  }
  let [year, month] = slug.split('-');
  return `/journals/${year}/${month}/${slug}`;
}

export function entryUrl(siteUrl: string, entry: Pick<Entry, 'type' | 'slug'>) {
  return new URL(entryPath(entry.type, entry.slug), siteUrl).toString();
}

/** The type and slug that a site URL points at, or null. */
export function parseEntryUrl(siteUrl: string, url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url, siteUrl);
  } catch {
    return null;
  }
  if (parsed.host !== new URL(siteUrl).host) {
    return null;
  }

  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname).replace(/\/$/, '');
  } catch {
    // A malformed percent escape.
    return null;
  }
  let m = path.match(/^\/writing\/(.+)$/);
  if (m) {
    return { type: 'article' as const, slug: m[1] };
  }
  m = path.match(/^\/notes\/(.+)$/);
  if (m) {
    return { type: 'note' as const, slug: m[1] };
  }
  m = path.match(/^\/journals\/\d{4}\/\d{2}\/(\d{4}-\d{2}-\d{2})$/);
  if (m) {
    return { type: 'update' as const, slug: m[1] };
  }
  return null;
}

export function channelOf(type: ContentType) {
  return CHANNELS.find((c) => c.type === type)!.uid;
}

/** Today's date (YYYY-MM-DD) in the site's time zone. */
export function localDate(timeZone: string, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** A slug in the style of the existing content: lowercase words joined by underscores. */
export function slugify(text: string) {
  let slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80)
    .replace(/_+$/, '');
  return slug || 'untitled';
}

let render: ReturnType<typeof renderer> | undefined;

function renderHtml(type: ContentType, slug: string, bodyMd: string) {
  render ??= renderer();
  return render(bodyMd, { url: entryPath(type, slug) });
}

export async function getEntry(
  db: D1Database,
  type: ContentType,
  slug: string
) {
  let row = await db
    .prepare(`SELECT ${COLUMNS} FROM content WHERE type = ?1 AND slug = ?2`)
    .bind(type, slug)
    .first<Row>();
  return row ? fromRow(row) : null;
}

/** `base`, or `base_2`, `base_3`… if an entry of that type already uses it. */
export async function uniqueSlug(
  db: D1Database,
  type: ContentType,
  base: string
) {
  let slug = base;
  for (let n = 2; await getEntry(db, type, slug); n++) {
    slug = `${base}_${n}`;
  }
  return slug;
}

export interface NewEntry {
  type: ContentType;
  slug: string;
  title: string | null;
  bodyMd: string;
  status: ContentStatus;
  publishedAt: string;
  tags: string[];
  meta: Record<string, unknown>;
}

export async function insertEntry(db: D1Database, entry: NewEntry) {
  let row = await db
    .prepare(
      `INSERT INTO content (type, slug, title, body_md, body_html, renderer_version, status,
          published_at, updated_at, tags, meta, source)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, 'micropub')
        RETURNING ${COLUMNS}`
    )
    .bind(
      entry.type,
      entry.slug,
      entry.title,
      entry.bodyMd,
      renderHtml(entry.type, entry.slug, entry.bodyMd),
      RENDERER_VERSION,
      entry.status,
      entry.publishedAt,
      JSON.stringify(entry.tags),
      JSON.stringify(entry.meta)
    )
    .first<Row>();
  return fromRow(row!);
}

/**
 * Save changes to an entry. The HTML is always rendered again. Throws ConflictError when the
 * entry was changed by another write since it was read.
 */
export async function saveEntry(db: D1Database, entry: Entry) {
  let result = await db
    .prepare(
      `UPDATE content SET title = ?3, body_md = ?4, body_html = ?5, renderer_version = ?6,
          status = ?7, published_at = ?8, updated_at = ?9, tags = ?10, meta = ?11,
          revision = revision + 1,
          modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?1 AND revision = ?2`
    )
    .bind(
      entry.id,
      entry.revision,
      entry.title,
      entry.bodyMd,
      renderHtml(entry.type, entry.slug, entry.bodyMd),
      RENDERER_VERSION,
      entry.status,
      entry.publishedAt,
      entry.updatedAt,
      JSON.stringify(entry.tags),
      JSON.stringify(entry.meta)
    )
    .run();
  if (result.meta.changes !== 1) {
    throw new ConflictError();
  }
  entry.revision += 1;
}

/** Recent entries, newest first, for `q=source` without a URL. */
export async function listEntries(
  db: D1Database,
  options: { type?: ContentType; limit: number; offset: number }
) {
  let sql = `SELECT ${COLUMNS} FROM content WHERE status != 'deleted'`;
  let params: unknown[] = [];
  if (options.type) {
    params.push(options.type);
    sql += ` AND type = ?${params.length}`;
  }
  params.push(options.limit, options.offset);
  sql += ` ORDER BY modified_at DESC LIMIT ?${params.length - 1} OFFSET ?${params.length}`;
  let { results } = await db
    .prepare(sql)
    .bind(...params)
    .all<Row>();
  return results.map(fromRow);
}
