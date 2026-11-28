import type { PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { getContent } from '#lib/server/content.js';

export const load: PageServerLoad = async ({ params }) => {
  let note = await getContent('note', params.path);
  if (!note) {
    error(404, 'Note not found');
  }

  return { note };
};
