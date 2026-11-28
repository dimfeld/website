import { error, type RequestHandler } from '@sveltejs/kit';
import { noteSources, lookupContent } from '#lib/readPosts.js';
import md from '#lib/markdown.js';

export const GET: RequestHandler = async function GET({ params }) {
  let path = params.path ?? '';
  if (path.endsWith('.json')) {
    path = path.slice(0, -5);
  }
  let note = await lookupContent(noteSources, path);
  if (!note) {
    error(404, 'Note not found');
  }

  const renderer = md();

  let content =
    note.format === 'md'
      ? renderer(note.content, {
          url: `/notes/${note.id}`,
        })
      : note.content;
  note = {
    ...note,
    content,
  };

  return Response.json({ note });
};
