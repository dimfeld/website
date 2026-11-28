// The Micropub endpoint: https://www.w3.org/TR/micropub/
import { Hono, type Context } from 'hono';
import {
  channelOf,
  entryUrl,
  getEntry,
  ConflictError,
  insertEntry,
  listEntries,
  localDate,
  parseEntryUrl,
  saveEntry,
  slugify,
  uniqueSlug,
  type Entry,
} from './content.ts';
import { checkMedia, MediaError, storeMedia } from './media.ts';
import { purgeSiteCache } from './site.ts';
import { authenticate, type TokenInfo } from './tokens.ts';
import { CHANNELS, type AppEnv, type ContentType } from './types.ts';

type Properties = Record<string, unknown[]>;

/** A Micropub error response. https://www.w3.org/TR/micropub/#error-response */
function mpError(
  c: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 409 | 410,
  error: string,
  description: string
) {
  return c.json({ error, error_description: description }, status);
}

class RequestError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 410,
    public error: string,
    message: string
  ) {
    super(message);
  }
}

interface ParsedRequest {
  /** 'create' for a new post, or the Micropub action. */
  action: 'create' | 'update' | 'delete' | 'undelete';
  url?: string;
  properties: Properties;
  replace?: Properties;
  add?: Properties;
  delete?: string[] | Properties;
  /** Files sent in a multipart create, by property name. */
  files: Record<string, File[]>;
  accessToken?: unknown;
}

/** Parse a form-encoded, multipart or JSON Micropub request. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Check that a value is an object whose values are all arrays, and copy it without a prototype. */
function propertyMap(value: unknown, what: string): Properties {
  if (!isObject(value)) {
    throw new RequestError(400, 'invalid_request', `${what} must be an object`);
  }
  let map: Properties = Object.create(null);
  for (let [key, values] of Object.entries(value)) {
    if (!Array.isArray(values)) {
      throw new RequestError(
        400,
        'invalid_request',
        `${what}.${key} must be an array`
      );
    }
    map[key] = values;
  }
  return map;
}

/** Parse a form-encoded, multipart or JSON Micropub request. */
async function parseRequest(c: Context<AppEnv>): Promise<ParsedRequest> {
  let contentType = c.req.header('Content-Type') ?? '';

  if (contentType.includes('application/json')) {
    let body: unknown = await c.req.json();
    if (!isObject(body)) {
      throw new RequestError(
        400,
        'invalid_request',
        'The body must be a JSON object'
      );
    }

    if (body.action !== undefined) {
      if (typeof body.action !== 'string' || typeof body.url !== 'string') {
        throw new RequestError(
          400,
          'invalid_request',
          'action and url must be strings'
        );
      }
      let del = body.delete;
      if (
        del !== undefined &&
        !(Array.isArray(del) && del.every((d) => typeof d === 'string'))
      ) {
        del = propertyMap(del, 'delete');
      }
      return {
        action: body.action as ParsedRequest['action'],
        url: body.url,
        properties: Object.create(null),
        replace:
          body.replace === undefined
            ? undefined
            : propertyMap(body.replace, 'replace'),
        add: body.add === undefined ? undefined : propertyMap(body.add, 'add'),
        delete: del as ParsedRequest['delete'],
        files: Object.create(null),
      };
    }

    if (!Array.isArray(body.type) || !body.type.includes('h-entry')) {
      throw new RequestError(
        400,
        'invalid_request',
        'Only h-entry posts are supported'
      );
    }
    return {
      action: 'create',
      properties: propertyMap(body.properties ?? {}, 'properties'),
      files: Object.create(null),
    };
  }

  // Form-encoded or multipart. `category[]` and repeated keys become arrays. Objects without a
  // prototype keep keys such as `__proto__` harmless.
  let form = await c.req.formData();
  let properties: Properties = Object.create(null);
  let files: Record<string, File[]> = Object.create(null);
  let fields: Record<string, string> = Object.create(null);

  for (let [rawKey, value] of form.entries()) {
    let key = rawKey.replace(/\[\]$/, '');
    if (value instanceof File) {
      if (key !== 'photo') {
        throw new RequestError(
          400,
          'invalid_request',
          `Files are only accepted as "photo"`
        );
      }
      (files[key] ??= []).push(value);
    } else if (
      key === 'h' ||
      key === 'action' ||
      key === 'url' ||
      key === 'access_token'
    ) {
      fields[key] = value;
    } else {
      (properties[key] ??= []).push(value);
    }
  }

  if (fields.action) {
    return {
      action: fields.action as ParsedRequest['action'],
      url: fields.url,
      properties: Object.create(null),
      files,
      accessToken: fields.access_token,
    };
  }

  if (fields.h && fields.h !== 'entry') {
    throw new RequestError(
      400,
      'invalid_request',
      'Only h=entry posts are supported'
    );
  }
  return {
    action: 'create',
    properties,
    files,
    accessToken: fields.access_token,
  };
}

