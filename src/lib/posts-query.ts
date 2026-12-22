// Shared posts queries (Home, Shorts, Explore, Search, watch page): one cache entry per list.
// Everything here reads static files from the media CDN (lib/api.ts); visitors never call the server.
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import {
  fetchArchivePage,
  fetchFeatured,
  fetchFeed,
  fetchManifest,
  fetchNew,
  fetchPost,
  fetchTag,
  fetchTags,
} from "@/lib/api";
import { tagSlug } from "@/lib/search-tokens";
import { loadRank, orderForYou } from "@/lib/ranker";
import type { PostT } from "@/lib/posts";

export const FEED_PAGE = 20;
export type FeedPage = { posts: PostT[]; next: string | null; cats: string[] };

/** The three Home lists. Anything else in the address means For You. */
export type HomeTab = "foryou" | "new" | "featured";
export const homeTab = (v: string | undefined): HomeTab =>
  v === "new" || v === "featured" ? v : "foryou";

// Always a list (never undefined), so no page can crash with "data is undefined".
export const postsQuery = queryOptions({
  queryKey: ["posts"],
  queryFn: () => fetchFeed(),
  staleTime: 30_000,
});

/** Owner-pinned posts for the Featured row on Home. */
export const featuredQuery = queryOptions({
  queryKey: ["featured"],
  queryFn: () => fetchFeatured(),
  staleTime: 30_000,
});

/** One post from its own file (removed or unpublished → null). */
export const postQuery = (id: string) =>
  queryOptions({
    queryKey: ["post", id],
    queryFn: () => fetchPost(id),
    staleTime: 30_000,
  });

export type TagPage = { posts: PostT[]; total: number };
/** A topic as it appears in addresses ("Hip Hop" and "#hip-hop" are the same topic). */
export const tagFromAddress = (raw: string): string => tagSlug(raw);
/**
 * One topic page from its static file on the media address. null = this topic has no page (only
 * the 30 most used topics get one). `total` is the topic's full count from the topic list; the
 * page itself holds its 100 newest videos.
 */
export async function loadTagPage(raw: string): Promise<TagPage | null> {
  const tag = tagFromAddress(raw);
  if (!tag) return null;
  const posts = await fetchTag(tag);
  if (!posts) return null;
  const listed = (await fetchTags()).find((t) => t.tag === tag)?.count ?? 0;
  return { posts, total: Math.max(listed, posts.length) };
}
export const tagQuery = (raw: string) =>
  queryOptions({
    queryKey: ["tag", tagFromAddress(raw)],
    queryFn: () => loadTagPage(raw),
    staleTime: 30_000,
  });
/** The 30 most used topics, for Explore. */
export const tagsQuery = queryOptions({
  queryKey: ["tags"],
  queryFn: () => fetchTags(),
  staleTime: 30_000,
});

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  const steps: [number, string][] = [
    [31536000, "year"],
    [2592000, "month"],
    [604800, "week"],
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [n, u] of steps)
    if (s >= n) {
      const v = Math.floor(s / n);
      return `${v} ${u}${v > 1 ? "s" : ""} ago`;
    }
  return "just now";
}

/** Cuts one Home page of 20 from an already ordered list. Cursor "o:offset" continues the same
 *  list; after its end, "a:k" continues into archive page k (newest archive page first). */
export function cutFeedPage(
  ordered: PostT[],
  cursor: string | undefined,
  archivePages: number,
): FeedPage {
  const m = /^o:(\d{1,6})$/.exec(cursor ?? "");
  const offset = m ? Number(m[1]) : 0;
  const posts = ordered.slice(offset, offset + FEED_PAGE);
  const end = offset + posts.length;
  return {
    posts,
    next: end < ordered.length ? `o:${end}` : archivePages > 0 ? `a:${archivePages - 1}` : null,
    cats: offset === 0 ? [...new Set(ordered.map((p) => p.category).filter(Boolean))] : [],
  };
}

/** New: newest first. */
export const newestFirst = (list: PostT[]): PostT[] =>
  [...list].sort((a, b) => b.createdAt - a.createdAt);

// The order a visitor started scrolling keeps its place until they reload: later pages are cut
// from the same list, so nothing repeats or jumps while they scroll.
const orders = new Map<HomeTab, PostT[]>();
async function orderedList(tab: HomeTab, restart: boolean): Promise<PostT[]> {
  const kept = orders.get(tab);
  if (kept && !restart) return kept;
  const list =
    tab === "featured"
      ? await fetchFeatured()
      : tab === "new"
        ? newestFirst((await fetchNew()) ?? (await fetchFeed()))
        : // For You is ranked on this device from what was watched here; nothing is sent anywhere.
          orderForYou(await fetchFeed(), loadRank());
  orders.set(tab, list);
  return list;
}

async function loadFeedPage(tab: HomeTab, cursor: string | undefined): Promise<FeedPage> {
  const a = /^a:(\d{1,6})$/.exec(cursor ?? "");
  if (a) {
    const k = Number(a[1]);
    return {
      posts: newestFirst(await fetchArchivePage(k)),
      next: k > 0 ? `a:${k - 1}` : null,
      cats: [],
    };
  }
  const [list, manifest] = await Promise.all([orderedList(tab, !cursor), fetchManifest()]);
  // Featured is a short hand-picked list; For You and New continue into the older pages.
  return cutFeedPage(list, cursor, tab === "featured" ? 0 : (manifest?.archivePages ?? 0));
}

/** Home feed, 20 posts per page; the next page loads as the viewer scrolls. The category chips
 *  filter in the browser, so every chip of a tab shares the same downloaded files. */
export const feedQuery = (tab: HomeTab = "foryou") =>
  infiniteQueryOptions({
    queryKey: ["feed", tab],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => loadFeedPage(tab, pageParam),
    getNextPageParam: (last) => last.next ?? undefined,
    // Never swap the visible feed right after load.
    staleTime: Infinity,
  });
