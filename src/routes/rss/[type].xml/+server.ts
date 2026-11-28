import { error, type RequestHandler } from '@sveltejs/kit';
import { load } from 'cheerio/slim';
import RSS from 'rss';
import sorter from 'sorters';
import type { Post } from '#lib/content-types.js';
import { contentPath, listContentWithBody } from '#lib/server/content.js';
import { transformLinkToAbsolute } from '#lib/transforms.js';

export const prerender = false;

const HOST = 'https://imfeld.dev';
const ITEMS = 20;

function formatPostHeader(post: Post) {
  let headerLines = [];

  if (post.tags?.length) {
    headerLines.push(`Tags: ${post.tags.join(', ')}`);
  }

  if (post.confidence) {
    headerLines.push(`Confidence: ${post.confidence}`);
  }

  return headerLines.length ? `<p>${headerLines.join('<br />\n')}</p>` : '';
}

async function feedPosts(type: string) {
  if (type === 'writing') {
    return {
      title: 'Writing',
      posts: await listContentWithBody('post', { limit: ITEMS }),
    };
  } else if (type === 'journals') {
    return {
      title: 'Notes',
      posts: await listContentWithBody('journal', { limit: ITEMS }),
    };
  } else if (type === 'notes') {
    return {
      title: 'Notes',
      posts: await listContentWithBody('note', { limit: ITEMS }),
    };
  } else if (type === 'all') {
    let lists = await Promise.all(
      (['post', 'note', 'journal'] as const).map((t) =>
        listContentWithBody(t, { limit: ITEMS })
      )
    );
    let posts = lists
      .flat()
      .sort(sorter({ value: 'date', descending: true }))
      .slice(0, ITEMS);
    return { title: 'All Content', posts };
  }

  error(404, 'Not found');
}

export const GET: RequestHandler = async function GET({ params }) {
  let type = params.type!;
  let { title, posts } = await feedPosts(type);

  let feed = new RSS({
    title: `Daniel Imfeld's blog - ${title}`,
    managingEditor: 'Daniel Imfeld',
    description: `Daniel Imfeld's Writing and Notes`,
    feed_url: `${HOST}/rss/${type}.xml`,
    site_url: HOST,
    copyright: 'Daniel Imfeld 2021',
    categories: ['technology', 'programming'],
    language: 'English',
  });

  for (let post of posts) {
    let path = contentPath(post.type, post.id);
    let fullUrl = `${HOST}${path}`;

    // Logseq pages never had the tags header.
    let header = post.source === 'pkm' ? '' : formatPostHeader(post);
    let $ = load(header + post.content);

    $('div[data-component]')
      .not('[data-no-fallback]')
      .filter((_i, el) => $(el).text().trim().length === 0)
      .append(
        `<p><a href="${fullUrl}">View this post on the website</a> for an interactive example.</p>`
      );

    // Feed readers need absolute URLs.
    $('a[href]').each((_i, el) => {
      el.attribs.href = transformLinkToAbsolute(el.attribs.href, path, HOST);
    });
    $('img[src]').each((_i, el) => {
      el.attribs.src = transformLinkToAbsolute(el.attribs.src, path, HOST);
    });

    feed.item({
      date: post.date,
      title: post.title,
      description: $.html(),
      url: fullUrl,
      categories: post.tags || [],
      // The URL stays the same when the entry is edited, so edits do not show up as new items.
      guid: fullUrl,
    });
  }

  return new Response(feed.xml(), {
    headers: {
      'Content-Type': 'application/rss+xml',
    },
  });
};
