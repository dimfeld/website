import { create_card, initSync } from '@dimfeld/create-social-card-wasm';
// Workers import `.wasm` files as compiled `WebAssembly.Module` objects. They cannot compile
// WebAssembly from bytes at runtime. The Cloudflare adapter makes this import also work in dev.
import wasmModule from '@dimfeld/create-social-card-wasm/create_social_card_wasm_bg.wasm';
import { read } from '$app/server';
import { dev } from '$app/env';
import { env, waitUntil } from 'cloudflare:workers';
import type { Post } from '#lib/content-types.js';
import bgImageUrl from './card-bg.png?no-inline';
import inconsolataMediumUrl from './Inconsolata-Medium.ttf?no-inline';
import inconsolataSemiBoldUrl from './Inconsolata-SemiBold.ttf?no-inline';

/** Change this when the card layout changes, so that cached images are generated again. */
const CARD_VERSION = 1;

/** Optional R2 bucket that stores generated cards. Add an `OG_IMAGES` binding in wrangler.jsonc to use it. */
function r2Bucket() {
  return (env as Partial<{ OG_IMAGES: R2Bucket }>).OG_IMAGES;
}

let initialized = false;
let assets: Promise<[Uint8Array, Uint8Array, Uint8Array]> | undefined;

function readAsset(url: string) {
  return read(url)
    .arrayBuffer()
    .then((b) => new Uint8Array(b));
}

function loadAssets() {
  if (!initialized) {
    // This version of wasm-bindgen takes the module directly, not `{ module }`.
    initSync(wasmModule);
    initialized = true;
  }

  assets ??= Promise.all([
    readAsset(inconsolataMediumUrl),
    readAsset(inconsolataSemiBoldUrl),
    readAsset(bgImageUrl),
  ]).catch((e) => {
    // Try again on the next request.
    assets = undefined;
    throw e;
  });

  return assets;
}

/** The values that change the image. The cache key is a hash of these. */
function cardInputs(post: Post) {
  let { title, date, updated, type } = post;
  return {
    version: CARD_VERSION,
    type,
    title,
    date: new Date(updated || date).toUTCString().slice(0, -13),
  };
}

async function cacheKey(inputs: ReturnType<typeof cardInputs>) {
  let data = new TextEncoder().encode(JSON.stringify(inputs));
  let digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

async function renderCard(inputs: ReturnType<typeof cardInputs>) {
  let { type, title, date } = inputs;
  let objType = type === 'note' ? 'Note' : 'Post';
  let [normal, bold, background] = await loadAssets();

  let config = {
    fonts: {
      normal,
      bold,
    },
    background,
    blocks: [
      {
        wrap: true,
        min_size: 8,
        max_size: 80,
        color: '62b3b2',
        h_align: 'left',
        v_align: 'center',
        rect: {
          top: 0,
          left: 0,
          right: 800,
          bottom: 418,
        },
        padding: {
          top: 20,
          bottom: 20,
          left: 20,
          right: 20,
        },
        text: [
          { font: 'normal', text: `let ${type} = ${objType} {` + '\n' },
          { font: 'normal', text: '  title: ' },
          { font: 'bold', text: `"${title}"`, color: '99c794' },
          { font: 'normal', text: ',\n' },
          { font: 'normal', text: '  author: ' },
          { font: 'bold', text: `"Daniel Imfeld"`, color: '99c794' },
          { font: 'normal', text: ',\n' },
          { font: 'normal', text: '  date: ' },
          { font: 'bold', text: `"${date}"`, color: '99c794' },
          {
            font: 'normal',
            text:
              '\n};\n\nbuild_post(' + type + ')\n  .and_then(render_content)',
          },
        ],
      },
    ],
  };

  return create_card(config) as Uint8Array;
}

function pngResponse(body: BodyInit, hash: string) {
  let headers: Record<string, string> = {
    'Content-Type': 'image/png',
    ETag: `"${hash}"`,
  };

  if (!dev) {
    // Workers Cache (in front of the Worker) keeps cards for 30 days, or until a publish purges
    // the cache. Browsers keep them for a day.
    headers['Cache-Control'] = 'public, max-age=86400, s-maxage=2592000';
  }

  return new Response(body, { headers });
}

/**
 * Return the social card PNG for a post: from R2 when an `OG_IMAGES` binding exists and the card
 * is stored there, otherwise a new render. Keys are hashes of the card contents, so a changed
 * title or date makes a new image.
 */
export async function serveCardImage(post: Post) {
  let inputs = cardInputs(post);
  let hash = await cacheKey(inputs);
  let bucket = r2Bucket();

  let stored = await bucket?.get(`og-image/${hash}.png`);
  if (stored) {
    return pngResponse(stored.body, hash);
  }

  let rendered = await renderCard(inputs);
  let png = rendered.buffer.slice(
    rendered.byteOffset,
    rendered.byteOffset + rendered.byteLength
  ) as ArrayBuffer;
  if (bucket) {
    waitUntil(
      bucket.put(`og-image/${hash}.png`, png, {
        httpMetadata: { contentType: 'image/png' },
      })
    );
  }

  return pngResponse(png, hash);
}
