import type { PageServerLoad } from './$types';
import { listContentWithBody } from '#lib/server/content.js';

export const load: PageServerLoad = async ({ params }) => {
  let { year, month } = params;
  return {
    posts: await listContentWithBody('journal', {
      datePrefix: `${year}-${month}-`,
    }),
  };
};
