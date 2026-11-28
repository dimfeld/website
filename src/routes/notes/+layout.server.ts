import type { LayoutServerLoad } from './$types';
import { listContent } from '#lib/server/content.js';
import { createTagsLookup } from '#lib/tags.js';

export const load: LayoutServerLoad = async () => {
  let notes = await listContent('note', { orderBy: 'updated' });
  return { notes, tags: createTagsLookup(notes) };
};
