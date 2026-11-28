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

There are two Workers, and they deploy separately. Both use the D1 database `website`.

| What | On a push to `master` | Otherwise |
| --- | --- | --- |
| Site (Worker `website`) | Workers Builds builds and deploys it | `pnpm cf-deploy` |
| Micropub (Worker `website-micropub`) | Nothing, until it has its own Workers Builds project (below) | `pnpm --filter @dimfeld/website-micropub run deploy` |
| D1 migrations (`migrations/`) | Nothing | `pnpm exec wrangler d1 migrations apply website --remote` |
| Secrets (`PURGE_SECRET`) | Nothing needed: secrets stay set across deploys | `wrangler secret put` (see Micropub setup) |

### Site

Workers Builds project `website`: production branch `master`, build command `pnpm build`, deploy
command `npx wrangler deploy`. Other branches get Preview deployments, which use the production D1
database and R2 bucket (see `previews` in `wrangler.jsonc`) and have no Workers Cache.

```sh
pnpm build                # Output goes to .svelte-kit/cloudflare
pnpm exec wrangler dev -c .svelte-kit/cloudflare/worker/wrangler.json   # Run the build in workerd
pnpm cf-deploy            # Build and deploy from your machine
```

Run `pnpm cf-typegen` after you change `wrangler.jsonc`.

### Micropub Worker

Deploy it from your machine with `pnpm --filter @dimfeld/website-micropub run deploy`.

To deploy it on every push instead, create a second Workers Builds project from the same
repository:

- Worker name: `website-micropub` (must match `workers/micropub/wrangler.jsonc`)
- Root directory: `workers/micropub`
- Build command: none (wrangler bundles the Worker during deploy)
- Deploy command: `npx wrangler deploy -c wrangler.jsonc`
- Build watch paths: `workers/micropub/**`, `src/lib/markdown.ts`, `src/lib/transforms.ts` and
  `pnpm-lock.yaml` (the Worker bundles the site's Markdown renderer)
- Builds for non-production branches: off. A preview would write to the production database.

The site project can then exclude `workers/**` from its watch paths.

### Database migrations

Builds never apply migrations. When a change adds a file to `migrations/`:

1. Write the migration so that the code that is live now still works with it (add tables and
   columns; do not rename or drop anything that code still reads).
2. Apply it locally and test: `pnpm exec wrangler d1 migrations apply website --local`.
3. Apply it to production **before** the code that needs it deploys:
   `pnpm exec wrangler d1 migrations apply website --remote`.
4. Push or deploy the code. If both Workers use the change, deploy both.
5. To remove something later, first deploy code that no longer uses it, then add a migration that
   drops it.

`pnpm exec wrangler d1 migrations list website --remote` shows which migrations production still
needs.

## Micropub and IndieAuth (`workers/micropub`)

`micropub.imfeld.dev` serves:

| Path | Purpose |
| --- | --- |
| `/micropub` | [Micropub](https://www.w3.org/TR/micropub/): create, update, delete, undelete; `q=config`, `q=source`, `q=channel` |
| `/media` | Micropub media endpoint; files go to the R2 bucket `images` |
| `/auth`, `/auth/consent`, `/token`, `/token/revoke` | [IndieAuth](https://indieauth.spec.indieweb.org/) with PKCE |
| `/.well-known/oauth-authorization-server` | IndieAuth server metadata |

The site's home page links these endpoints with `<link rel="micropub">` and related tags.

**For client tools (scripts, shortcuts, agents): see [docs/micropub-api.md](docs/micropub-api.md)** for
tokens, requests and examples.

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

1. Apply the migrations to the remote database (see Database migrations).
2. Set the same random secret on both Workers:
   `wrangler secret put PURGE_SECRET` (in the repo root, and in `workers/micropub`).
3. In Cloudflare Zero Trust, create a self-hosted Access application for
   `micropub.imfeld.dev/auth/consent`, with a policy that allows only you. Put its team domain
   (`<team>.cloudflareaccess.com`) and its Application Audience (AUD) tag into `ACCESS_TEAM_DOMAIN`
   and `ACCESS_AUD` in `workers/micropub/wrangler.jsonc`. Until then the consent page refuses
   every request.
4. Deploy it (see Micropub Worker under Deploy).

### Local development

```sh
cd workers/micropub
printf 'DEV_SKIP_ACCESS=true\nPURGE_SECRET=local-test-secret\n' > .dev.vars
pnpm exec wrangler dev -c wrangler.jsonc --persist-to ../../.wrangler/state
```

`-c wrangler.jsonc` is needed because the site build leaves a redirect file in
`../../.wrangler/deploy`. `--persist-to` shares the local D1 database with the site. Purging the
site cache does not work locally.