/** The first value of a property as a string, from `"text"`, `{html}`, `{value}` or `{text}`. */
function textValue(value: unknown): string | undefined {
  if (value == null) {
    return undefined;
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'object') {
    let v = value as Record<string, unknown>;
    // HTML is kept as is: Markdown allows HTML.
    for (let key of ['markdown', 'html', 'text', 'value']) {
      if (typeof v[key] === 'string') {
        return v[key] as string;
      }
    }
  }
  return String(value);
}

function first(props: Properties | undefined, name: string) {
  return textValue(props?.[name]?.[0]);
}

function strings(props: Properties | undefined, name: string) {
  return (props?.[name] ?? [])
    .map(textValue)
    .filter((v): v is string => Boolean(v));
}

/** Markdown for photos given as URLs or `{value, alt}`. */
function photoMarkdown(props: Properties) {
  return (props.photo ?? [])
    .map((photo) => {
      if (typeof photo === 'string') {
        return `![](${photo})`;
      }
      let p = photo as { value?: string; alt?: string };
      return p.value ? `![${p.alt ?? ''}](${p.value})` : '';
    })
    .filter(Boolean);
}

function requireScope(token: TokenInfo, ...scopes: string[]) {
  if (!scopes.some((s) => token.scopes.has(s))) {
    throw new RequestError(
      403,
      'insufficient_scope',
      `Requires the ${scopes.join(' or ')} scope`
    );
  }
}

function joinBody(...parts: (string | undefined)[]) {
  let body = parts
    .map((p) => p?.trim())
    .filter(Boolean)
    .join('\n\n');
  return body ? `${body}\n` : '';
}

function typeForCreate(
  props: Properties,
  title: string | undefined
): ContentType {
  let channel = first(props, 'mp-channel');
  if (channel) {
    let match = CHANNELS.find((c) => c.uid === channel);
    if (!match) {
      throw new RequestError(
        400,
        'invalid_request',
        `Unknown mp-channel "${channel}"`
      );
    }
    return match.type;
  }
  return title ? 'note' : 'update';
}

/** Upload the photos of a multipart create and add their URLs to the `photo` property. */
async function addUploadedPhotos(env: Env, req: ParsedRequest) {
  for (let file of req.files.photo ?? []) {
    (req.properties.photo ??= []).push(await storeMedia(env, file));
  }
}

/** How often a write is tried when a concurrent write got in first. */
const WRITE_ATTEMPTS = 5;

/** A short random pause before a retry, so that concurrent writers do not collide again. */
function retryPause() {
  return new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 40));
}

function isUniqueViolation(e: unknown) {
  return String(e).includes('UNIQUE constraint failed');
}

/**
 * A YYYY-MM-DD date in the site time zone. A date-only value is kept as is; a timestamp is
 * converted. Without a value, today.
 */
