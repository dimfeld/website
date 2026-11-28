import type { LayoutServerLoad } from './$types';
import { journalCounts } from '#lib/server/content.js';

export type { YearlyCounts } from '#lib/server/content.js';

export const load: LayoutServerLoad = async () => {
  return { counts: await journalCounts() };
};
