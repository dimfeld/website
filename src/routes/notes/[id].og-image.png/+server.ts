import { error, type RequestHandler } from '@sveltejs/kit';
import { serveCardImage } from '#lib/og-image/generate.js';
import { getContent } from '#lib/server/content.js';

export const prerender = false;

export const GET: RequestHandler = async function GET({ params, url }) {
  let entry = await getContent('note', params.id!);
  if (!entry) {
    error(404, 'Not found');
  }

  return serveCardImage(entry, url);
};
