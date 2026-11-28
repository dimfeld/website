// Random secrets, hashing, and bearer token checks.
import type { Context } from 'hono';
import type { AppEnv } from './types.ts';

function base64url(bytes: Uint8Array) {
  let binary = '';
  for (let b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** A random URL-safe secret with 256 bits of entropy. */
export function randomSecret(prefix = '') {
  return prefix + base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(value: string) {
  let digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

/** The PKCE S256 challenge for a code verifier. */
export async function pkceChallenge(verifier: string) {
  let digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier)
  );
  return base64url(new Uint8Array(digest));
}

/** Compare two strings in constant time. */
export function safeEqual(a: string, b: string) {
  let aBytes = new TextEncoder().encode(a);
  let bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export interface TokenInfo {
  id: number;
  me: string;
  clientId: string;
  scopes: Set<string>;
}

/** Store a new access token and return it. Only its hash is stored. */
export async function issueToken(
  db: D1Database,
  options: { clientId: string; scope: string; me: string; description?: string }
) {
  let token = randomSecret('mp_');
  await db
    .prepare(
      `INSERT INTO auth_tokens (token_hash, client_id, scope, me, description)
        VALUES (?1, ?2, ?3, ?4, ?5)`
    )
    .bind(
      await sha256Hex(token),
      options.clientId,
      options.scope,
      options.me,
      options.description ?? null
    )
    .run();
  return token;
}

/** Look up a token. Returns null when it is unknown, revoked or expired. */
export async function lookupToken(
  db: D1Database,
  token: string
): Promise<TokenInfo | null> {
  let row = await db
    .prepare(
      `SELECT id, client_id, scope, me FROM auth_tokens
        WHERE token_hash = ?1 AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
    )
    .bind(await sha256Hex(token))
    .first<{ id: number; client_id: string; scope: string; me: string }>();
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    me: row.me,
    clientId: row.client_id,
    scopes: new Set(row.scope.split(/\s+/).filter(Boolean)),
  };
}

export async function revokeToken(db: D1Database, token: string) {
  await db
    .prepare(
      `UPDATE auth_tokens SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE token_hash = ?1 AND revoked_at IS NULL`
    )
    .bind(await sha256Hex(token))
    .run();
}

/** The bearer token of a request: the Authorization header, or `access_token` in a form body. */
export function bearerToken(c: Context<AppEnv>, formToken?: unknown) {
  let header = c.req.header('Authorization');
  if (header?.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim();
  }
  return typeof formToken === 'string' && formToken ? formToken : null;
}

/** Check the request's token. Records when the token was last used. */
export async function authenticate(c: Context<AppEnv>, formToken?: unknown) {
  let token = bearerToken(c, formToken);
  if (!token) {
    return null;
  }
  let info = await lookupToken(c.env.DB, token);
  if (info) {
    c.executionCtx.waitUntil(
      c.env.DB.prepare(
        `UPDATE auth_tokens SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1`
      )
        .bind(info.id)
        .run()
    );
  }
  return info;
}
