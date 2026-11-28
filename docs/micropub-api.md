# Publishing to imfeld.dev with the Micropub API

This guide is for tools outside this repository, such as an Apple Shortcut, a script or an
agent, that publish to the site. The API is [Micropub](https://www.w3.org/TR/micropub/), served
by `workers/micropub`.

| What | URL |
| --- | --- |
| Micropub endpoint | `https://micropub.imfeld.dev/micropub` |
| Media endpoint (file uploads) | `https://micropub.imfeld.dev/media` |
| IndieAuth metadata (for apps that sign in) | `https://micropub.imfeld.dev/.well-known/oauth-authorization-server` |

## 1. Get a token

A script or a personal tool uses a long-lived token. Create one from this repository:

```sh
pnpm create-token --remote --description "phone shortcut" --scope "create update"
```

It prints the token (`mp_…`) once. Only a hash is stored, so the token cannot be shown again.
Store it in the tool's secret storage, never in a repository.

Scopes (space-separated; the default is `create update delete undelete media`):

| Scope | Allows |
| --- | --- |
| `create` | Create posts and append to today's update |
| `draft` | Create posts, always as drafts (use instead of `create`) |
| `update` | Edit posts, and read posts back with `q=source` |
| `delete` | Delete posts |
| `undelete` | Restore deleted posts |
| `media` | Upload files |

Give each tool only the scopes it needs. A phone shortcut that only adds to the daily update needs
`create`.

To revoke a token:

```sh
curl -d "token=$TOKEN" https://micropub.imfeld.dev/token/revoke
```

Apps that support IndieAuth (for example iA Writer) do not need this step. They sign in with
`https://imfeld.dev/`, discover the endpoints from the home page, and send you to a consent page
behind Cloudflare Access, where you choose the scopes.

## 2. Send the token

Send it in every request:

```
Authorization: Bearer mp_...
```

A form-encoded or multipart request can send it as an `access_token` field instead.

## 3. Post types

| `mp-channel` | Type | URL on the site |
| --- | --- | --- |
| `journals` | Daily update | `https://imfeld.dev/journals/YYYY/MM/YYYY-MM-DD` |
| `notes` | Note | `https://imfeld.dev/notes/<slug>` |
| `writing` | Article | `https://imfeld.dev/writing/<slug>` |

Without `mp-channel`, a post **without** a `name` is a daily update, and a post **with** a `name`
is a note.

**Daily updates have one entry per day.** "Today" is the date in `Pacific/Honolulu`
(`SITE_TIME_ZONE` in `workers/micropub/wrangler.jsonc`). Rules:

- If the day has no update, a create makes one.
- If it has one, a create **appends** to it: the new text goes at the end after a blank line, and
  the categories are merged. The response is the same `201` with the day's URL.
- An append must have the same status as the day's update. Draft text is never added to a
  published update, and published text is never added to a draft (`400`).
- If the day's update was deleted, a create is refused (`400`) until it is undeleted.

The slug of a note or article comes from `mp-slug`, or else from `name`: lowercase words joined
by `_`. A slug that is in use gets `_2`, `_3`, and so on.

## 4. Create a post

The body can be form-encoded, multipart or JSON. A successful create returns **`201 Created`**
with the post's URL in the `Location` header.

Properties:

| Property | Meaning |
| --- | --- |
| `content` | The text, in Markdown. HTML is allowed, and so are `$…$` math and `- [ ]` task lists. JSON may also send `{"html": "…"}` |
| `name` | Title. Makes the post a note or an article |
| `mp-channel` | `journals`, `notes` or `writing` |
| `category` | Tags. Repeat it, or use `category[]` |
| `post-status` | `draft` hides the post. The default is `published` |
| `published` | Date: `YYYY-MM-DD`, or an ISO timestamp, which is converted to the site's time zone. The default is today |
| `summary` | Short summary shown in lists |
| `mp-slug` | Slug for a note or article |
| `photo` | Image URL. Multipart requests can upload image files here instead (see section 8) |

Add to today's update. This is the main recipe for a phone shortcut:

```sh
curl -i https://micropub.imfeld.dev/micropub \
  -H "Authorization: Bearer $TOKEN" \
  -d h=entry \
  --data-urlencode "content=Shipped the Micropub API today."
```

Create a note with tags (JSON):

```sh
curl -i https://micropub.imfeld.dev/micropub \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": ["h-entry"],
    "properties": {
      "name": ["Cloudflare Workers Cache"],
      "content": ["Notes on how the cache works..."],
      "category": ["Cloudflare", "Caching"]
    }
  }'
```

Create a draft article:

```sh
curl -i https://micropub.imfeld.dev/micropub \
  -H "Authorization: Bearer $TOKEN" \
  -d h=entry -d mp-channel=writing -d post-status=draft \
  --data-urlencode "name=Moving my site to Cloudflare" \
  --data-urlencode "content=Draft text..."
```

In JSON, every property value is an array, even when there is only one value. Other values get
`400`.

## 5. Read posts back (`q=source`)

Needs the `update` scope. One post, by URL:

```sh
curl -G https://micropub.imfeld.dev/micropub \
  -H "Authorization: Bearer $TOKEN" \
  -d q=source --data-urlencode "url=https://imfeld.dev/journals/2026/11/2026-11-28"
```

The response contains `content` (the Markdown source), `name`, `category`, `published`,
`updated`, `post-status`, `mp-slug`, `mp-channel`, `url` and `summary`. Add
`properties[]=content` (repeatable) to get only some of them.

Recent posts, last changed first:

```sh
curl -G https://micropub.imfeld.dev/micropub -H "Authorization: Bearer $TOKEN" \
  -d q=source -d mp-channel=journals -d limit=5
```

`limit` is 1 to 100 (default 20), and `offset` pages through the list. Without `mp-channel`, all
types are listed. Drafts are included; deleted posts are not.

## 6. Edit a post

Send JSON with `action: "update"` and the post's `url`. Needs the `update` scope. Returns
**`204 No Content`**.

```sh
curl -i https://micropub.imfeld.dev/micropub \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{
    "action": "update",
    "url": "https://imfeld.dev/notes/cloudflare_workers_cache",
    "replace": { "content": ["New text"] },
    "add": { "category": ["Workers"] },
    "delete": { "category": ["Caching"] }
  }'
```

| Operation | Properties |
| --- | --- |
| `replace` | `content`, `name`, `category`, `summary`, `post-status` (`draft` or `published`), and `published` (not for daily updates) |
| `add` | `category`; `content` and `photo`, which append to the text |
| `delete` | `["category"]` or `["summary"]` to remove them; or `{"category": [...]}` to remove some tags |

To publish a draft, replace `post-status` with `published`.

## 7. Delete and restore

```sh
curl -i https://micropub.imfeld.dev/micropub -H "Authorization: Bearer $TOKEN" \
  -d action=delete --data-urlencode "url=https://imfeld.dev/notes/cloudflare_workers_cache"
```

A deleted post returns **`410 Gone`** on the site and leaves all lists. `action=undelete` (scope
`undelete`) restores it, as a draft if it was one.

## 8. Upload files

To the media endpoint as multipart, in a field named `file`. Needs the `media` or `create` scope.

```sh
curl -i https://micropub.imfeld.dev/media \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@photo.jpg;type=image/jpeg"
```

Returns **`201`** with the public URL in `Location`, for example
`https://images.imfeld.dev/media/2026/11/1a2b3c4d-photo.jpg`. Put it in a post as `photo`, or as
Markdown `![alt text](URL)` in `content`.

- Allowed types: PNG, JPEG, GIF, WebP, AVIF, MP4 and QuickTime. SVG is not allowed.
- Up to 25 MB.
- The type comes from the request, so send the correct one.

A multipart create can also send image files directly in `photo` fields. They are uploaded and
added to the end of the post. Files in any other field are refused.

## 9. Other queries

These work with any valid token:

- `q=config`: the media endpoint, the channels, the post types and the supported queries.
- `q=channel`: the channels.
- `q=syndicate-to`: always empty.

## 10. Responses and errors

| Status | Meaning |
| --- | --- |
| `201` + `Location` | Created, or appended to the day's update |
| `204` | Update, delete or undelete done |
| `400 invalid_request` | Bad input. `error_description` says what is wrong (for example a status mismatch on an append, an unknown channel, or a non-array JSON property) |
| `401 unauthorized` | Missing, unknown or revoked token |
| `403 insufficient_scope` | The token lacks the scope named in `error_description` |
| `404 not_found` | No post at that URL |
| `409 conflict` | Another write changed the post at the same time. Read it again and retry |
| `410 gone` | The post was deleted |

Errors are JSON: `{"error": "...", "error_description": "..."}`.

## Notes

- Changes are live within seconds: every write purges the site's cache. Browsers may keep an
  older page for up to a minute.
- Content is Markdown, rendered to HTML when it is saved. HTML in the content is kept as is, so
  only give tokens to tools you trust.
- Concurrent appends to the same day are safe; the server retries them.
