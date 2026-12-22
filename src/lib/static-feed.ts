// Builds the static files visitors read from the media address (see lib/api.ts for the reader).
// Pure: no storage, no network. The publisher (static-publisher.server.ts) and the owner Worker
// (worker/) both store exactly what this returns, so there is one file contract.
import { mixFeed } from "./feed-mix";
import type { PostT } from "./posts";
import { shardKey, tagSlug, tokenize, type SearchEntry } from "./search-tokens";
import { parseVideoSource } from "./video-source";

export const POOL_SHARD = 100;
export const POOL_SHARDS = 5;
export const POOL_MAX = POOL_SHARD * POOL_SHARDS;
export const POOL_NEWEST = 200;
export const NEW_MAX = 100;
export const FEATURED_MAX = 50;
export const ARCHIVE_PAGE = 100;
export const TOP_TAGS = 30;
export const TAG_PAGE = 100;
export const SHARD_PAGE = 500;
export const RELATED = 12;
export const HIDDEN_DAYS = 30;
export const VERSION_KEEP_MS = 48 * 3600 * 1000;
const TITLE_MAX = 120;
const DAY_MS = 86_400_000;

/** Versioned files, media and archive revisions never change once written. */
export const CACHE_FOREVER = "public, max-age=31536000, immutable";
/** feed/latest.json: rechecked every 30 seconds. */
export const CACHE_LATEST = "public, s-maxage=30, max-age=30, stale-while-revalidate=300";
/** Post files and search files: rechecked every 5 minutes. */
export const CACHE_FIVE_MIN = "public, s-maxage=300, max-age=300";

export type FeedItem = {
  id: string;
  kind: "short" | "video";
  title: string;
  tags: string[];
  duration: number;
  hash: string;
  thumb: string;
  createdAt: string;
  featured: boolean;
  /** Only for imported or linked videos, which have one file or a player link instead of renditions. */
  src?: string;
};
export type PostFile = FeedItem & { description: string; related: string[] };
export type StaticFile = { key: string; body: string; cache: string };
export type StaticManifest = {
  v: number;
  updatedAt: string;
  archivePages: number;
  archiveRevs: Record<string, number>;
};

/** What the publisher remembers between runs, so it rewrites only what changed. */
export type PublishState = {
  /** post id -> fingerprint of its post file. */
  posts: Record<string, string>;
  /** post id -> time (ms) it was hidden or deleted; kept for 30 days. */
  hidden: Record<string, number>;
  /** archive page k -> current revision and fingerprint. */
  archive: { rev: number; print: string }[];
  /** search file address -> fingerprint. */
  shards: Record<string, string>;
};
export const EMPTY_STATE: PublishState = { posts: {}, hidden: {}, archive: [], shards: {} };

/** mulberry32: a small seeded random number generator (same seed, same numbers). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Number of whole UTC days since 1970-01-01: the seed for the older-post sample. */
export const utcDay = (now: Date) => Math.floor(now.getTime() / DAY_MS);

