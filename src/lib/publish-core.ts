// Stores one new version of the visitor files. Shared by Studio (static-publisher.server.ts) and
// the owner Worker (worker/): storage and database are passed in, so this file runs anywhere.
// Order matters: versioned files, archive pages and post files first, search files next and
// feed/latest.json LAST, so visitors never follow the manifest to a file that is not there.
import type { PostT } from "./posts";
import {
  buildSnapshot,
  CACHE_LATEST,
  EMPTY_STATE,
  expiredVersions,
  type PublishState,
  type StaticFile,
} from "./static-feed";

/** Where the files live. Storage errors throw; a missing file reads as null. */
export type FeedStore = {
  get(key: string): Promise<string | null>;
  put(key: string, body: string, cache: string): Promise<void>;
  del(key: string): Promise<void>;
  /** Every address that starts with the prefix. */
  list(prefix: string): Promise<string[]>;
};
/** The owner database: one saved state value and the list of published versions. */
export type MetaStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  addVersion(v: number, at: number): Promise<void>;
  versions(): Promise<{ v: number; at: number }[]>;
  dropVersions(vs: number[]): Promise<void>;
};

export type PublishResult = {
  v: number;
  posts: number;
  written: number;
  removed: number;
  failed: number;
  /** Ids that left the public site in this run. */
  gone: string[];
  /** Addresses deleted from storage in this run (to purge from the CDN). */
  deleted: string[];
};

export const STATE_KEY = "publish_state";
export const NEEDS_REBUILD_KEY = "needs_rebuild";
const WRITES_AT_ONCE = 20;

async function each<T>(list: T[], run: (item: T) => Promise<void>): Promise<T[]> {
  const failed: T[] = [];
  for (let i = 0; i < list.length; i += WRITES_AT_ONCE) {
    await Promise.all(
      list.slice(i, i + WRITES_AT_ONCE).map((item) => run(item).catch(() => void failed.push(item))),
    );
  }
  return failed;
}

function parseState(text: string | null): PublishState | null {
  if (!text) return null;
  try {
    const s = JSON.parse(text) as Partial<PublishState> | null;
    if (!s || typeof s !== "object") return null;
    return {
      posts: s.posts && typeof s.posts === "object" ? s.posts : {},
      hidden: s.hidden && typeof s.hidden === "object" ? s.hidden : {},
      archive: Array.isArray(s.archive) ? s.archive : [],
      shards: s.shards && typeof s.shards === "object" ? s.shards : {},
    };
  } catch {
    return null;
  }
}

function lastVersion(text: string | null): number {
  try {
    const v = (JSON.parse(text ?? "null") as { v?: unknown } | null)?.v;
    return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

/**
 * Writes one new feed version for the given posts. `full` forgets what earlier runs stored, so
 * every post file, archive page and search file is written again ("Rebuild all").
 */
export async function publishSnapshot(
  store: FeedStore,
  meta: MetaStore,
  all: PostT[],
  now: Date = new Date(),
  opts: { full?: boolean } = {},
): Promise<PublishResult> {
  const lastV = lastVersion(await store.get("feed/latest.json"));
  const saved = parseState(await meta.get(STATE_KEY));
  // A full rebuild rewrites everything but still remembers what was hidden and which archive
  // revisions exist, so removed posts stay removed and old revisions are cleaned up.
  const blank = (o: Record<string, string>) => Object.fromEntries(Object.keys(o).map((k) => [k, ""]));
  const prev: PublishState = saved
    ? opts.full
      ? {
          posts: blank(saved.posts),
          shards: blank(saved.shards),
          hidden: saved.hidden,
          archive: saved.archive.map((a) => ({ rev: a.rev, print: "" })),
        }
      : saved
    : EMPTY_STATE;
  // Versioned addresses are cached for a year, so a version number is never reused.
  const v = Math.max(lastV + 1, now.getTime());
  const snap = buildSnapshot(all, v, now, prev);

  const put = (f: StaticFile) => store.put(f.key, f.body, f.cache);
  const failedPosts = await each(snap.posts, put);
  const failedLists = await each([...snap.versioned, ...snap.archive], put);
  if (failedLists.length > 0) throw new Error("feed files could not be stored");
  const failedShards = await each(snap.shards, put);
  await store.put("feed/latest.json", JSON.stringify(snap.manifest), CACHE_LATEST);

  // From here on visitors see the new version. What follows only tidies up.
  const state = snap.state;
  for (const f of failedPosts) delete state.posts[f.key.slice("post/".length, -".json".length)];
  for (const f of failedShards) delete state.shards[f.key];
  const remove = new Set(snap.remove);
  if (!saved) {
    // First run with this publisher: clear files written by the older layout.
    const keep = new Set(snap.archive.map((f) => f.key));
    for (const key of await store.list("archive/").catch(() => [])) if (!keep.has(key)) remove.add(key);
    for (const key of await store.list("search/v").catch(() => [])) remove.add(key);
    if (lastV > 0) await meta.addVersion(lastV, now.getTime() - 1).catch(() => undefined);
  }
  const failedRemovals = new Set(await each([...remove], (key) => store.del(key)));
  // A post file that could not be removed stays marked so the next run tries again.
  for (const key of failedRemovals)
    if (key.startsWith("post/")) state.posts[key.slice("post/".length, -".json".length)] = "gone";

  await meta.addVersion(v, now.getTime());
  const expired = expiredVersions(await meta.versions(), now.getTime()).filter((old) => old !== v);
  const dropped: number[] = [];
  for (const old of expired) {
    const keys = await store.list(`feed/v${old}/`).catch(() => null);
    if (keys && (await each(keys, (key) => store.del(key))).length === 0) dropped.push(old);
  }
  if (dropped.length) await meta.dropVersions(dropped);
  await meta.set(STATE_KEY, JSON.stringify(state));

  return {
    v,
    posts: snap.count,
    written: snap.posts.length + snap.shards.length - failedPosts.length - failedShards.length,
    removed: remove.size - failedRemovals.size,
    failed: failedPosts.length + failedShards.length + failedRemovals.size,
    gone: snap.gone,
    deleted: [...remove].filter((key) => !failedRemovals.has(key)),
  };
}

/** Database statements behind MetaStore, for any way of running SQL (HTTP API or Worker binding). */
export function sqlMetaStore(
  run: (sql: string, params?: (string | number | null)[]) => Promise<Record<string, unknown>[]>,
): MetaStore {
  return {
    async get(key) {
      const rows = await run("SELECT value FROM meta WHERE key = ?1", [key]);
      const value = rows[0]?.["value"];
      return typeof value === "string" ? value : null;
    },
    async set(key, value) {
      await run(
        "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value],
      );
    },
    async addVersion(v, at) {
      await run("INSERT OR IGNORE INTO versions (v, created_at) VALUES (?1, ?2)", [v, at]);
    },
    async versions() {
      const rows = await run("SELECT v, created_at FROM versions ORDER BY created_at ASC LIMIT 500");
      return rows.map((r) => ({ v: Number(r["v"]), at: Number(r["created_at"]) }));
    },
    async dropVersions(vs) {
      for (const v of vs) await run("DELETE FROM versions WHERE v = ?1", [v]);
    },
  };
}
