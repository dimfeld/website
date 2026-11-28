import type { PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { getContent } from '#lib/server/content.js';

export const load: PageServerLoad = async ({ params }) => {
  let post = await getContent('journal', params.id);
  if (!post) {
    error(404, 'Not found');
  }

  return { post };
};
