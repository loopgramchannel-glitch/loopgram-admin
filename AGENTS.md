
- Visitor pages never call a server function, /api route or database: they read static feed files from the media CDN through src/lib/api.ts, and src/server.ts does no caching or data work for them. Why: visitor traffic must not be able to cause server errors or database load.

<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Architecture rules
- Handle ownership URLs via site-verification.ts before SSR; share the token with root head. Why: avoid redirects.
- Cookie consent is provider-independent and must not initialize Google's dataLayer or gtag; ad permission still uses stored choices and consent-change events. Why: unused Google advertising tags must not be recreated.
- YouTube trailers must pass the `resolveVideos()` playability check before they're shown; LOOPGRAM never presents trailers as full movies.
- Paged lists use `useInfiniteList` (src/lib/infinite.ts) + `InfiniteFooter`; one engine keeps dedupe, end detection and retry consistent.
- Server logs go through `log()` (log.server.ts), which scrubs secrets and writes JSON lines to the platform log.
- Auth is Firebase email/password; the browser never decides roles. Every Studio server function calls `requireOwner()` (auth.server.ts: verifies the ID token via Google JWKS, owner = OWNER_UID or verified `role: owner` claim, account live, session not revoked). Admin calls use the Identity Toolkit REST API with the service account (no firebase-admin, it doesn't run on workerd).
- Studio audit entries are written only server-side via `audit()`; public site settings (banner, maintenance) live in Redis `site:settings` and maintenance never blocks /login or /studio.
- Constants used by both a route's options (validateSearch, loader) and its component live in `src/lib`, not the route file; the route code-splitter cannot share non-exported route-file constants.
- Studio uploads go browser → R2 via short-lived signed PUT links from `upload.functions.ts`; destination keys come only from `uploadKey()` (upload-keys.ts) so movie/episode files land where `findStream()` looks. Large files never pass through the worker.
- Owner posts live in D1; catalog.server.ts reads bounded public pages, saves invalidate local caches, and audit-store.server.ts stores individual audit rows. Why: no catalog-wide or audit-list KV rewrites.


- Site settings (`site:settings`) are read/written only via settings-store.server.ts: dual-write Redis + D1 table `site_settings` (key SITE), newest `_savedAt` wins on read, 15s per-isolate memo. Why: Studio saves and auto-pull switches must work when Redis is over quota.
- The site is owner posts + YouTube links only (no movie catalog, subscriptions or watch parties), with the video feed as the home page. Why: owner pivoted to a YouTube-style channel.

- Permanent data lives in Cloudflare D1 (schema in db/schema.sql), reached only via `d1()`/`d1Batch()` in backend.server.ts over the D1 HTTP API; multi-statement batches are transactions. Why: no AWS; one Cloudflare account holds data, queue and media.
- Studio Health lists every key per service from `SERVICE_KEYS` (studio.functions.ts) as set/missing only, never values. Why: owner sees all keys in one place without leaking them.
- `d1Batch()` uses the native `env.DB` binding when the host provides one, else the D1 HTTP API. Why: the binding has no management-API rate limit; scripts and dev keep working over HTTP.
- TikTok links are imported server-side by `studioImportTikTok` (tiktok-import.functions.ts) into R2 media/originals/ via a no-watermark resolver, served directly without conversion. Why: TikTok blocks browser downloads and has no clean embed.
- YouTube imports: `studioImportYouTube` → R2 via optional COBALT_API_URL, else player API. Why: YouTube blocks cloud IPs.
- No shop page or affiliate links (owner removed them); description links render via `<LinkedText>`.


- Owner video uploads/imports retain their original media URLs and never enqueue conversion jobs; keep attachSource for playback only. Why: no external converter is deployed.
- Visitor site ships to Cloudflare Pages as plain files: `bun run build:pages` → `dist/pages` via `assemblePages()` (scripts/pages-output.ts); no worker/functions, `_shell.html` becomes `404.html`, no rewrites. Why: no server code for visitors; rewrites replace prebuilt watch pages.
- Unknown addresses use `src/routes/$.tsx` inside the root layout; owner pages render `<PageNotFound>` when `STATIC_SITE` (env.ts). Why: the page frame holds only the root layout; owner keeps Studio off the visitor site.
- Removed for good (rebuild spec Part 1B): the old ad modules (AdSlot, ExoVideoAd, VAST client package), Algolia, Turnstile, job queue and cron endpoints, presence, watch history, view/like counters, HLS. Never re-add them or any `/api/*` visitor endpoint. Why: owner's rebuild spec allows only static visitor files plus owner tools.
- `src/test/removed-features.test.ts` fails when a removed module or package is referenced again. Why: keeps Step 0 deletions from creeping back.
- `loadtest/` k6 scripts request only the media address; their URL and cache-hit logic lives in `loadtest/urls.ts` (no k6 imports) and is tested in `src/test/loadtest.test.ts`. Why: a load test must never hit the site, Worker or database.
- Ads are ExoClick only, on Home, Shorts and Explore: rules in `ad-config.ts`, visitors read the static `site/ads.json` through `useAds`, and only `Sponsored.tsx` draws them (video and native, no banners or pop-ups; none for the owner or in Data Saver; nothing drawn until an ad is delivered, removed if it fails). Why: owner brought ads back as a separate layer that adds no server load.
- The static build (`VITE_STATIC_SITE=1`) pins its build target and `dist/server` + `dist/client` folders in vite.config.ts. Why: on Cloudflare Pages the build tool switches to Pages mode and the prebuilt-page step fails.
- Many saves in a row pass `batch: true` to `studioPostSave`: the save only flags "needs rebuild", and the screen calls `adminPublishFeed` once when the batch ends. Why: a feed rewrite per video overran the Worker's CPU limit.
