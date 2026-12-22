// Owner posts: owner-only Studio reads and writes (requireOwner on every call).
// Durable posts live in D1; visitors never reach this file, they read static feed files (lib/api.ts).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { Post, fastPost, sortPosts, type PostT } from "./posts";

const tok = z.object({ token: z.string().min(20).max(4096) });

async function owner(token: string) {
  const { requireOwner, AuthError } = await import("./auth.server");
  try {
    return await requireOwner(token);
  } catch (e) {
    if (e instanceof AuthError) throw new Error(`${e.status}: ${e.message}`);
    throw new Error("401: Could not verify session");
  }
}

async function readDurable(): Promise<PostT[] | null> {
  const { d1 } = await import("./backend.server");
  const { isPublicEligible } = await import("./owner-content");
  try {
    const r = await d1<{ body: string; status: string }>(
      "SELECT body, status FROM posts ORDER BY created_at DESC LIMIT 10000",
    );
    const out: PostT[] = [];
    for (const it of r.results) {
      let p: PostT | null = null;
      try {
        p = fastPost(JSON.parse(it.body ?? "null"));
      } catch {
        /* skip bad row */
      }
      // D1 status is authoritative: a REJECTED/DRAFT row can never be shown as published.
      if (p) out.push({ ...p, published: isPublicEligible(it.status, p.published) });
    }
    return out;
  } catch (e) {
    // Visible in Cloudflare logs instead of silently showing an empty feed.
    const { log } = await import("./log.server");
    log("error", "posts_d1_read_failed", { message: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

// Single-flight: when the cache is cold, concurrent requests in this instance share one D1 read.
let inflight: Promise<PostT[]> | null = null;
// L1: per-isolate copy so a traffic spike reads RAM instead of calling the database on every request.
// Fresh for 60s; after that the stale copy is served instantly while ONE background refresh runs,
// so a traffic spike never waits on (or stampedes) the database. Hard limit 10 min.
const L1_MS = 60_000;
const L1_STALE_MS = 600_000;
let l1: { v: PostT[]; exp: number; at: number } | null = null;
let refreshing: Promise<void> | null = null;
export async function readPosts(): Promise<PostT[]> {
  const now = Date.now();
  if (l1 && l1.exp > now) return l1.v;
  if (l1 && now - l1.at < L1_STALE_MS) {
    refreshing ??= readPostsUncached()
      .then((v) => {
        if (v.length) l1 = { v, exp: Date.now() + L1_MS, at: Date.now() };
      })
      .catch(() => {})
      .finally(() => {
        refreshing = null;
      });
    return l1.v;
  }
  const v = await readPostsUncached();
  if (v.length) l1 = { v, exp: Date.now() + L1_MS, at: Date.now() };
  return v;
}
async function readPostsUncached(): Promise<PostT[]> {
  inflight ??= readDurable().then(v => v ?? []).finally(() => { inflight = null; });
  return inflight;
}
// Compatibility entry point: invalidates local caches only, nothing else is rewritten.
export async function writeCache(_list: PostT[] = []) {
  l1 = null;
}

export const studioPosts = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.parse(d))
  .handler(async ({ data }) => {
    await owner(data.token);
    return sortPosts(await readPosts());
  });

export const studioPostSave = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.extend({ post: Post }).parse(d))
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { saveOwnerPost } = await import("./posts-save.server");
    return saveOwnerPost(data.post, me);
  });

export const studioPostDelete = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.extend({ id: z.string().max(64) }).parse(d))
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { audit } = await import("./auth.server");
    const { d1 } = await import("./backend.server");
    const { readPostIds } = await import('./catalog.server');
    const target = (await readPostIds([data.id]))[0];
    try {
      await d1("DELETE FROM posts WHERE id = ?1", [data.id]);
    } catch {
      throw new Error("502: Could not delete (storage unavailable).");
    }
    await writeCache();
    // Also remove the post's video and picture from R2 so nothing is left behind.
    let filesDeleted = 0;
    if (target) {
      const { postMediaKeys } = await import("./owner-content");
      const { renditionFiles } = await import("./upload-keys");
      const base = process.env["R2_PUBLIC_URL"] ?? "";
      const keys = postMediaKeys(target, base, (hash) => renditionFiles(hash).map((f) => f.key));
      if (keys.length) {
        const { deleteR2Keys } = await import("./r2-delete.server");
        const gone = (await deleteR2Keys(keys).catch(() => ({ deleted: [] as string[] }))).deleted;
        filesDeleted = gone.length;
        // Removal flow: deleted media must also leave Cloudflare's cache.
        const { purgeMediaKeys } = await import("./cf-purge.server");
        await purgeMediaKeys(gone).catch(() => undefined);
      }
    }
    await audit(me, "post.delete", `post:${data.id}`, "ok", { files: filesDeleted });
    const { purgePostPages } = await import("./cf-purge.server");
    await purgePostPages([data.id]);
    const { updateVisitorSite } = await import("./static-publisher.server");
    await updateVisitorSite(`delete:${data.id}`);
    return { ok: true };
  });

