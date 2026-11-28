import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import * as path from 'node:path';

const dirname = import.meta.dirname;

/** Send a custom HMR event when content files change, so that the page reloads its data. */
function watchContent(): Plugin {
  return {
    name: 'watch-content',
    configureServer(server) {
      server.watcher.add(path.join(dirname, 'posts'));
      server.watcher.add(path.join(dirname, 'notes'));
      server.watcher.add(path.join(dirname, 'pkm-pages'));
    },
    hotUpdate(ctx) {
      if (this.environment.name !== 'client') {
        return;
      }

      let m =
        /(notes|posts|pkm-pages\/notes|pkm-pages\/journals|pkm-pages\/writing)\/(.*)\.(md|html)$/.exec(
          ctx.file
        );
      if (!m) {
        return;
      }

      let contentType = m[1];
      if (contentType === 'pkm-pages/notes') {
        contentType = 'notes';
      } else if (contentType === 'pkm-pages/journals') {
        contentType = 'journals';
      } else if (
        contentType === 'pkm-pages/writing' ||
        contentType === 'posts'
      ) {
        contentType = 'writing';
      }

      this.environment.hot.send({
        type: 'custom',
        event: 'content-update',
        data: { type: contentType, id: m[2] },
      });

      return [];
    },
  };
}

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
    watchContent(),
  ],
  define: {
    // Cloudflare Workers Builds sets WORKERS_CI_BRANCH. Drafts with a matching
    // `draft_branch` are visible in builds of that branch.
    __BUILD_BRANCH__: JSON.stringify(process.env.WORKERS_CI_BRANCH ?? ''),
  },
  ssr: {
    noExternal: ['sorters'],
  },
});
