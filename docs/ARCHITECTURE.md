# LoopgramChannel — Architecture (rebuild spec v2, Parts 0–9)

A short-video site with ONE owner who publishes and visitors who only watch. No likes, view
counters, comments, visitor accounts or visitor-written data. Visitors cause zero server calls.
Capacity is measured (see `docs/COST.md`), never assumed.

Each part below states the rule, then **Code:** the files that implement it.

## Part 0 — The data-flow model we copy
- Creator side: upload → several renditions → details saved → files on the CDN → new videos get a
  short boost in the feed.
- Viewer side: the app gets a ranked batch → preloads the next video while the current one plays →
  swipe is instant → what comes next adapts to what the viewer watched.
- Lite behaviour: smaller rendition on slow or metered networks, lighter preloading, Data Saver.
- Our version: the owner server publishes static ranked pools, the same files for everyone, served
  by the CDN. The browser personalizes locally from watch behaviour kept in localStorage. Nothing
  about the viewer is sent to any server.

```text
OWNER   browser /admin -> ffmpeg.wasm -> signed PUT -> R2
        browser /admin -> owner Worker /admin/* -> D1 -> static JSON in R2 (latest.json last)
VISITOR browser -> Cloudflare Pages (static app)
        browser -> media.loopgramchannel.com (R2 behind the CDN)   no Worker, no database
```

## Part 1 — Never-break principles
1. Zero Workers on the visitor path. Visitors request only the static app (Cloudflare Pages) and
   static files from `media.loopgramchannel.com`. No `/api` route, database or function.
2. Every file is static JSON or media. Versioned files are immutable (1 year). The short-cache
   files in Part 9 are the only exceptions.
3. The only server code is the owner admin Worker (`/admin/*`), used by one person, rarely.
4. Visitor personalization lives only in localStorage and is never sent anywhere.
5. No secrets in the frontend. No Firebase code is loaded for visitors.
6. Graceful degradation: if a file fails, show cached or older content, never a blank screen.
7. Removal must work: a hidden or deleted post disappears for visitors within about 1 minute, and
   its files are deleted from R2 and purged from the CDN (Part 7B).

**Code:** `src/lib/api.ts` (only reader of feed files), `scripts/pages-output.ts` (static build,
refuses server code), `src/test/removed-features.test.ts`.

### Part 1B — Delete list
Removed for good: likes, views and view counters, comments, reports API, share counters, event
queue/sendBeacon, Turnstile, Algolia, Firestore, visitor sign-in/sign-up, Durable Objects, Queues,
KV, Workers Analytics Engine, Cron Triggers, `/api/*` visitor endpoints, engagement scoring and
mock engagement numbers.

## Part 2 — Stack
- Frontend: React + Vite + TypeScript + Tailwind + TanStack Query, PWA, hosted on Cloudflare Pages
  as plain files (`bun run build:pages` → `dist/pages`).
- Backend (`worker/`, owner only): ONE Cloudflare Worker with exactly three bindings: D1 (`DB`),
  R2 (`MEDIA`) and the rate limiter (`RATE_LIMIT`). It may call the Cloudflare API only to purge
  the cache.
- Owner auth: Firebase Auth, loaded only on `/admin`.
- Search: static sharded index files searched in the browser. No search server.
- Public settings: `VITE_MEDIA_BASE`, `VITE_ADMIN_API_BASE`, `VITE_FIREBASE_*`, `VITE_OWNER_UID`,
  `VITE_USE_MOCK`.

**Code:** `src/lib/env.ts`, `src/components/Shell.tsx` (top bar and bottom nav),
`worker/wrangler.toml`, `worker/env.ts`.

## Part 3 — Video rules
- Three MP4 renditions (H.264 + AAC, faststart) and one poster per post:
  `v/<hash>_360.mp4`, `v/<hash>_540.mp4`, `v/<hash>_720.mp4`, `t/<hash>.webp` (360 px wide).
- Shorts are at most 60 seconds. File names are content hashes, cached 1 year, immutable.
- Rendition choice: saveData, the Data Saver toggle or slow-2g/2g/3g → 360; 4g on cellular → 540;
  otherwise → 720.
- Preload with a hidden `<video>`, not a Range fetch: previous (paused), current (playing), next
  (`preload="auto"`, muted, hidden). The poster of N+2 is preloaded with an Image object.
  Data Saver: next video uses `preload="metadata"`, only posters are preloaded.
