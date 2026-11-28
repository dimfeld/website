import type { Handle } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { waitUntil } from 'cloudflare:workers';
import { contentVersion } from '#lib/server/content.js';

/** How long browsers keep a page. Short, so that new content shows up soon. */
const BROWSER_MAX_AGE = 60;
/** Change this to stop using every cached page, for example after a change to the key format. */
const CACHE_KEY_FORMAT = 2;
/** How long the edge cache keeps a page. Any content change makes it stale sooner. */
const EDGE_MAX_AGE = 7 * 24 * 60 * 60;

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

/** The edge cache for this data center. It is missing in some local setups. */
function edgeCache(): Cache | undefined {
  return typeof caches !== 'undefined'
    ? (caches as CacheStorage & { default?: Cache }).default
    : undefined;
}

/**
 * Pages that render on request are cached at the edge. The cache key holds the content version
 * from the database, so a change to any content makes every cached page stale without a purge.
 */
async function cachedResolve(
  event: Parameters<Handle>[0]['event'],
  resolve: Parameters<Handle>[0]['resolve']
) {
  let cache = dev ? undefined : edgeCache();
  let { request } = event;
  // Use the raw request URL. SvelteKit removes the `/__data.json` suffix from `event.url`, so
  // `event.url` is the same for a page and for the JSON data that client navigation loads.
  let url = new URL(request.url);
  if (
    !cache ||
    request.method !== 'GET' ||
    url.pathname.endsWith('.og-image.png')
  ) {
    return resolve(event);
  }

  let version = await contentVersion();
  let cacheKey = new Request(
    `${url.origin}/__page-cache/${CACHE_KEY_FORMAT}/${encodeURIComponent(version)}${url.pathname}${url.search}`
  );

  let cached = await cache.match(cacheKey);
  if (cached) {
    let response = new Response(cached.body, cached);
    response.headers.set('Cache-Control', `public, max-age=${BROWSER_MAX_AGE}`);
    response.headers.set('X-Page-Cache', 'hit');
    return response;
  }

  let response = await resolve(event);
  if (response.status !== 200 || response.headers.has('Set-Cookie')) {
    return response;
  }

  response = new Response(response.body, response);
  response.headers.set('Cache-Control', `public, max-age=${BROWSER_MAX_AGE}`);
  response.headers.set('X-Page-Cache', 'miss');

  let toCache = response.clone();
  toCache.headers.set('Cache-Control', `public, max-age=${EDGE_MAX_AGE}`);
  waitUntil(cache.put(cacheKey, toCache));

  return response;
}

export const handle: Handle = async ({ event, resolve }) => {
  if (event.url.pathname.startsWith('/plas/')) {
    let response = await plausibleProxy(event.request, event.url.pathname);
    if (response) {
      return response;
    }
  }

  return cachedResolve(event, resolve);
};