function siteDate(env: Env, value: string | undefined) {
  if (!value) {
    return localDate(env.SITE_TIME_ZONE);
  }
  let dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  let date = new Date(dateOnly ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) {
    throw new RequestError(400, 'invalid_request', `Invalid date "${value}"`);
  }
  if (dateOnly) {
    // Reject dates such as 2026-02-31, which Date rolls over to March.
    if (date.toISOString().slice(0, 10) !== value) {
      throw new RequestError(400, 'invalid_request', `Invalid date "${value}"`);
    }
    return value;
  }
  return localDate(env.SITE_TIME_ZONE, date);
}

interface NewContent {
  publishedAt: string;
  body: string;
  status: Entry['status'];
  tags: string[];
  summary: string | undefined;
}

/**
 * Create the daily update for a date, or append to it when it exists. One update per day. An
 * append must have the same status as the update, so that draft text never appears in a
 * published update and the reverse.
 */
/**
 * Whether a create may go into the daily update `existing`. An append must have the same status,
 * so that draft text never appears in a published update and the reverse. A deleted update is
 * not overwritten: undelete it first.
 */
function checkUpdateDay(existing: Entry | null, status: Entry['status']) {
  if (!existing) {
    return;
  }
  if (existing.status === 'deleted') {
    throw new RequestError(
      400,
      'invalid_request',
      'The update for this day was deleted. Undelete it first.'
    );
  }
  if (existing.status !== status) {
    throw new RequestError(
      400,
      'invalid_request',
      existing.status === 'draft'
        ? 'The update for this day is a draft. Post this as a draft, or publish the update first.'
        : 'The update for this day is published. Post this without post-status=draft.'
    );
  }
}

/** Create the daily update for a date, or append to it when it exists. One update per day. */
async function createOrAppendUpdate(env: Env, update: NewContent) {
  for (let attempt = 1; ; attempt++) {
    try {
      let existing = await getEntry(env.DB, 'update', update.publishedAt);
      checkUpdateDay(existing, update.status);

      if (existing) {
        existing.bodyMd = joinBody(existing.bodyMd, update.body);
        existing.tags = [...new Set([...existing.tags, ...update.tags])];
        existing.updatedAt = localDate(env.SITE_TIME_ZONE);
        await saveEntry(env.DB, existing);
        return existing;
      }

      if (!update.body) {
        throw new RequestError(
          400,
          'invalid_request',
          'An update needs content'
        );
      }
      return await insertEntry(env.DB, {
        type: 'update',
        slug: update.publishedAt,
        title: null,
        bodyMd: update.body,
        status: update.status,
        publishedAt: update.publishedAt,
        tags: update.tags,
        meta: update.summary ? { summary: update.summary } : {},
      });
    } catch (e) {
      // Another write changed or created the update meanwhile: read it again and retry.
      if (
        attempt < WRITE_ATTEMPTS &&
        (e instanceof ConflictError || isUniqueViolation(e))
      ) {
        await retryPause();
        continue;
      }
      throw e;
    }
  }
}

/** Insert an article or note under a slug that no other entry of its type uses. */
async function insertWithUniqueSlug(
  env: Env,
  type: ContentType,
  baseSlug: string,
  title: string,
  content: NewContent
) {
  for (let attempt = 1; ; attempt++) {
    let slug = await uniqueSlug(env.DB, type, baseSlug);
    try {
      return await insertEntry(env.DB, {
        type,
        slug,
        title,
        bodyMd: content.body,
        status: content.status,
        publishedAt: content.publishedAt,
        tags: content.tags,
        meta: content.summary ? { summary: content.summary } : {},
      });
    } catch (e) {
      // A concurrent create took the same slug: pick the next free one.
      if (attempt < WRITE_ATTEMPTS && isUniqueViolation(e)) {
        await retryPause();
        continue;
      }
      throw e;
    }
  }
}