- At most 3 video elements. Pause when the tab is hidden. Start muted and remember the unmute
  choice. A video that fails to load is skipped silently.
- Verification after deploy is recorded in `docs/CLOUDFLARE_SETUP.md`.

**Code:** `src/lib/net.ts`, `src/components/Shorts.tsx`, `src/components/DataSaverToggle.tsx`.

## Part 4 — Files the owner Worker publishes
| File | Content | Cache |
| --- | --- | --- |
| `feed/latest.json` | `{ v, updatedAt, archivePages, archiveRevs }` | 30 s |
| `feed/v{N}/pool/s{k}.json` (k = 0..4) | 100 ordered items each | immutable |
| `feed/v{N}/new.json` | newest 100 | immutable |
| `feed/v{N}/featured.json` | owner-pinned posts (max 50) | immutable |
| `feed/v{N}/hidden.json` | `{ ids }` hidden or deleted in the last 30 days | immutable |
| `feed/v{N}/tags.json` | top 30 tags with counts | immutable |
| `feed/v{N}/tag/{tag}.json` | 100 newest per tag (top 30 only) | immutable |
| `archive/p{k}.r{n}.json` | fixed pages of 100 posts, a new revision on edit/hide/delete | immutable |
| `post/{id}.json` | full item, description, related ids; deleted on hide/delete | 5 min |
| `search/idx/{prefix}.json` | search shards (Part 6) | 5 min |

Item shape: `{ id, kind: "short"|"video", title, tags, duration, hash, thumb, createdAt, featured }`.

- Pool order: featured first, then newest, then a sample of older posts, shuffled within blocks.
  The older sample uses a seeded shuffle (mulberry32, seed = UTC days since 1970-01-01), so the
  pool changes only when content or the day changes. Everyone gets the same pool.
- Versions are kept 48 hours after they stop being current, tracked in D1 `versions(v, created_at)`
  and cleaned at the end of each publish or rebuild (no cron).
- Client rules: dedupe by id everywhere; on a 404 for a versioned file, refetch `latest.json` with
  `?t=timestamp` and retry once.

**Code:** `src/lib/static-feed.ts`, `src/lib/api.ts`, `worker/routes/admin-publish.ts`,
`db/schema.sql`.

## Part 5 — Local For-You ranker (browser only)
- State in localStorage: `seen` (last 2000 ids with time) and `affinity` (tag → number, × 0.98 each
  new session).
- `poolOrderScore = 1 - index / poolLength`.
- For each unseen candidate not in `hidden.json`:
  `final = 0.5 × poolOrderScore + 0.3 × sum(affinity[tag], capped at 3) + 0.2 × random() + (featured ? 0.2 : 0)`.
- Batches of 10 by score, never repeating a seen id. When pools run out, pull archive pages; if
  still exhausted, partially clear `seen`.
- Signals are local only: watched ≥ 80% or replayed → +1 on its tags; skipped in under 2 s → −0.5.
  No analytics and no network call.

**Code:** `src/lib/ranker.ts`.

## Part 6 — Static search
- At publish time the Worker writes only the shards touched by that post.
- Tokens (title and tags): lowercase, ASCII-normalized, split on non-letters/digits, shorter than
  3 characters dropped, stopwords dropped. Non-Latin text uses the first 2 characters.
- `prefix` = first 3 characters of a token. Shard `search/idx/{prefix}.json` =
  `{ pages, items: [{ id, title, thumb, tags }] }`, newest 500, under 150 KB; more go to
  `.p1.json`, `.p2.json`…
- Browser: minimum 3 characters, 300 ms debounce, fetch page 0 of the first token's shard, filter by
  all tokens locally, load the next page when under 20 results, drop ids in `hidden.json`. Recent
  searches stay in localStorage.
- Tags outside the top 30 have no tag page; they link to `/search?q=<tag>`.

**Code:** `src/lib/search-tokens.ts`, `src/lib/api.ts` (`searchLocal`), `src/routes/search.tsx`.

## Part 7 — Owner flow (the only server code)
1. The owner picks a video. The browser makes the 360/540/720 renditions and the poster with
   ffmpeg.wasm and shows progress. Limits: 100 MB source, 60 seconds.
2. `POST /admin/upload-url` returns one signed R2 PUT link per file. The signature includes
   `Content-Type` and `Cache-Control: public, max-age=31536000, immutable`.
