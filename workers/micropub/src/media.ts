// Store uploaded files in the R2 `images` bucket, served at MEDIA_URL (images.imfeld.dev).
import { localDate } from './content.ts';

const ALLOWED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'video/mp4',
  'video/quicktime',
]);

/** 25 MB. Larger files are refused. */
const MAX_SIZE = 25 * 1024 * 1024;

export class MediaError extends Error {}

function safeName(name: string) {
  let cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(-80);
  return cleaned || 'file';
}

/** Store a file and return its public URL. */
export async function storeMedia(env: Env, file: File) {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new MediaError(`Unsupported file type: ${file.type || 'unknown'}`);
  }
  if (file.size > MAX_SIZE) {
    throw new MediaError(`File is larger than ${MAX_SIZE / 1024 / 1024} MB`);
  }

  let [year, month] = localDate(env.SITE_TIME_ZONE).split('-');
  let id = crypto.randomUUID().slice(0, 8);
  let key = `media/${year}/${month}/${id}-${safeName(file.name)}`;

  await env.IMAGES.put(key, await file.arrayBuffer(), {
    httpMetadata: {
      contentType: file.type,
      // The key is unique, so the file never changes.
      cacheControl: 'public, max-age=31536000, immutable',
    },
  });

  return new URL(key, `${env.MEDIA_URL}/`).toString();
}
