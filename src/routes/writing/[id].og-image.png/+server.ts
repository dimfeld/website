import { error, type RequestHandler } from '@sveltejs/kit';
import { serveCardImage } from '#lib/og-image/generate.js';
import { lookupContent, postSources } from '#lib/readPosts.js';

// Generated on request. The root layout turns on prerendering for everything else.
export const prerender = false;

export const GET: RequestHandler = async function GET({ params, url }) {
  let post = lookupContent(postSources, params.id!);
  if (!post) {
    error(404, 'Not found');
  }

  return serveCardImage(post, url);
};