async function create(
  c: Context<AppEnv>,
  token: TokenInfo,
  req: ParsedRequest
) {
  // A token with only the draft scope may create drafts.
  requireScope(token, 'create', 'draft');
  let env = c.env;
  let props = req.properties;
  let title = first(props, 'name')?.trim() || undefined;
  let type = typeForCreate(props, title);
  let publishedAt = siteDate(env, first(props, 'published'));
  let status: Entry['status'] =
    first(props, 'post-status') === 'draft' || !token.scopes.has('create')
      ? 'draft'
      : 'published';

  // Check everything that can reject the post before storing any file.
  let photos = req.files.photo ?? [];
  if (photos.length) {
    requireScope(token, 'media', 'create');
    photos.forEach(checkMedia);
  }
  if (type === 'update') {
    checkUpdateDay(await getEntry(env.DB, 'update', publishedAt), status);
  }
  await addUploadedPhotos(env, req);

  let content: NewContent = {
    publishedAt,
    body: joinBody(first(props, 'content'), ...photoMarkdown(props)),
    status,
    tags: strings(props, 'category'),
    summary: first(props, 'summary'),
  };

  let entry =
    type === 'update'
      ? await createOrAppendUpdate(env, content)
      : await insertWithUniqueSlug(
          env,
          type,
          slugify(first(props, 'mp-slug') || title || 'untitled'),
          title ?? 'Untitled',
          content
        );

  c.executionCtx.waitUntil(purgeSiteCache(env));
  return c.body(null, 201, { Location: entryUrl(env.SITE_URL, entry) });
}

async function findEntry(env: Env, url: string | undefined) {
  let target = url ? parseEntryUrl(env.SITE_URL, url) : null;
  if (!target) {
    throw new RequestError(400, 'invalid_request', 'Missing or unknown url');
  }
  let entry = await getEntry(env.DB, target.type, target.slug);
  if (!entry) {
    throw new RequestError(404, 'not_found', 'No post at that url');
  }
  return entry;
}

/** Apply `replace`, `add` and `delete` to an entry. https://www.w3.org/TR/micropub/#update */
function applyUpdate(env: Env, entry: Entry, req: ParsedRequest) {
  let replace = req.replace ?? {};
  for (let [name, values] of Object.entries(replace)) {
    if (!Array.isArray(values)) {
      throw new RequestError(
        400,
        'invalid_request',
        `replace.${name} must be an array`
      );
    }
    let value = textValue(values[0]);
    if (name === 'content') {
      entry.bodyMd = joinBody(value);
    } else if (name === 'name') {
      entry.title =
        entry.type === 'update' ? null : value?.trim() || entry.slug;
    } else if (name === 'category') {
      entry.tags = strings(replace, 'category');
    } else if (name === 'summary') {
      entry.meta = { ...entry.meta, summary: value };
    } else if (name === 'post-status') {
      entry.status = value === 'draft' ? 'draft' : 'published';
    } else if (name === 'published') {
      if (entry.type === 'update') {
        throw new RequestError(
          400,
          'invalid_request',
          'The date of an update cannot change'
        );
      }
      entry.publishedAt = siteDate(env, value);
    } else {
      throw new RequestError(
        400,
        'invalid_request',
        `Cannot replace "${name}"`
      );
    }
  }

  let add = req.add ?? {};
  for (let [name, values] of Object.entries(add)) {
    if (!Array.isArray(values)) {
      throw new RequestError(
        400,
        'invalid_request',
        `add.${name} must be an array`
      );
    }
    if (name === 'category') {
      entry.tags = [...new Set([...entry.tags, ...strings(add, 'category')])];
    } else if (name === 'content') {
      // Not in the spec for a single-valued property: adding content appends it.
      entry.bodyMd = joinBody(entry.bodyMd, ...strings(add, 'content'));
    } else if (name === 'photo') {
      entry.bodyMd = joinBody(entry.bodyMd, ...photoMarkdown(add));
    } else {
      throw new RequestError(400, 'invalid_request', `Cannot add to "${name}"`);
    }
  }

  let del = req.delete;
  if (Array.isArray(del)) {
    for (let name of del) {
      if (name === 'category') {
        entry.tags = [];
      } else if (name === 'summary') {
        let { summary: _summary, ...rest } = entry.meta;
        entry.meta = rest;
      } else {
        throw new RequestError(
          400,
          'invalid_request',
          `Cannot delete "${name}"`
        );
      }
    }
  } else if (del) {
    for (let [name, values] of Object.entries(del)) {
      if (name !== 'category' || !Array.isArray(values)) {
        throw new RequestError(
          400,
          'invalid_request',
          `Cannot delete values of "${name}"`
        );
      }
      let remove = new Set(strings(del, 'category'));
      entry.tags = entry.tags.filter((t) => !remove.has(t));
    }
  }

  entry.updatedAt = localDate(env.SITE_TIME_ZONE);
}

