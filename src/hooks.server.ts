import type { Handle } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { cache, env } from 'cloudflare:workers';

/**
 * Pages that render on request are cached by Workers Cache, in front of the Worker
 * (`cache.enabled` in wrangler.jsonc). Browsers keep a page for a minute; the shared cache keeps
 * it until it expires or a publish purges it.
 */
const PAGE_CACHE_CONTROL = `public, max-age=60, s-maxage=${7 * 24 * 60 * 60}`;

/**
 * Proxy the Plausible analytics script and events through this site, so that ad blockers do
 * not block them.
 *
 * This is a hook and not a route because @sveltejs/adapter-cloudflare 9.0.1 fails on a route
 * directory with a `.js` suffix (`src/routes/plas/script.js`).
 */
async function plausibleProxy(request: Request, pathname: string) {
  if (pathname === '/plas/script.js' && request.method === 'GET') {
    if (dev) {
      return new Response('', {
        headers: { 'content-type': 'application/javascript' },
      });
    }

    let response = await fetch('https://plausible.io/js/script.js');
    let result = new Response(response.body, response);
    result.headers.set('Cache-Control', 'public, max-age=86400');
    return result;
  }

  if (pathname === '/plas/event' && request.method === 'POST') {
    let headers = new Headers(request.headers);
    headers.delete('cookie');
    headers.delete('host');

    let response = await fetch('https://plausible.io/api/event', {
      method: 'POST',
      headers,
      body: request.body,
    });

    // Copy the response because the headers of a fetch response are immutable.
    return new Response(response.body, response);
  }
}

/** Constant-time string comparison, for secrets. */
function safeEqual(a: string, b: string) {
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

/**
 * Purge the Workers Cache when content changes. Only this Worker can purge its own cache, so
 * the Micropub Worker calls this route through a service binding, with the shared PURGE_SECRET.
 */
async function purgeCacheRoute(request: Request) {
  let secret = env.PURGE_SECRET;
  let header = request.headers.get('Authorization') ?? '';
  if (!secret || !safeEqual(header, `Bearer ${secret}`)) {
    return new Response('Forbidden', { status: 403 });
  }

  // The site is small, so every change purges everything.
  try {
    let result = await cache.purge({ purgeEverything: true });
    if (!result.success) {
      console.error('Cache purge failed', result.errors);
      return Response.json(result, { status: 502 });
    }
    return Response.json(result);
  } catch (e) {
    console.error('Cache purge failed', e);
    return Response.json(
      { success: false, errors: [{ code: 0, message: String(e) }] },
      { status: 502 }
    );
  }
}

export const handle: Handle = async ({ event, resolve }) => {
  if (
    event.url.pathname === '/__internal/purge-cache' &&
    event.request.method === 'POST'
  ) {
    return purgeCacheRoute(event.request);
  }

  if (event.url.pathname.startsWith('/plas/')) {
    let response = await plausibleProxy(event.request, event.url.pathname);
    if (response) {
      return response;
    }
  }

  let response = await resolve(event);

  // SvelteKit marks the JSON data for client navigation (`/__data.json`) as `private, no-store`.
  // This site has no per-user data, so that data is cached like the pages. The query string,
  // which SvelteKit uses to say what to load again, is part of the cache key.
  let isData = new URL(event.request.url).pathname.endsWith('/__data.json');
  let cacheControl = response.headers.get('Cache-Control');

  if (
    !dev &&
    event.request.method === 'GET' &&
    response.status === 200 &&
    (!cacheControl || (isData && cacheControl === 'private, no-store')) &&
    !response.headers.has('Set-Cookie')
  ) {
    response = new Response(response.body, response);
    response.headers.set('Cache-Control', PAGE_CACHE_CONTROL);
  }

  return response;
};