3. The browser uploads straight to R2; the Worker then checks each file with HEAD and rejects the
   publish if either header is missing or wrong.
4. `POST /admin/publish { title, description, tags, kind, hash, duration, featured, rights:true }`:
   verify the token and `uid == OWNER_UID`, insert into D1, rebuild the Part 4 files in parallel
   batches of 20 — versioned files first, search shards next, `latest.json` LAST. The same hash
   twice does nothing new. If the rebuild fails after the insert, D1 `meta.needs_rebuild = 1` and
   the answer is `{ ok:false, needsRebuild:true }`.
5. Edit, hide, delete, feature/unfeature each build a new version the same way.
6. `POST /admin/rebuild` regenerates everything from D1 in chunks, writes `latest.json` last and
   clears `needs_rebuild`. The admin page shows a "Rebuild all" banner while the flag is set.

The upload form requires the checkbox "I own or have licensed this content."

### Part 7B — Removal flow (hide, delete, takedown)
1. Mark the post hidden/deleted in D1.
2. Build a new version without it; add its id to `hidden.json`; rewrite any archive page that held
   it as a new revision and update `archiveRevs`.
3. Write `latest.json` (visitors stop seeing the post within about 30 seconds).
4. Delete from R2: `post/{id}.json`, the three videos, the poster and the old archive revision.
5. Purge the CDN by URL for every deleted file (max 30 URLs per call).
6. Copies already in a visitor's browser cannot be purged; that is why `hidden.json` exists and is
   applied by the client everywhere.

**Code:** `src/routes/admin.tsx`, `src/lib/client-transcoder.ts`, `worker/routes/admin-upload.ts`,
`worker/routes/admin-publish.ts`, `worker/routes/admin-posts.ts`.

## Part 8 — Worker error-proofing
- Routes exist only under `/admin/*`; any other path answers 404 JSON and never throws.
- Every handler is wrapped in try/catch and answers `{ ok:false, error }` with a proper status. No
  unhandled rejections, no global mutable state.
- Every input is validated (sizes, types); bad requests get 400.
- Firebase ID tokens are verified with Google's public keys, cached through the Cache API.
- Each request first checks that required bindings and secrets exist, else a clear 500 JSON.
- `/admin/*` is rate-limited by IP.
- Secrets, names only: `OWNER_UID`, `FIREBASE_PROJECT_ID`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
  `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `CF_ZONE_ID`, `CF_API_TOKEN` (Cache Purge on this zone only).
  The R2 token is bucket-scoped. Secrets and tokens are never logged.
- D1 tables: `posts`, `versions(v, created_at)`, `meta(key, value)`.

**Code:** `worker/index.ts`, `worker/http.ts`, `worker/routes/admin-auth.ts`, `worker/env.ts`,
`worker/README.md`, `src/test/worker.test.ts`.

## Part 9 — Caching rules
- `media.loopgramchannel.com` is the R2 custom domain: cache everything, respect the origin
  Cache-Control, Tiered Cache on, no Worker route on this hostname.
- `latest.json`: `public, s-maxage=30, max-age=30, stale-while-revalidate=300`.
- `post/{id}.json` and search shards: `public, s-maxage=300, max-age=300`.
- Versioned files, media and archive revisions: `public, max-age=31536000, immutable`.
- Bucket CORS: GET and HEAD from `https://loopgramchannel.com`, Range allowed.
- Pages: SPA fallback, `_headers` with a strict CSP, long cache for hashed assets.
- No Worker route on the main site or the media domain.

**Code:** `src/lib/static-feed.ts` (the three cache values), `scripts/pages-output.ts`
(`_headers`), `docs/CLOUDFLARE_SETUP.md` (setup steps and the recorded cache check).

## Known differences from the spec (as of 2026-12-22)
- The owner Worker's routes are served under `/api/admin/*` on the admin address (the spec writes
  `/admin/*`); every other path still answers 404 JSON. Visitors never request that address.
- Routing uses TanStack Router, not React Router; the hosting platform fixes this choice.
- The media bucket's CORS currently allows every origin; limiting it is an owner step in Cloudflare.
- Files uploaded by the older owner tools (`media/originals/`) carry no Cache-Control header.
- The older owner pages (`/studio`, `/login`) and importers are still in the code. They are
  switched off on the static visitor site and need the owner's go-ahead to remove.
