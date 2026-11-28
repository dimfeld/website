import type { Handle } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';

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

export const handle: Handle = async ({ event, resolve }) => {
  if (event.url.pathname.startsWith('/plas/')) {
    let response = await plausibleProxy(event.request, event.url.pathname);
    if (response) {
      return response;
    }
  }

  return resolve(event);
};
