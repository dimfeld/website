import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter(),
      preprocess: [vitePreprocess()],
      paths: {
        // Used for absolute URLs (such as og:image) in prerendered pages.
        origin: 'https://imfeld.dev',
      },
      csrf: {
        // The CSRF check uses `paths.origin` as this site's origin, so other hosts of the
        // site must be listed here. Otherwise POST requests such as /plas/event fail.
        trustedOrigins: ['https://beta.imfeld.dev'],
      },
      prerender: {
        // Pages link to some content that was removed or never existed.
        handleHttpError: 'warn',
        handleMissingId: 'warn',
      },
    }),
  ],
  ssr: {
    noExternal: ['sorters'],
  },
});