async function handleAction(
  c: Context<AppEnv>,
  token: TokenInfo,
  req: ParsedRequest
) {
  // Check the scope before the lookup, so that a token cannot learn which posts exist.
  const ACTION_SCOPES: Record<string, string> = {
    update: 'update',
    delete: 'delete',
    undelete: 'undelete',
  };
  let scope = ACTION_SCOPES[req.action];
  if (!scope) {
    throw new RequestError(
      400,
      'invalid_request',
      `Unknown action "${req.action}"`
    );
  }
  requireScope(token, scope);

  let entry = await findEntry(c.env, req.url);

  if (req.action === 'update') {
    if (entry.status === 'deleted') {
      throw new RequestError(410, 'gone', 'The post was deleted');
    }
    applyUpdate(c.env, entry, req);
  } else if (req.action === 'delete') {
    if (entry.status !== 'deleted') {
      // Remember whether it was a draft, so that undelete restores it as one.
      entry.meta = { ...entry.meta, statusBeforeDelete: entry.status };
      entry.status = 'deleted';
    }
  } else if (req.action === 'undelete') {
    if (entry.status === 'deleted') {
      let { statusBeforeDelete, ...meta } = entry.meta;
      entry.status = statusBeforeDelete === 'draft' ? 'draft' : 'published';
      entry.meta = meta;
    }
  } else {
    throw new RequestError(
      400,
      'invalid_request',
      `Unknown action "${req.action}"`
    );
  }

  await saveEntry(c.env.DB, entry);
  c.executionCtx.waitUntil(purgeSiteCache(c.env));
  return c.body(null, 204);
}

/** An entry as Micropub properties, for `q=source`. */
function sourceOf(env: Env, entry: Entry) {
  let properties: Record<string, unknown[]> = {
    content: [entry.bodyMd],
    published: [entry.publishedAt],
    updated: [entry.updatedAt],
    category: entry.tags,
    'post-status': [entry.status === 'draft' ? 'draft' : 'published'],
    'mp-slug': [entry.slug],
    'mp-channel': [channelOf(entry.type)],
    url: [entryUrl(env.SITE_URL, entry)],
  };
  if (entry.title) {
    properties.name = [entry.title];
  }
  if (typeof entry.meta.summary === 'string') {
    properties.summary = [entry.meta.summary];
  }
  return { type: ['h-entry'], properties };
}

