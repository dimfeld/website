/** Bindings and settings that wrangler types does not list. */
declare global {
  interface Env {
    /** Shared with the site Worker; authorizes cache purges. */
    PURGE_SECRET?: string;
    /** Only for local development (.dev.vars): skip the Cloudflare Access check. */
    DEV_SKIP_ACCESS?: string;
  }
}

export type AppEnv = { Bindings: Env };

export type ContentType = 'article' | 'note' | 'update';
export type ContentStatus = 'published' | 'draft' | 'deleted';

/** Micropub channels (the mp-channel property), one for each kind of content on the site. */
export const CHANNELS: { uid: string; name: string; type: ContentType }[] = [
  { uid: 'writing', name: 'Writing', type: 'article' },
  { uid: 'notes', name: 'Notes', type: 'note' },
  { uid: 'journals', name: 'Daily updates', type: 'update' },
];

export const SCOPES = [
  'create',
  'update',
  'delete',
  'undelete',
  'media',
  'draft',
] as const;
