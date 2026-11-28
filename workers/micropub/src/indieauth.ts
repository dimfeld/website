// IndieAuth: https://indieauth.spec.indieweb.org/
//
// /auth          The authorization endpoint. GET checks the request and sends the browser to
//                /auth/consent. POST redeems a code for clients that only need to know who
//                the user is.
// /auth/consent  The approval page. Cloudflare Access protects it, and the Worker checks the
//                Access token too.
// /token         Exchanges a code for an access token (POST), checks a token (GET), and
//                revokes a token (POST with action=revoke).
import { Hono, type Context } from 'hono';
import { verifyAccess } from './access.ts';
import {
  issueToken,
  lookupToken,
  pkceChallenge,
  randomSecret,
  revokeToken,
  sha256Hex,
} from './tokens.ts';
import { SCOPES, type AppEnv } from './types.ts';

const CODE_LIFETIME_MS = 10 * 60 * 1000;

const SCOPE_LABELS: Record<string, string> = {
  create: 'Create posts',
  update: 'Edit posts',
  delete: 'Delete posts',
  undelete: 'Restore deleted posts',
  media: 'Upload images and files',
  draft: 'Create drafts only',
  profile: 'See your profile',
  email: 'See your email address',
};

function issuer(env: Env) {
  return new URL('/', env.ISSUER_URL).toString();
}

function me(env: Env) {
  return new URL('/', env.SITE_URL).toString();
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        ch
      ]!
  );
}