async function query(c: Context<AppEnv>, token: TokenInfo) {
  let env = c.env;
  let q = c.req.query('q');
  let config = {
    'media-endpoint': new URL('/media', env.ISSUER_URL).toString(),
    'syndicate-to': [],
    channels: CHANNELS.map(({ uid, name }) => ({ uid, name })),
    'post-types': [
      { type: 'note', name: 'Update or note' },
      { type: 'article', name: 'Article' },
      { type: 'photo', name: 'Photo' },
    ],
    q: ['config', 'source', 'syndicate-to', 'channel'],
  };

  if (q === 'config') {
    return c.json(config);
  } else if (q === 'syndicate-to') {
    return c.json({ 'syndicate-to': [] });
  } else if (q === 'channel') {
    return c.json({ channels: config.channels });
  } else if (q === 'source') {
    // Source data includes drafts and full text, so only clients that may edit can read it.
    requireScope(token, 'update');
    let url = c.req.query('url');
    if (url) {
      let entry = await findEntry(env, url);
      if (entry.status === 'deleted') {
        throw new RequestError(410, 'gone', 'The post was deleted');
      }
      let source = sourceOf(env, entry);
      let wanted = c.req.queries('properties[]') ?? c.req.queries('properties');
      if (wanted?.length) {
        source.properties = Object.fromEntries(
          Object.entries(source.properties).filter(([k]) => wanted!.includes(k))
        );
        return c.json({ properties: source.properties });
      }
      return c.json(source);
    }

    let channel = c.req.query('mp-channel') ?? c.req.query('channel');
    let type = channel
      ? CHANNELS.find((ch) => ch.uid === channel)?.type
      : undefined;
    if (channel && !type) {
      throw new RequestError(
        400,
        'invalid_request',
        `Unknown channel "${channel}"`
      );
    }
    let limit = Math.min(Math.max(Number(c.req.query('limit')) || 20, 1), 100);
    let offset = Math.max(Number(c.req.query('offset')) || 0, 0);
    let entries = await listEntries(env.DB, { type, limit, offset });
    return c.json({ items: entries.map((e) => sourceOf(env, e)) });
  }

  throw new RequestError(400, 'invalid_request', `Unknown query "${q ?? ''}"`);
}

export const micropub = new Hono<AppEnv>();

micropub.get('/', async (c) => {
  let token = await authenticate(c);
  if (!token) {
    return mpError(c, 401, 'unauthorized', 'A valid access token is required');
  }
  try {
    return await query(c, token);
  } catch (e) {
    if (e instanceof RequestError) {
      return mpError(c, e.status, e.error, e.message);
    }
    throw e;
  }
});

micropub.post('/', async (c) => {
  try {
    let req = await parseRequest(c);
    let token = await authenticate(c, req.accessToken);
    if (!token) {
      return mpError(
        c,
        401,
        'unauthorized',
        'A valid access token is required'
      );
    }

    if (req.action === 'create') {
      return await create(c, token, req);
    }
    return await handleAction(c, token, req);
  } catch (e) {
    if (e instanceof RequestError) {
      return mpError(c, e.status, e.error, e.message);
    }
    if (e instanceof ConflictError) {
      return mpError(c, 409, 'conflict', e.message);
    }
    if (e instanceof MediaError) {
      return mpError(c, 400, 'invalid_request', e.message);
    }
    if (e instanceof SyntaxError) {
      return mpError(
        c,
        400,
        'invalid_request',
        'The request body is not valid'
      );
    }
    throw e;
  }
});

/** The media endpoint. https://www.w3.org/TR/micropub/#media-endpoint */
export const media = new Hono<AppEnv>();

media.post('/', async (c) => {
  let form = await c.req.parseBody();
  let token = await authenticate(c, form.access_token);
  if (!token) {
    return mpError(c, 401, 'unauthorized', 'A valid access token is required');
  }
  if (!token.scopes.has('media') && !token.scopes.has('create')) {
    return mpError(c, 403, 'insufficient_scope', 'Requires the media scope');
  }

  let file = form.file;
  if (!(file instanceof File)) {
    return mpError(
      c,
      400,
      'invalid_request',
      'Send the file in a multipart "file" field'
    );
  }

  try {
    let url = await storeMedia(c.env, file);
    return c.body(null, 201, { Location: url });
  } catch (e) {
    if (e instanceof MediaError) {
      return mpError(c, 400, 'invalid_request', e.message);
    }
    throw e;
  }
});
