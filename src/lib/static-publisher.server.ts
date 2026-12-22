// Server-only, owner-only: after Studio saves or removes a post, rewrites the static files
// visitors read from the media address and asks Cloudflare Pages to rebuild the prebuilt pages.
// Why: visitors never reach the database, so a change exists for them only once these files change.
import { isPublicEligible } from "./owner-content";
import { fastPost, type PostT } from "./posts";
import {
  NEEDS_REBUILD_KEY,
  publishSnapshot,
  sqlMetaStore,
  type FeedStore,
  type MetaStore,
  type PublishResult,
} from "./publish-core";
import { readEnv } from "./worker-env";

export type { FeedStore, MetaStore, PublishResult } from "./publish-core";
export type Rebuild = "sent" | "waiting" | "failed" | "not_configured";
export type SiteUpdate =
  | ({ ok: true; rebuild: Rebuild; purged: number } & PublishResult)
  | { ok: false; reason: "not_configured" | "failed" };

const REBUILD_GAP_MS = 60_000;
const DEPLOY_HOOK = /^https:\/\/api\.cloudflare\.com\/client\/v4\/pages\/webhooks\/deploy_hooks\/[\w-]+$/;

/** The media bucket, or null when its keys are not set. */
export async function bucketStore(): Promise<FeedStore | null> {
  const [id, secret, endpoint, bucket] = [
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_ENDPOINT",
    "R2_BUCKET_NAME",
  ].map((k) => readEnv(k).trim());
  if (!id || !secret || !endpoint || !bucket) return null;
  const { AwsClient } = await import("aws4fetch");
  const client = new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region: "auto" });
  const url = (key: string) =>
    `${endpoint.replace(/\/$/, "")}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const wait = () => AbortSignal.timeout(10_000);
  return {
    async get(key) {
      const r = await client.fetch(url(key), { signal: wait() });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`storage read ${r.status}`);
      return r.text();
    },
    async put(key, body, cache) {
      const r = await client.fetch(url(key), {
        method: "PUT",
        body,
        headers: { "content-type": "application/json", "cache-control": cache },
        signal: wait(),
      });
      if (!r.ok) throw new Error(`storage write ${r.status}`);
    },
    async del(key) {
      const r = await client.fetch(url(key), { method: "DELETE", signal: wait() });
      if (!r.ok && r.status !== 404) throw new Error(`storage delete ${r.status}`);
    },
    async list(prefix) {
      const keys: string[] = [];
      let token = "";
      for (let page = 0; page < 20; page++) {
        const q = new URLSearchParams({ "list-type": "2", prefix, "max-keys": "1000" });
        if (token) q.set("continuation-token", token);
        const r = await client.fetch(`${endpoint.replace(/\/$/, "")}/${bucket}?${q}`, { signal: wait() });
        if (!r.ok) throw new Error(`storage list ${r.status}`);
        const xml = await r.text();
        for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(decodeXml(m[1] ?? ""));
        token = /<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? "";
        if (!token) break;
      }
      return keys;
    },
  };
}

const decodeXml = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");

/** The owner database as the publisher's memory (tables meta and versions). */
export async function databaseMeta(): Promise<MetaStore> {
  const { d1 } = await import("./backend.server");
  return sqlMetaStore(async (sql, params) => (await d1(sql, params ?? [])).results);
}

/** Every post visitors may see, straight from the permanent store. */
export async function readPublicPosts(): Promise<PostT[]> {
  const { d1 } = await import("./backend.server");
  const r = await d1<{ body: string; status: string }>("SELECT body, status FROM posts");
  const out: PostT[] = [];
  for (const row of r.results) {
    try {
      const p = fastPost(JSON.parse(row.body));
      if (p && isPublicEligible(row.status, p.published)) out.push({ ...p, published: true });
    } catch {
      /* an unreadable row is skipped, never published */
    }
  }
  return out;
}

let lastRebuildAt = 0;
/**
 * Asks Cloudflare Pages for a new build so new videos get their own prebuilt page. At most one
 * request a minute per server instance: a bulk import must not start a build per video.
 */
export async function requestPagesRebuild(
  now = Date.now(),
  send: typeof fetch = fetch,
): Promise<Rebuild> {
  const hook = readEnv("CF_PAGES_DEPLOY_HOOK_URL").trim();
  if (!hook) return "not_configured";
  const { log } = await import("./log.server");
  // The address is a secret: it is checked, used, and never written to a log.
  if (!DEPLOY_HOOK.test(hook)) {
    log("warn", "pages.rebuild.bad_address");
    return "failed";
  }
  if (now - lastRebuildAt < REBUILD_GAP_MS) return "waiting";
  lastRebuildAt = now;
  try {
    const r = await send(hook, { method: "POST", signal: AbortSignal.timeout(8000) });
    if (r.ok) return "sent";
    log("warn", "pages.rebuild.failed", { status: r.status });
  } catch {
    log("warn", "pages.rebuild.failed", { status: 0 });
  }
  lastRebuildAt = 0;
  return "failed";
}

/** Test helper: forget when the last rebuild was requested. */
export function resetRebuildGap() {
  lastRebuildAt = 0;
}

let queue: Promise<unknown> = Promise.resolve();
/**
 * Called after a post is saved, hidden or removed ("full" rebuilds every file). Never throws:
 * the post is already saved, so a problem here is logged, the database is flagged as needing a
 * rebuild, and the result says so instead of failing the owner's action.
 */
export function updateVisitorSite(reason: string, opts: { full?: boolean } = {}): Promise<SiteUpdate> {
  const run = queue.then(async (): Promise<SiteUpdate> => {
    const { log } = await import("./log.server");
    let meta: MetaStore | null = null;
    try {
      const store = await bucketStore();
      if (!store) {
        log("warn", "site.publish.not_configured", { reason });
        return { ok: false, reason: "not_configured" };
      }
      meta = await databaseMeta();
      const result = await publishSnapshot(store, meta, await readPublicPosts(), new Date(), opts);
      await meta.set(NEEDS_REBUILD_KEY, "0");
      const { purgeMediaKeys } = await import("./cf-purge.server");
      const { purged } = await purgeMediaKeys(["feed/latest.json", ...result.deleted]);
      const rebuild = await requestPagesRebuild();
      log(result.failed ? "warn" : "info", "site.publish", { reason, rebuild, purged, ...result, gone: result.gone.length, deleted: result.deleted.length });
      return { ok: true, rebuild, purged, ...result };
    } catch (e) {
      log("error", "site.publish.failed", { reason, error: e instanceof Error ? e.message : "unknown" });
      await meta?.set(NEEDS_REBUILD_KEY, "1").catch(() => undefined);
      return { ok: false, reason: "failed" };
    }
  });
  queue = run.catch(() => null);
  return run;
}

/** True when the last publish failed after the database changed: Studio shows "Rebuild all". */
export async function needsRebuild(): Promise<boolean> {
  try {
    return (await (await databaseMeta()).get(NEEDS_REBUILD_KEY)) === "1";
  } catch {
    return false;
  }
}
