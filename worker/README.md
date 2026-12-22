# LoopgramChannel owner Worker

The only server code in the project. One person (the owner) uses it, from the admin page.
Visitor pages never call it: they read plain files from Cloudflare Pages and the media address.

## What it has

| Binding | Kind | Used for |
| --- | --- | --- |
| `DB` | D1 database | posts, published versions, small saved values |
| `MEDIA` | R2 bucket | feed files, post files, search files, media |
| `RATE_LIMIT` | Rate limiter | at most 60 requests a minute per address |

No KV, no Redis, no queues, no Durable Objects, no cron triggers.

## Addresses (all under `/api/admin/`, all need the owner's sign-in token)

Send the Firebase ID token as `Authorization: Bearer <token>`. Any other address answers
`404 {"ok":false,"error":"Not found."}`.

| Method | Address | Body | What it does |
| --- | --- | --- | --- |
| GET | `/api/admin/session` | | confirms the owner, says whether a rebuild is needed |
| GET | `/api/admin/posts` | | every post, hidden ones included |
| POST | `/api/admin/upload-url` | `{ hash }` | four 15-minute upload links (360, 540, 720, poster) |
| POST | `/api/admin/posts` | `{ post, rights: true }` | creates or edits a post, then publishes |
| POST | `/api/admin/posts/hide` | `{ id, hidden }` | hides or shows a post, then publishes |
| POST | `/api/admin/posts/feature` | `{ id, featured }` | features or unfeatures, then publishes |
| POST | `/api/admin/posts/delete` | `{ id }` | deletes the post and its media files, then publishes |
| POST | `/api/admin/publish` | `{ full? }` | publishes; `full: true` rewrites every file |

Upload links are signed for exact `Content-Type` and `Cache-Control` headers; the answer lists
the headers to send. A new post is refused until its four files are in storage with those headers.
If publishing fails after the database changed, the answer is `{ ok:false, needsRebuild:true }`
and `POST /api/admin/publish { "full": true }` repairs it.

## Deploy (run inside `worker/`)

```sh
# 1. Sign in
npx wrangler login

# 2. Database (skip if it already exists) and its tables
npx wrangler d1 create loopgramchannel
#    put the printed database_id into wrangler.toml, then:
npx wrangler d1 execute loopgramchannel --remote --file=../db/schema.sql

# 3. Media bucket (skip if it already exists)
npx wrangler r2 bucket create loopgramchannel-media

# 4. Secrets (each command asks for the value; nothing is written to a file)
npx wrangler secret put OWNER_UID
npx wrangler secret put FIREBASE_PROJECT_ID
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID        # a token limited to this one bucket
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put R2_BUCKET
npx wrangler secret put CF_ZONE_ID              # optional
npx wrangler secret put CF_API_TOKEN            # optional, permission: Cache Purge on this zone only

# 5. Deploy
npx wrangler deploy
```

`wrangler.toml` serves the Worker at `admin-api.loopgramchannel.com`. Do not add a route for
`loopgramchannel.com` or `media.loopgramchannel.com`: those must stay plain files.

## Tests

`bunx vitest run src/test/worker.test.ts` runs the Worker against a real SQL database in memory
and a stand-in bucket: sign-in checks, upload links, save, hide, feature, delete and publish.
