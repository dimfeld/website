This is the code for my personal website, https://imfeld.dev.

The site is a SvelteKit app on Cloudflare Workers. Content lives in Cloudflare D1, images in R2,
and new content arrives through a Micropub API in a second Worker (`workers/micropub`).

## Development

```sh
pnpm install
pnpm dev          # Vite dev server. Bindings (D1, R2) come from the local copies in .wrangler/state.
pnpm check        # svelte-check
pnpm lint         # oxlint
pnpm format       # oxfmt (does not format .svelte files yet)
```

The local D1 database starts empty. Apply the migrations and import the content once:

```sh
pnpm exec wrangler d1 migrations apply website --local
pnpm import-content
```

The import skips entries that Micropub has edited, and lists them in its report.

## How the site works

- **Content:** the `content` table in D1 (`migrations/`) holds articles (`/writing`), notes
  (`/notes`) and daily updates (`/journals`). Each entry stores its Markdown and the rendered HTML.
  `src/lib/server/content.ts` reads it. When `RENDERER_VERSION` in `src/lib/markdown.ts` is
  higher than an entry's stored version, the entry is rendered again on read and stored.
- **Pages:** content pages, RSS and social cards render on request in the Worker. Only `/about`,
  `/projects` and `/work` are prerendered.
- **Caching:** Workers Cache (`cache.enabled` in `wrangler.jsonc`) caches pages in front of the
  Worker; `src/hooks.server.ts` sets their `Cache-Control`. Every Micropub write purges the cache
  through `POST /__internal/purge-cache`, which needs the `PURGE_SECRET` secret. Workers Cache does
  not work on Preview deployments.
- **Images:** the R2 bucket `images` serves `images.imfeld.dev` directly. Micropub uploads go to
  `media/<year>/<month>/` in it.
- **Social cards:** `src/lib/og-image/generate.ts` renders them with
  `@dimfeld/create-social-card-wasm`.
- **Analytics:** `/plas/script.js` and `/plas/event` proxy Plausible (in `src/hooks.server.ts`).

## Deploy

Workers Builds deploys `master` (build command `pnpm build`, deploy command
`npx wrangler deploy`). Other branches get Preview deployments.

```sh
pnpm build                # Output goes to .svelte-kit/cloudflare
pnpm exec wrangler dev -c .svelte-kit/cloudflare/worker/wrangler.json   # Run the build in workerd
pnpm cf-deploy            # Build and deploy from your machine
pnpm exec wrangler d1 migrations apply website --remote   # Builds do not apply migrations
```

Run `pnpm cf-typegen` after you change `wrangler.jsonc`.

## Micropub and IndieAuth (`workers/micropub`)

`micropub.imfeld.dev` serves:

| Path | Purpose |
| --- | --- |
| `/micropub` | [Micropub](https://www.w3.org/TR/micropub/): create, update, delete, undelete; `q=config`, `q=source`, `q=channel` |
| `/media` | Micropub media endpoint; files go to the R2 bucket `images` |
| `/auth`, `/auth/consent`, `/token`, `/token/revoke` | [IndieAuth](https://indieauth.spec.indieweb.org/) with PKCE |
| `/.well-known/oauth-authorization-server` | IndieAuth server metadata |

The site's home page links these endpoints with `<link rel="micropub">` and related tags.

- **Post types:** `mp-channel` chooses `writing`, `notes` or `journals`. Without it, a post with a
  `name` becomes a note, and a post without one becomes today's daily update. Another update on the
  same day is appended to it, if both are drafts or both are published. A deleted update blocks new
  posts for its day until it is undeleted. "Today" uses `SITE_TIME_ZONE`.
- **Content:** Markdown, or HTML (kept as is). `post-status=draft` makes a draft. Deleted entries
  return 410 on the site.
- **Scopes:** `create`, `update`, `delete`, `undelete`, `media`, and `draft` (create drafts only). Reading posts back with `q=source` needs `update`.
- **Tokens for scripts:** `pnpm create-token [--remote] [--scope "..."] [--description "..."]`
  prints a long-lived token once. The database stores only token hashes.

### Setup

1. Apply the migrations to the remote database (see above).
2. Set the same random secret on both Workers:
   `wrangler secret put PURGE_SECRET` (in the repo root, and in `workers/micropub`).
3. In Cloudflare Zero Trust, create a self-hosted Access application for
   `micropub.imfeld.dev/auth/consent`, with a policy that allows only you. Put its team domain
   (`<team>.cloudflareaccess.com`) and its Application Audience (AUD) tag into `ACCESS_TEAM_DOMAIN`
   and `ACCESS_AUD` in `workers/micropub/wrangler.jsonc`. Until then the consent page refuses
   every request.
4. Deploy with `pnpm --filter @dimfeld/website-micropub run deploy`, or create a Workers Builds project
   with root directory `workers/micropub` and deploy command `npx wrangler deploy`. Do not enable
   builds for non-production branches: a preview would write to the production database.

### Local development

```sh
cd workers/micropub
printf 'DEV_SKIP_ACCESS=true\nPURGE_SECRET=local-test-secret\n' > .dev.vars
pnpm exec wrangler dev -c wrangler.jsonc --persist-to ../../.wrangler/state
```

`-c wrangler.jsonc` is needed because the site build leaves a redirect file in
`../../.wrangler/deploy`. `--persist-to` shares the local D1 database with the site. Purging the
site cache does not work locally.
