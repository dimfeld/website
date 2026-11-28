import type { PageServerLoad } from './$types';
import { listContent, listContentWithBody } from '#lib/server/content.js';

const NUM_JOURNALS = 3;

export const load: PageServerLoad = async () => {
  let [latestPosts, latestNotes, journals, lastCreatedNote] = await Promise.all(
    [
      listContent('post', { limit: 3 }),
      listContent('note', { orderBy: 'updated', limit: 3 }),
      listContentWithBody('journal', { limit: NUM_JOURNALS + 1 }),
      listContent('note', { limit: 1 }),
    ]
  );

  return {
    latestPosts,
    latestNotes,
    latestJournals: journals.slice(0, NUM_JOURNALS),
    nextJournal: journals[NUM_JOURNALS]?.id,
    lastCreatedNote: lastCreatedNote[0],
  };
};
