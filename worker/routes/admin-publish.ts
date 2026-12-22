// Rewrites the static files visitors read (see src/lib/static-feed.ts for the file contract) and
// clears removed files from Cloudflare's cache. Versioned files are stored first and
// feed/latest.json last, by publishSnapshot().
import { chunk, mediaUrls } from "../../src/lib/cf-purge";
import { isPublicEligible } from "../../src/lib/owner-content";
import { fastPost, type PostT } from "../../src/lib/posts";
import {
  NEEDS_REBUILD_KEY,
  publishSnapshot,
  sqlMetaStore,
  type FeedStore,
  type MetaStore,
  type PublishResult,
} from "../../src/lib/publish-core";
import { mediaBase, query, type Env } from "../env";

export function bucketStore(env: Env): FeedStore {
  return {
    async get(key) {
      const object = await env.MEDIA.get(key);
      return object ? object.text() : null;
    },
    async put(key, body, cache) {
      // Type and cache rule are set on every file; storage adds neither by itself.
      await env.MEDIA.put(key, body, {
        httpMetadata: { contentType: "application/json", cacheControl: cache },
      });
    },
    async del(key) {
      await env.MEDIA.delete(key);
    },
    async list(prefix) {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await env.MEDIA.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
        for (const object of r.objects) keys.push(object.key);
        if (!r.truncated || !r.cursor) break;
        cursor = r.cursor;
      }
      return keys;
    },
  };
}

export const databaseMeta = (env: Env): MetaStore =>
  sqlMetaStore(async (sql, params) => (await query(env.DB, sql, params ?? [])).results);

/** Every post visitors may see. An unreadable row is skipped, never published. */
export async function readPublicPosts(env: Env): Promise<PostT[]> {
  const rows = (await query(env.DB, "SELECT body, status FROM posts")).results;
  const out: PostT[] = [];
  for (const row of rows) {
    try {
      const post = fastPost(JSON.parse(String(row["body"] ?? "null")));
      if (post && isPublicEligible(String(row["status"] ?? ""), post.published))
        out.push({ ...post, published: true });
    } catch {
      /* skipped */
    }
  }
  return out;
}

/** Clears addresses from Cloudflare's cache, 30 per call. Without the purge settings: nothing. */
export async function purgeMedia(
  env: Env,
  keys: string[],
): Promise<{ purged: number; failed: number }> {
  if (!env.CF_ZONE_ID || !env.CF_API_TOKEN || keys.length === 0) return { purged: 0, failed: 0 };
  let purged = 0;
  let failed = 0;
  for (const files of chunk(mediaUrls(keys, mediaBase(env)))) {
    try {
      const r = await fetch(
        `https://api.cloudflare.com/client/v4/zones/${env.CF_ZONE_ID}/purge_cache`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${env.CF_API_TOKEN}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ files }),
          signal: AbortSignal.timeout(8000),
        },
      );
      if (r.ok) purged += files.length;
      else failed += files.length;
    } catch {
      failed += files.length;
    }
  }
  return { purged, failed };
}

export type PublishAnswer =
  | ({ ok: true; purged: number } & PublishResult)
  | { ok: false; needsRebuild: true; error: string };

/**
 * Publishes a new version. If it fails after the database already changed, the database is
 * flagged so the admin page shows "Rebuild all", and the answer says so instead of throwing.
 * `alsoPurge` are extra storage addresses removed by the caller (a deleted video's files).
 */
export async function publishFeed(
  env: Env,
  opts: { full?: boolean; now?: Date; alsoPurge?: string[] } = {},
): Promise<PublishAnswer> {
  const meta = databaseMeta(env);
  try {
    const result = await publishSnapshot(
      bucketStore(env),
      meta,
      await readPublicPosts(env),
      opts.now ?? new Date(),
      opts.full ? { full: true } : {},
    );
    await meta.set(NEEDS_REBUILD_KEY, "0");
    const { purged } = await purgeMedia(env, [
      "feed/latest.json",
      ...result.deleted,
      ...(opts.alsoPurge ?? []),
    ]);
    return { ok: true, purged, ...result };
  } catch (e) {
    await meta.set(NEEDS_REBUILD_KEY, "1").catch(() => undefined);
    return {
      ok: false,
      needsRebuild: true,
      error: e instanceof Error ? e.message : "publish failed",
    };
  }
}

export async function needsRebuild(env: Env): Promise<boolean> {
  try {
    return (await databaseMeta(env).get(NEEDS_REBUILD_KEY)) === "1";
  } catch {
    return false;
  }
}
