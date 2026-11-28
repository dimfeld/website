import { error, type RequestHandler } from '@sveltejs/kit';
import { serveCardImage } from '#lib/og-image/generate.js';
import { lookupContent, noteSources } from '#lib/readPosts.js';

// Generated on request. The root layout turns on prerendering for everything else.
export const prerender = false;

export const GET: RequestHandler = async function GET({ params, url }) {
  let note = lookupContent(noteSources, params.id!);
  if (!note) {
    error(404, 'Not found');
  }

  return serveCardImage(note, url);
};
