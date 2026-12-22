// Pure helpers for the k6 load test: which addresses to request and how to read Cloudflare's
// cache answer. No k6 imports here, so the project's own tests can check this logic.
export type FeedItem = { id?: string; hash?: string; thumb?: string; src?: string };
export type Kind = "manifest" | "feed" | "post" | "poster" | "video";
export type Target = { url: string; kind: Kind };

export const KINDS: Kind[] = ["manifest", "feed", "post", "poster", "video"];
/** Every value Cloudflare puts in the cf-cache-status header, plus NONE (header absent). */
export const STATES = [
  "HIT",
  "MISS",
  "EXPIRED",
  "REVALIDATED",
  "UPDATING",
  "STALE",
  "BYPASS",
  "DYNAMIC",
  "NONE",
] as const;
export type State = (typeof STATES)[number];

export const trimBase = (base: string) => base.replace(/\/+$/, "");

/** Full address of a file on the media address, or null when it lives anywhere else. */
export function onMedia(base: string, path: string | undefined): string | null {
  if (!path) return null;
  const root = trimBase(base);
  if (/^https?:\/\//i.test(path)) return path.startsWith(`${root}/`) ? path : null;
  if (path.startsWith("//")) return null;
  return `${root}/${path.replace(/^\/+/, "")}`;
}

/** The feed files every visitor reads for one published version. */
export function feedTargets(base: string, v: number): Target[] {
  const root = trimBase(base);
  const versioned = ["new.json", "featured.json", "hidden.json", "tags.json", "pool/s0.json"];
  return [
    { url: `${root}/feed/latest.json`, kind: "manifest" },
    ...versioned.map((f): Target => ({ url: `${root}/feed/v${v}/${f}`, kind: "feed" })),
  ];
}

/** Posters, videos and post files of the given feed items, media address only, no repeats. */
export function mediaTargets(
  base: string,
  items: FeedItem[],
  renditions: string[] = ["360", "540"],
): Target[] {
  const out = new Map<string, Target>();
  const add = (path: string | undefined, kind: Kind) => {
    const url = onMedia(base, path);
    if (url && !out.has(url)) out.set(url, { url, kind });
  };
  for (const item of items) {
    if (item.id) add(`post/${encodeURIComponent(item.id)}.json`, "post");
    add(item.thumb, "poster");
    if (item.hash) for (const r of renditions) add(`v/${item.hash}_${r}.mp4`, "video");
    else add(item.src, "video");
  }
  return [...out.values()];
}

/** Cloudflare's answer for one response, normalised. */
export function cacheState(header: string | undefined | null): State {
  const value = (header ?? "").trim().toUpperCase();
  return (STATES as readonly string[]).includes(value) ? (value as State) : "NONE";
}

/** Only HIT means the file came from Cloudflare's cache without touching storage. */
export const isHit = (header: string | undefined | null) => cacheState(header) === "HIT";

/** Share of responses that were cache hits, 0..1 (0 when nothing was requested). */
export function hitRatio(counts: Partial<Record<State, number>>): number {
  let total = 0;
  for (const state of STATES) total += counts[state] ?? 0;
  return total === 0 ? 0 : (counts.HIT ?? 0) / total;
}
