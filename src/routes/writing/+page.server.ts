import type { PageServerLoad } from './$types';
import { listContent } from '#lib/server/content.js';
import { createTagsLookup } from '#lib/tags.js';

export const load: PageServerLoad = async () => {
  let posts = await listContent('post');
  return {
    posts,
    tags: createTagsLookup(posts),
  };
};