function page(title: string, body: string) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1rem; color: #1f2937; }
  h1 { font-size: 1.4rem; }
  code { background: #f3f4f6; padding: 0 0.25rem; border-radius: 4px; word-break: break-all; }
  fieldset { border: 1px solid #d1d5db; border-radius: 8px; margin: 1.5rem 0; }
  label { display: block; margin: 0.25rem 0; }
  button { font: inherit; padding: 0.5rem 1.25rem; border-radius: 6px; border: 1px solid #0f766e; margin-right: 0.5rem; cursor: pointer; }
  button.approve { background: #0f766e; color: white; }
  button.deny { background: white; color: #0f766e; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

function errorPage(
  c: Context<AppEnv>,
  status: 400 | 403 | 503,
  message: string
) {
  return c.html(
    page(
      'Authorization error',
      `<h1>Authorization error</h1><p>${escapeHtml(message)}</p>`
    ),
    status
  );
}

/** Whether a URL is allowed as a client_id: https (or http on localhost), no fragment. */
function validClientId(value: string | undefined): URL | null {
  if (!value) {
    return null;
  }
  try {
    let url = new URL(value);
    let local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
      return null;
    }
    if (url.hash || url.username || url.password) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

interface ClientInfo {
  name?: string;
  redirectUris: string[];
}

/** The client's metadata: a JSON document, or `<link rel="redirect_uri">` tags in HTML. */
/** Decode the HTML entities that can appear in attribute values and titles. */
function decodeEntities(value: string) {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi,
    (m, code: string) => {
      let lower = code.toLowerCase();
      if (lower.startsWith('#x')) {
        return String.fromCodePoint(parseInt(lower.slice(2), 16));
      }
      if (lower.startsWith('#')) {
        return String.fromCodePoint(parseInt(lower.slice(1), 10));
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? m;
    }
  );
}

/** A URL in a standard form for comparison, or null. */
function normalizeUrl(value: string) {
  try {
    return new URL(value).toString();
  } catch {
    return null;
  }
}

/** At most this much of a client's metadata document is read. */
const MAX_CLIENT_DOC_BYTES = 512 * 1024;

/** Read a response body as text, but stop after `limit` bytes. */
async function readLimited(response: Response, limit: number) {
  let reader = response.body?.getReader();
  if (!reader) {
    return '';
  }
  let chunks: Uint8Array[] = [];
  let size = 0;
  while (size < limit) {
    let { done, value } = await reader.read();
    if (done || !value) {
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel();
  let bytes = new Uint8Array(size);
  let offset = 0;
  for (let chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes.subarray(0, limit));
}

/**
 * The client's metadata, fetched from its client_id URL without following redirects: a JSON
 * document whose client_id matches, or `<link rel="redirect_uri">` tags in an HTML page.
 */
async function fetchClientInfo(
  clientId: URL,
  clientIdRaw: string
): Promise<ClientInfo> {
  try {
    let response = await fetch(clientId, {
      headers: { Accept: 'application/json, text/html;q=0.9' },
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      return { redirectUris: [] };
    }

    let type = response.headers.get('Content-Type') ?? '';
    let text = await readLimited(response, MAX_CLIENT_DOC_BYTES);
    if (type.includes('json')) {
      let json = JSON.parse(text) as {
        client_id?: unknown;
        client_name?: unknown;
        redirect_uris?: unknown;
      };
      // The document must describe this client.
      if (
        json.client_id !== clientIdRaw &&
        json.client_id !== clientId.toString()
      ) {
        return { redirectUris: [] };
      }
      let redirectUris = Array.isArray(json.redirect_uris)
        ? json.redirect_uris
            .filter((u): u is string => typeof u === 'string')
            .map((u) => normalizeUrl(u))
            .filter((u): u is string => u !== null)
        : [];
      let name =
        typeof json.client_name === 'string' ? json.client_name : undefined;
      return { name, redirectUris };
    }

    // HTMLRewriter parses the page in linear time (a regex here could backtrack badly).
    let redirectUris: string[] = [];
    let name = '';
    await new HTMLRewriter()
      .on('link[href]', {
        element(el) {
          let rel = (el.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
          let href = el.getAttribute('href');
          if (rel.includes('redirect_uri') && href) {
            try {
              redirectUris.push(
                new URL(decodeEntities(href), clientId).toString()
              );
            } catch {
              // Not a URL.
            }
          }
        },
      })
      .on('title', {
        text(chunk) {
          name += chunk.text;
        },
      })
      .transform(new Response(text))
      .arrayBuffer();
    name = decodeEntities(name.trim()).slice(0, 100);
    return { name: name || undefined, redirectUris };
  } catch {
    return { redirectUris: [] };
  }
}

/** A redirect URI is allowed on the client's own host, or when the client's metadata lists it. */
async function checkRedirectUri(
  clientId: URL,
  clientIdRaw: string,
  redirectUri: string | undefined
) {
  if (!redirectUri) {
    return { ok: false as const, client: { redirectUris: [] } };
  }
  let client = await fetchClientInfo(clientId, clientIdRaw);
  try {
    let redirect = new URL(redirectUri);
    if (redirect.origin === clientId.origin) {
      return { ok: true as const, client };
    }
  } catch {
    return { ok: false as const, client };
  }
  let normalized = normalizeUrl(redirectUri);
  return {
    ok: normalized !== null && client.redirectUris.includes(normalized),
    client,
  };
}

interface AuthRequest {
  clientId: URL;
  /** The client_id exactly as the client sent it. The token request must send the same value. */
  clientIdRaw: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes: string[];
  client: ClientInfo;
}

/** Check the parameters of an authorization request. Returns an error message or the request. */
async function parseAuthRequest(
  params: Record<string, string | undefined>,
  options: { checkClient: boolean }
) {
  let responseType = params.response_type ?? 'code';
  if (responseType !== 'code' && responseType !== 'id') {
    return 'Unsupported response_type';
  }
  let clientId = validClientId(params.client_id);
  if (!clientId) {
    return 'Missing or invalid client_id';
  }
  if (!params.redirect_uri || !normalizeUrl(params.redirect_uri)) {
    return 'Missing or invalid redirect_uri';
  }
  // Fetching the client's metadata costs a request to another site, so only the consent page,
  // behind Cloudflare Access, does it. /auth checks the syntax only.
  let client: ClientInfo = { redirectUris: [] };
  if (options.checkClient) {
    let redirect = await checkRedirectUri(
      clientId,
      params.client_id!,
      params.redirect_uri
    );
    if (!redirect.ok) {
      return 'The redirect_uri does not belong to this client';
    }
    client = redirect.client;
  }
  if (!params.state) {
    return 'Missing state';
  }
  if (!params.code_challenge || params.code_challenge_method !== 'S256') {
    return 'PKCE with code_challenge_method=S256 is required';
  }

  let known = new Set<string>([...SCOPES, 'profile', 'email']);
  let scopes = (params.scope ?? '').split(/\s+/).filter((s) => known.has(s));

  return {
    clientId,
    clientIdRaw: params.client_id!,
    redirectUri: params.redirect_uri!,
    state: params.state,
    codeChallenge: params.code_challenge,
    scopes,
    client,
  } satisfies AuthRequest;
}

function redirectTo(base: string, params: Record<string, string>) {
  let url = new URL(base);
  for (let [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

/** Check a code, its client, its redirect URI and the PKCE verifier, and mark it used. */
async function redeemCode(env: Env, form: Record<string, unknown>) {
  let text = (key: string) =>
    typeof form[key] === 'string' ? (form[key] as string) : '';
  let code = text('code');
  let verifier = text('code_verifier');
  if (!code || !verifier) {
    return null;
  }

  // Only a request with the right client, redirect URI and PKCE verifier uses up the code.
  return env.DB.prepare(
    `UPDATE auth_codes SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE code_hash = ?1 AND client_id = ?2 AND redirect_uri = ?3 AND code_challenge = ?4
        AND used_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      RETURNING client_id, scope, me`
  )
    .bind(
      await sha256Hex(code),
      text('client_id'),
      text('redirect_uri'),
      await pkceChallenge(verifier)
    )
    .first<{ client_id: string; scope: string; me: string }>();
}

function tokenError(
  c: Context<AppEnv>,
  error: string,
  description: string,
  status: 400 | 401 = 400
) {
  return c.json({ error, error_description: description }, status);
}

export const indieauth = new Hono<AppEnv>();

// Other sites must not show the consent page in a frame, where a click could approve a request
// without the user seeing it.
for (let path of ['/auth', '/auth/consent']) {
  indieauth.use(path, async (c, next) => {
    await next();
    c.res.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
    c.res.headers.set('X-Frame-Options', 'DENY');
  });
}

/** Authorization server metadata. https://indieauth.spec.indieweb.org/#indieauth-server-metadata */
indieauth.get('/.well-known/oauth-authorization-server', (c) => {
  let base = c.env.ISSUER_URL;
  return c.json({
    issuer: issuer(c.env),
    authorization_endpoint: new URL('/auth', base).toString(),
    token_endpoint: new URL('/token', base).toString(),
    revocation_endpoint: new URL('/token/revoke', base).toString(),
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...SCOPES, 'profile', 'email'],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: 'https://indieauth.spec.indieweb.org/',
  });
});

indieauth.get('/auth', async (c) => {
  // Syntax only. The consent page checks the redirect_uri against the client before anything
  // redirects to it.
  let request = await parseAuthRequest(c.req.query(), { checkClient: false });
  if (typeof request === 'string') {
    return errorPage(c, 400, request);
  }
  let consent = new URL('/auth/consent', c.req.url);
  consent.search = new URL(c.req.url).search;
  return c.redirect(consent.toString(), 302);
});

indieauth.get('/auth/consent', async (c) => {
  let access = await verifyAccess(c.env, c.req.raw);
  if (!access.ok) {
    return errorPage(c, 403, access.reason);
  }

  let params = c.req.query();
  let request = await parseAuthRequest(params, { checkClient: true });
  if (typeof request === 'string') {
    return errorPage(c, 400, request);
  }

  let clientName = request.client.name ?? request.clientId.host;
  let scopeList = request.scopes.length
    ? request.scopes
        .map(
          (s) =>
            `<label><input type="checkbox" name="scope" value="${escapeHtml(s)}" checked> ${escapeHtml(SCOPE_LABELS[s] ?? s)} <code>${escapeHtml(s)}</code></label>`
        )
        .join('\n')
    : '<p>No permissions: the app only learns that you are signed in.</p>';

  let hidden = [
    'client_id',
    'redirect_uri',
    'state',
    'code_challenge',
    'code_challenge_method',
  ]
    .map(
      (name) =>
        `<input type="hidden" name="${name}" value="${escapeHtml(params[name] ?? '')}">`
    )
    .join('\n');

  return c.html(
    page(
      `Sign in to ${clientName}`,
      `<h1>Allow <code>${escapeHtml(clientName)}</code> to use ${escapeHtml(me(c.env))}?</h1>
<p>App: <code>${escapeHtml(request.clientIdRaw)}</code><br>
Returns to: <code>${escapeHtml(request.redirectUri)}</code><br>
Signed in to Cloudflare Access as <code>${escapeHtml(access.email)}</code></p>
<form method="post" action="/auth/consent">
${hidden}
<fieldset><legend>Permissions</legend>
${scopeList}
</fieldset>
<button class="approve" type="submit" name="decision" value="approve">Allow</button>
<button class="deny" type="submit" name="decision" value="deny">Deny</button>
</form>`
    )
  );
});

indieauth.post('/auth/consent', async (c) => {
  let access = await verifyAccess(c.env, c.req.raw);
  if (!access.ok) {
    return errorPage(c, 403, access.reason);
  }
  // The approval form is only ever posted from this page.
  let origin = c.req.header('Origin');
  if (origin !== new URL(c.req.url).origin) {
    return errorPage(c, 403, 'The approval must come from the consent page');
  }

  let form = await c.req.parseBody({ all: true });
  let params: Record<string, string> = {};
  for (let [k, v] of Object.entries(form)) {
    if (typeof v === 'string') {
      params[k] = v;
    }
  }
  let approvedScopes = ([] as unknown[])
    .concat(form.scope ?? [])
    .filter((s): s is string => typeof s === 'string');

  let request = await parseAuthRequest(
    { ...params, scope: approvedScopes.join(' ') },
    { checkClient: true }
  );
  if (typeof request === 'string') {
    return errorPage(c, 400, request);
  }

  if (params.decision !== 'approve') {
    return c.redirect(
      redirectTo(request.redirectUri, {
        error: 'access_denied',
        state: request.state,
        iss: issuer(c.env),
      }),
      302
    );
  }

  let code = randomSecret();
  // Remove codes that can no longer be used.
  await c.env.DB.prepare(
    `DELETE FROM auth_codes
      WHERE used_at IS NOT NULL OR expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  ).run();
  await c.env.DB.prepare(
    `INSERT INTO auth_codes (code_hash, client_id, redirect_uri, scope, me, code_challenge,
        code_challenge_method, expires_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'S256', ?7)`
  )
    .bind(
      await sha256Hex(code),
      request.clientIdRaw,
      request.redirectUri,
      request.scopes.join(' '),
      me(c.env),
      request.codeChallenge,
      new Date(Date.now() + CODE_LIFETIME_MS).toISOString()
    )
    .run();

  return c.redirect(
    redirectTo(request.redirectUri, {
      code,
      state: request.state,
      iss: issuer(c.env),
    }),
    302
  );
});

/** Code redemption for clients that only need the user's identity. */
indieauth.post('/auth', async (c) => {
  let form = await c.req.parseBody();
  if (form.grant_type && form.grant_type !== 'authorization_code') {
    return tokenError(
      c,
      'unsupported_grant_type',
      'Only authorization_code is supported'
    );
  }
  let row = await redeemCode(c.env, form);
  if (!row) {
    return tokenError(
      c,
      'invalid_grant',
      'The code is invalid, expired or already used'
    );
  }
  return c.json({ me: row.me });
});

indieauth.post('/token', async (c) => {
  let form = await c.req.parseBody();

  // The older IndieAuth revocation form.
  if (form.action === 'revoke') {
    if (typeof form.token === 'string') {
      await revokeToken(c.env.DB, form.token);
    }
    return c.body(null, 200);
  }

  if (form.grant_type !== 'authorization_code') {
    return tokenError(
      c,
      'unsupported_grant_type',
      'Only authorization_code is supported'
    );
  }
  let row = await redeemCode(c.env, form);
  if (!row) {
    return tokenError(
      c,
      'invalid_grant',
      'The code is invalid, expired or already used'
    );
  }
  if (!row.scope) {
    return tokenError(
      c,
      'invalid_scope',
      'No scopes were approved; use the authorization endpoint'
    );
  }

  let token = await issueToken(c.env.DB, {
    clientId: row.client_id,
    scope: row.scope,
    me: row.me,
  });
  return c.json({
    access_token: token,
    token_type: 'Bearer',
    scope: row.scope,
    me: row.me,
  });
});

/** Token revocation. https://www.rfc-editor.org/rfc/rfc7009 */
indieauth.post('/token/revoke', async (c) => {
  let form = await c.req.parseBody();
  if (typeof form.token === 'string') {
    await revokeToken(c.env.DB, form.token);
  }
  return c.body(null, 200);
});

/** Token verification, as older Micropub servers do it. */
indieauth.get('/token', async (c) => {
  let header = c.req.header('Authorization');
  let token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
  let info = token ? await lookupToken(c.env.DB, token) : null;
  if (!info) {
    return tokenError(
      c,
      'invalid_token',
      'The token is invalid, revoked or expired',
      401
    );
  }
  return c.json({
    me: info.me,
    client_id: info.clientId,
    scope: [...info.scopes].join(' '),
  });
});
