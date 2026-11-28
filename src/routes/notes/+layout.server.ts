import { stripContent, readAllSources, noteSources } from '#lib/readPosts.js';
import type { Post } from '#lib/readPosts.js';
import { createTagsLookup, formatTag } from '#lib/tags.js';
import sorter from 'sorters';

export async function load() {
  let noteResponse = readAllSources(noteSources);

  let notes = noteResponse
    .sort(
      sorter(
        { value: (p: Post) => p.updated || p.date, descending: true },
        { value: (p: Post) => p.title }
      )
    )
    .map(stripContent);

  return { notes, tags: createTagsLookup(noteResponse) };
}
