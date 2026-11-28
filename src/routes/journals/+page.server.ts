import type { PageServerLoad } from './$types';
import { listContentWithBody } from '#lib/server/content.js';

export const load: PageServerLoad = async () => {
  return { journals: await listContentWithBody('journal', { limit: 30 }) };
};
