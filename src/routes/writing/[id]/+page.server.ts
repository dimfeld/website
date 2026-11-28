import type { PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { getContent } from '#lib/server/content.js';

export const load: PageServerLoad = async ({ params }) => {
  let post = await getContent('post', params.id);
  if (!post) {
    error(404, 'Not found');
  }

  return { post };
};
