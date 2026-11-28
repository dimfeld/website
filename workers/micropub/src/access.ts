// Check the Cloudflare Access JWT on requests to the consent page.
// https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
//
// Access already blocks requests without a login. This check makes sure that a request really
// came through Access for this application, even if the Access setup changes later.

interface Jwk extends JsonWebKey {
  kid: string;
}

let keyCache:
  | { team: string; keys: Map<string, CryptoKey>; fetchedAt: number }
  | undefined;
const KEY_CACHE_MS = 60 * 60 * 1000;

function decodeBase64url(value: string) {
  let base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  let binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

async function signingKeys(team: string, refresh: boolean) {
  if (
    !refresh &&
    keyCache?.team === team &&
    Date.now() - keyCache.fetchedAt < KEY_CACHE_MS
  ) {
    return keyCache.keys;
  }

  let response = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!response.ok) {
    throw new Error(`Could not fetch Access keys: ${response.status}`);
  }
  let { keys } = (await response.json()) as { keys: Jwk[] };
  let imported = new Map<string, CryptoKey>();
  for (let jwk of keys) {
    imported.set(
      jwk.kid,
      await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      )
    );
  }
  keyCache = { team, keys: imported, fetchedAt: Date.now() };
  return imported;
}

export type AccessResult =
  | { ok: true; email: string }
  | { ok: false; reason: string };

/** Verify the `Cf-Access-Jwt-Assertion` header of a request. */
export async function verifyAccess(
  env: Env,
  request: Request
): Promise<AccessResult> {
  if (env.DEV_SKIP_ACCESS === 'true') {
    return { ok: true, email: 'local-dev' };
  }

  let team = env.ACCESS_TEAM_DOMAIN as string;
  let aud = env.ACCESS_AUD as string;
  if (!team || !aud) {
    return {
      ok: false,
      reason: 'Cloudflare Access is not configured for this Worker',
    };
  }

  let jwt = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!jwt) {
    return { ok: false, reason: 'Missing Cloudflare Access token' };
  }

  let parts = jwt.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'Malformed Cloudflare Access token' };
  }

  let header;
  let payload;
  let signature;
  try {
    header = JSON.parse(new TextDecoder().decode(decodeBase64url(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(decodeBase64url(parts[1])));
    signature = decodeBase64url(parts[2]);
  } catch {
    return { ok: false, reason: 'Malformed Cloudflare Access token' };
  }
  if (header?.alg !== 'RS256') {
    return { ok: false, reason: 'Unexpected token algorithm' };
  }

  let key = (await signingKeys(team, false)).get(header.kid);
  // The keys rotate; fetch them again once for an unknown key id.
  key ??= (await signingKeys(team, true)).get(header.kid);
  if (!key) {
    return { ok: false, reason: 'Unknown signing key' };
  }

  let valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signature,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) {
    return { ok: false, reason: 'Invalid token signature' };
  }

  let audiences: string[] = Array.isArray(payload.aud)
    ? payload.aud
    : [payload.aud];
  let now = Math.floor(Date.now() / 1000);
  if (!audiences.includes(aud)) {
    return { ok: false, reason: 'Token is for a different Access application' };
  }
  if (payload.iss !== `https://${team}`) {
    return { ok: false, reason: 'Token is from a different Access team' };
  }
  if (typeof payload.exp !== 'number' || payload.exp < now) {
    return { ok: false, reason: 'Token has expired' };
  }

  return { ok: true, email: payload.email ?? 'unknown' };
}