function seededShuffle<T>(list: T[], random: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

/** Topic tags of a post: its category first, then its own tags and #hashtags, as slugs, each once. */
export function postTags(p: Pick<PostT, "category" | "tags" | "title" | "text">): string[] {
  const hashtags = [...`${p.title} ${p.text}`.matchAll(/#([\p{L}\p{N}_]{2,30})/gu)].map((m) => m[1] ?? "");
  const out: string[] = [];
  for (const raw of [p.category, ...p.tags, ...hashtags]) {
    const slug = tagSlug(raw);
    if (slug.length >= 2 && !out.includes(slug)) out.push(slug);
    if (out.length >= 8) break;
  }
  return out;
}

export function feedItem(p: PostT): FeedItem {
  const thumb = p.hash
    ? `t/${p.hash}.webp`
    : p.imageUrl || (p.videoUrl ? (parseVideoSource(p.videoUrl).thumb ?? "") : "");
  return {
    id: p.id,
    kind: p.ratio >= 1 ? "video" : "short",
    title: p.title.slice(0, TITLE_MAX),
    tags: postTags(p),
    duration: Math.round(p.duration),
    hash: p.hash,
    thumb,
    createdAt: new Date(p.createdAt).toISOString(),
    featured: p.pinned,
    ...(p.hash ? {} : { src: p.videoUrl }),
  };
}

/** Newest first; the id settles ties so the same posts always give the same files. */
export function publicOrder(posts: PostT[]): PostT[] {
  const seen = new Set<string>();
  return posts
    .filter((p) => p.published && !seen.has(p.id) && (seen.add(p.id), true))
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Short fingerprint of a file's text, used only to skip rewriting a file that did not change. */
export function fingerprint(text: string): string {
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * The pool everyone gets: featured posts first, then the newest, then a sample of older posts.
 * The sample is drawn with a generator seeded by the UTC day, and each block is mixed with the
 * same seed, so the pool changes only when the content or the day changes.
 */
export function buildPool(ordered: PostT[], now: Date): PostT[] {
  const seed = utcDay(now);
  const featured = ordered.filter((p) => p.pinned).slice(0, FEATURED_MAX);
  const taken = new Set(featured.map((p) => p.id));
  const rest = ordered.filter((p) => !taken.has(p.id));
  const newest = rest.slice(0, POOL_NEWEST);
  const room = Math.max(0, POOL_MAX - featured.length - newest.length);
  const older = seededShuffle(rest.slice(POOL_NEWEST), mulberry32(seed)).slice(0, room);
  // Within a block, posts from the same account are spread apart (never twice in a row).
  const unpinned = <T extends PostT>(list: T[]) => list.map((p) => ({ ...p, pinned: false }));
  const block = (list: PostT[], salt: number) => {
    const byId = new Map(list.map((p) => [p.id, p]));
    return mixFeed(unpinned(list), seed + salt).map((p) => byId.get(p.id) as PostT);
  };
  return [...featured, ...block(newest, 1), ...block(older, 2)].slice(0, POOL_MAX);
}

export type Snapshot = {
  manifest: StaticManifest;
  /** Files under feed/v{N}/: written first, never rewritten. */
  versioned: StaticFile[];
  /** New archive revisions to write. */
  archive: StaticFile[];
  /** Search files whose content changed. */
  shards: StaticFile[];
  /** Post files whose content changed. */
  posts: StaticFile[];
  /** Addresses that no longer belong to the site: removed after latest.json is written. */
  remove: string[];
  /** Ids that left the public site in this run (for removing their media and purging the CDN). */
  gone: string[];
  state: PublishState;
  count: number;
};

export function buildSnapshot(
  all: PostT[],
  v: number,
  now: Date,
  prev: PublishState = EMPTY_STATE,
): Snapshot {
  const ordered = publicOrder(all);
  const items = ordered.map(feedItem);
  const byId = new Map(items.map((it) => [it.id, it]));
  const forever = (key: string, data: unknown): StaticFile => ({
    key,
    body: JSON.stringify(data),
    cache: CACHE_FOREVER,
  });
  const remove: string[] = [];

  // Hidden list: every id that was public last time and is not now, kept for 30 days.
  const hidden: Record<string, number> = {};
  const cutoff = now.getTime() - HIDDEN_DAYS * DAY_MS;
  for (const [id, at] of Object.entries(prev.hidden)) if (at >= cutoff && !byId.has(id)) hidden[id] = at;
  const gone = Object.keys(prev.posts).filter((id) => !byId.has(id));
  for (const id of gone) hidden[id] ??= now.getTime();

  const pool = buildPool(ordered, now).map((p) => byId.get(p.id) as FeedItem);
  const versioned: StaticFile[] = [];
  for (let k = 0; k < POOL_SHARDS; k++) {
    versioned.push(forever(`feed/v${v}/pool/s${k}.json`, pool.slice(k * POOL_SHARD, (k + 1) * POOL_SHARD)));
  }
  versioned.push(forever(`feed/v${v}/new.json`, items.slice(0, NEW_MAX)));
  versioned.push(
    forever(
      `feed/v${v}/featured.json`,
      items.filter((it) => it.featured).slice(0, FEATURED_MAX),
    ),
  );
  versioned.push(forever(`feed/v${v}/hidden.json`, { ids: Object.keys(hidden).sort() }));

  const tagCount = new Map<string, number>();
  for (const it of items) for (const t of it.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  const topTags = [...tagCount.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, TOP_TAGS);
  versioned.push(
    forever(
      `feed/v${v}/tags.json`,
      topTags.map(([tag, count]) => ({ tag, count })),
    ),
  );
  for (const [tag] of topTags) {
    versioned.push(
      forever(
        `feed/v${v}/tag/${tag}.json`,
        items.filter((it) => it.tags.includes(tag)).slice(0, TAG_PAGE),
      ),
    );
  }

  // Archive: fixed pages of 100 by publish order (oldest first), written only when full. A page
  // gets a new revision only when something inside it changed; the unfinished page is in new.json.
  const oldestFirst = [...items].reverse();
  const archivePages = Math.floor(oldestFirst.length / ARCHIVE_PAGE);
  const archive: StaticFile[] = [];
  const archiveState: PublishState["archive"] = [];
  const archiveRevs: Record<string, number> = {};
  for (let k = 0; k < archivePages; k++) {
    const page = oldestFirst.slice(k * ARCHIVE_PAGE, (k + 1) * ARCHIVE_PAGE).reverse();
    const body = JSON.stringify(page);
    const print = fingerprint(body);
    const before = prev.archive[k];
    const rev = before ? (before.print === print ? before.rev : before.rev + 1) : 1;
    if (!before || before.print !== print) {
      archive.push({ key: `archive/p${k}.r${rev}.json`, body, cache: CACHE_FOREVER });
      if (before) remove.push(`archive/p${k}.r${before.rev}.json`);
    }
    archiveState.push({ rev, print });
    archiveRevs[String(k)] = rev;
  }
  for (let k = archivePages; k < prev.archive.length; k++) {
    const before = prev.archive[k];
    if (before) remove.push(`archive/p${k}.r${before.rev}.json`);
  }

  // Search: one file per word prefix, newest 500 entries per page; only changed files are written.
  const byPrefix = new Map<string, SearchEntry[]>();
  for (const it of items) {
    const entry: SearchEntry = { id: it.id, title: it.title, thumb: it.thumb, tags: it.tags };
    const prefixes = new Set(tokenize(`${it.title} ${it.tags.join(" ")}`).map((t) => t.prefix));
    for (const prefix of prefixes) (byPrefix.get(prefix) ?? byPrefix.set(prefix, []).get(prefix)!).push(entry);
  }
  const shards: StaticFile[] = [];
  const shardState: Record<string, string> = {};
  for (const [prefix, entries] of byPrefix) {
    const pages = Math.ceil(entries.length / SHARD_PAGE);
    for (let page = 0; page < pages; page++) {
      const key = shardKey(prefix, page);
      const body = JSON.stringify({
        pages,
        items: entries.slice(page * SHARD_PAGE, (page + 1) * SHARD_PAGE),
      });
      const print = fingerprint(body);
      shardState[key] = print;
      if (prev.shards[key] !== print) shards.push({ key, body, cache: CACHE_FIVE_MIN });
    }
  }
  for (const key of Object.keys(prev.shards)) if (!(key in shardState)) remove.push(key);

  // One file per public post; unchanged ones are not written again.
  const posts: StaticFile[] = [];
  const postState: Record<string, string> = {};
  const idsByTag = new Map<string, string[]>();
  for (const it of items)
    for (const t of it.tags) (idsByTag.get(t) ?? idsByTag.set(t, []).get(t)!).push(it.id);
  ordered.forEach((p, i) => {
    const item = items[i] as FeedItem;
    // Related: newest posts sharing a tag first, then the posts that follow this one.
    const related: string[] = [];
    const add = (id: string | undefined) => {
      if (id && id !== item.id && related.length < RELATED && !related.includes(id)) related.push(id);
    };
    for (const t of item.tags) for (const id of (idsByTag.get(t) ?? []).slice(0, RELATED + 1)) add(id);
    for (let n = 1; n <= RELATED * 2 && related.length < RELATED; n++) add(items[(i + n) % items.length]?.id);
    const body = JSON.stringify({ ...item, description: p.text, related } satisfies PostFile);
    const print = fingerprint(body);
    postState[p.id] = print;
    if (prev.posts[p.id] !== print) posts.push({ key: `post/${p.id}.json`, body, cache: CACHE_FIVE_MIN });
  });
  for (const id of gone) remove.push(`post/${id}.json`);

  return {
    manifest: { v, updatedAt: now.toISOString(), archivePages, archiveRevs },
    versioned,
    archive,
    shards,
    posts,
    remove,
    gone,
    state: { posts: postState, hidden, archive: archiveState, shards: shardState },
    count: items.length,
  };
}

/** Versions that stopped being current more than 48 hours ago (the newest version is never returned). */
export function expiredVersions(versions: { v: number; at: number }[], now: number): number[] {
  const sorted = [...versions].sort((a, b) => a.at - b.at || a.v - b.v);
  const out: number[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const next = sorted[i + 1];
    const cur = sorted[i];
    if (cur && next && next.at <= now - VERSION_KEEP_MS) out.push(cur.v);
  }
  return out;
}