/** Bulk delete: removes many posts from D1, the cache and search; optionally their files in R2 too. */
export const studioPostsDeleteMany = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    tok
      .extend({
        ids: z.array(z.string().max(64)).min(1).max(1000),
        deleteFiles: z.boolean().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { audit } = await import("./auth.server");
    const { d1 } = await import("./backend.server");
    const ids = [...new Set(data.ids)];
    const { readPostIds } = await import('./catalog.server');
    const before = data.deleteFiles ? await readPostIds(ids) : [];
    try {
      for (let i = 0; i < ids.length; i += 90) {
        const chunk = ids.slice(i, i + 90);
        await d1(
          `DELETE FROM posts WHERE id IN (${chunk.map((_, j) => `?${j + 1}`).join(",")})`,
          chunk,
        );
      }
    } catch {
      throw new Error("502: Could not delete (storage unavailable).");
    }
    const gone = new Set(ids);
    await writeCache();
    const { purgePostPages } = await import("./cf-purge.server");
    await purgePostPages(ids);
    let files = { deleted: [] as string[], failed: [] as string[] };
    if (data.deleteFiles) {
      const { postMediaKeys } = await import("./owner-content");
      const { renditionFiles } = await import("./upload-keys");
      const base = process.env["R2_PUBLIC_URL"] ?? "";
      const keys = before
        .filter((p) => gone.has(p.id))
        .flatMap((p) => postMediaKeys(p, base, (hash) => renditionFiles(hash).map((f) => f.key)));
      const { deleteR2Keys } = await import("./r2-delete.server");
      files = await deleteR2Keys(keys).catch(() => files);
      const { purgeMediaKeys } = await import("./cf-purge.server");
      await purgeMediaKeys(files.deleted).catch(() => undefined);
    }
    await audit(me, "post.delete.bulk", `${ids.length} posts`, "ok", {
      files: files.deleted.length,
    });
    // One rewrite of the visitor files for the whole batch, not one per post.
    const { updateVisitorSite } = await import("./static-publisher.server");
    await updateVisitorSite(`delete.bulk:${ids.length}`);
    return {
      ok: true,
      deleted: ids.length,
      filesDeleted: files.deleted.length,
      filesFailed: files.failed.length,
    };
  });

/** Studio: bring in many wide (16:9) videos from one YouTube channel as YouTube links, in one save. */
export const studioYouTubeChannelImport = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    tok
      .extend({ channel: z.string().min(2).max(300), count: z.number().int().min(1).max(500) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { channelQuery, longVideosPlaylist, ytPostId, isoSeconds, isWideVideo } =
      await import("./youtube-channel");
    const key = process.env["YOUTUBE_API_KEY"] || process.env["GOOGLE_API_KEY"];
    if (!key) throw new Error("503: YouTube key isn't set up.");
    const q = channelQuery(data.channel);
    if (!q) throw new Error("400: Paste a YouTube channel link like youtube.com/@name.");
    const api = async (path: string, params: Record<string, string>) => {
      const u = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
      for (const [k, v] of Object.entries({ ...params, key })) u.searchParams.set(k, v);
      const r = await fetch(u, { signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`502: YouTube said: ${j?.error?.message ?? r.status}`);
      return j;
    };
    const ch = await api("channels", {
      part: "snippet",
      ...("id" in q ? { id: q.id } : { forHandle: q.forHandle }),
    });
    const channelId: string | undefined = ch.items?.[0]?.id;
    if (!channelId) throw new Error("404: That YouTube channel wasn't found.");
    const existing = await readPosts();
    const have = new Set(existing.map((p) => p.source));
    const fresh: PostT[] = [];
    let pageToken = "",
      scanned = 0,
      skipped = 0;
    while (fresh.length < data.count && scanned < 2000) {
      const pl = await api("playlistItems", {
        part: "contentDetails",
        playlistId: longVideosPlaylist(channelId),
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      }).catch((e) => {
        if (scanned === 0) throw new Error("404: This channel has no long videos.");
        throw e;
      });
      const ids: string[] = (pl.items ?? [])
        .map((i: { contentDetails?: { videoId?: string } }) => i.contentDetails?.videoId)
        .filter(Boolean);
      scanned += ids.length;
      if (ids.length) {
        const vs = await api("videos", {
          part: "snippet,contentDetails,status",
          id: ids.join(","),
        });
        for (const v of vs.items ?? []) {
          if (fresh.length >= data.count) break;
          const src = `youtube:${v.id}`;
          if (
            have.has(src) ||
            !v.status?.embeddable ||
            !isWideVideo(isoSeconds(v.contentDetails?.duration ?? ""))
          ) {
            skipped++;
            continue;
          }
          have.add(src);
          fresh.push(
            Post.parse({
              id: ytPostId(v.id),
              title: String(v.snippet?.title ?? "").slice(0, 200),
              text: String(v.snippet?.description ?? "").slice(0, 5000),
              videoUrl: `https://www.youtube.com/watch?v=${v.id}`,
              ratio: 1.778,
              source: src,
              published: true,
              createdAt: Date.parse(v.snippet?.publishedAt ?? "") || Date.now(),
            }),
          );
        }
      }
      pageToken = pl.nextPageToken ?? "";
      if (!pageToken) break;
    }
    if (existing.length + fresh.length > 10000)
      throw new Error("400: That would go over the 10,000 post limit.");
    if (fresh.length) {
      const { d1Batch } = await import("./backend.server");
      const now = Date.now();
      for (let i = 0; i < fresh.length; i += 50) {
        await d1Batch(
          fresh.slice(i, i + 50).map((p) => ({
            sql: "INSERT OR IGNORE INTO posts (id, status, body, created_at, updated_at, updated_by) VALUES (?1, 'PUBLISHED', ?2, ?3, ?4, ?5)",
            params: [p.id, JSON.stringify(p), p.createdAt, now, me.uid],
          })),
        );
      }
      await writeCache();
      const { audit } = await import("./auth.server");
      await audit(me, "post.youtube.channel", channelId, "ok", { added: fresh.length });
      const { updateVisitorSite } = await import("./static-publisher.server");
      await updateVisitorSite(`import:youtube.channel:${fresh.length}`);
    }
    return { added: fresh.length, skipped };
  });
