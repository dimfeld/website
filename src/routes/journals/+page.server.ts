import type { PageServerLoad } from './$types';
import { journalSources, readAllSources } from '#lib/readPosts.js';
import type { Post } from '#lib/readPosts.js';
import sorter from 'sorters';

export const load: PageServerLoad = () => {
  let journals = readAllSources(journalSources);
  let sortedJournals = journals.sort(
    sorter({ value: (p: Post) => p.date, descending: true })
  );

  return {
    journals: sortedJournals.slice(0, 30),
  };
};
