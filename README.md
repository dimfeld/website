This is the code and content for my personal website.

## Development

```sh
pnpm install
pnpm dev          # Vite dev server. Cloudflare bindings are emulated from wrangler.jsonc.
pnpm check        # svelte-check
pnpm lint         # oxlint
pnpm format       # oxfmt (does not format .svelte files yet)
```

## Build and deploy

The site runs on Cloudflare Workers with static assets, through `@sveltejs/adapter-cloudflare`.
Almost all pages are prerendered and served directly as assets. The Worker only handles:

- `/writing/:id.og-image.png` and `/notes/:id.og-image.png`: social card images, rendered with
  `@dimfeld/create-social-card-wasm`.
- `/plas/script.js` and `/plas/event`: the Plausible analytics proxy (in `src/hooks.server.ts`).

```sh
pnpm build                # Output goes to .svelte-kit/cloudflare
pnpm exec wrangler dev -c .svelte-kit/cloudflare/worker/wrangler.json   # Run the build in workerd
pnpm cf-deploy            # Build and run `wrangler deploy`
```

### Workers Builds (git integration)

- Build command: `pnpm build`
- Deploy command: `npx wrangler deploy`
- The Worker name in the dashboard must match `name` in `wrangler.jsonc`.
- A post with `draft: true` and `draft_branch: some-branch` is visible only in builds of that
  branch. The build reads the branch from `WORKERS_CI_BRANCH`.

### Social card caching

Card images are keyed by a hash of their contents (title, date, type, and `CARD_VERSION` in
`src/lib/og-image/generate.ts`). Rendered cards go into the Cloudflare edge cache.

To also keep cards in R2, create a bucket and add this binding to `wrangler.jsonc`. The code uses
the bucket when the binding exists.

```jsonc
"r2_buckets": [{ "binding": "OG_IMAGES", "bucket_name": "imfeld-dev-og-images" }]
```

Run `pnpm cf-typegen` after you change `wrangler.jsonc`.
