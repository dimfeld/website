/** The content types as the site's routes and components name them. */
export type PostType = 'post' | 'note' | 'journal';

/** An entry without its body, for lists. */
export interface PostInfo {
  /** The id in the URL: the slug of the entry. */
  id: string;
  type: PostType;
  /** 'pkm' for content that was imported from Logseq. Pages style it a little differently. */
  source?: 'pkm';
  title: string;
  tags: string[];
  /** YYYY-MM-DD */
  date: string;
  /** YYYY-MM-DD */
  updated?: string;
  summary?: string;
  frontPageSummary?: string;
  cardType?: string;
  cardImage?: string;
  cardImageFilter?: string;
  confidence?: string;
  status_code?: string;
}

/** An entry with its rendered HTML. */
export type Post = PostInfo & { content: string };

export function stripContent(p: Post): PostInfo {
  let { content: _content, ...rest } = p;
  return rest;
}
