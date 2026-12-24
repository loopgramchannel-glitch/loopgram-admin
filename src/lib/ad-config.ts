// Ad settings shared by Studio (owner) and the visitor pages. Pure: no network, no storage writes
// except the owner mark. Visitors read one small static file from the media address (ADS_FILE);
// when it is missing, unreadable or switched off, no ad code runs at all.
import { z } from "zod";

export const ADS_FILE = "site/ads.json";
/** Rechecked every minute, so a Studio switch reaches visitors quickly. */
export const ADS_CACHE = "public, s-maxage=60, max-age=60";
export const VAST_URL = "https://s.magsrv.com/v1/vast.php?idz=";
export const NATIVE_SCRIPT = "https://a.magsrv.com/ad-provider.js";
export const NATIVE_CLASS = "eas6a97888e20";
export const SKIP_AFTER = 5;
/** Home: the sponsored video sits in the third card position. */
export const HOME_VIDEO_AT = 2;
/** Explore: a sponsored card in every third hashtag row, as its fourth card. */
export const EXPLORE_ROW_EVERY = 3;
export const EXPLORE_ROW_AT = 3;

const zone = (id: string) => z.string().trim().regex(/^\d{0,12}$/).default(id).catch(id);
const every = (n: number) => z.number().int().default(n).catch(n);

export const AdSettings = z.object({
  /** Main switch. Off = no ad code and no empty space anywhere. */
  on: z.boolean().default(false).catch(false),
  home: z.boolean().default(false).catch(false),
  shorts: z.boolean().default(false).catch(false),
  explore: z.boolean().default(false).catch(false),
  shortsVideo: zone("6147432"),
  homeVideo: zone("6147436"),
  exploreVideo: zone("6147440"),
  homeNative: zone("6147444"),
  exploreNative: zone("6147448"),
  /** One full-screen ad after this many Shorts. */
  shortsEvery: every(8),
  /** One sponsored card after this many videos. */
  feedEvery: every(12),
});
export type AdSettingsT = z.infer<typeof AdSettings>;
export const ADS_OFF: AdSettingsT = AdSettings.parse({});

export type AdFile = AdSettingsT & { ownerHash: string };
export type Place = "home" | "shorts" | "explore";
export type PlaceAds = { video: string; native: string; every: number };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

/** The file visitors read. It never holds the owner key itself, only its fingerprint. */
export function publicAdFile(ads: AdSettingsT, ownerHash: string): AdFile {
  return { ...AdSettings.parse(ads), ownerHash };
}

/** Anything unreadable counts as "ads off". */
export function parseAdFile(raw: unknown): AdFile {
  if (!raw || typeof raw !== "object") return { ...ADS_OFF, ownerHash: "" };
  const r = AdSettings.safeParse(raw);
  const hash = (raw as { ownerHash?: unknown }).ownerHash;
  return { ...(r.success ? r.data : ADS_OFF), ownerHash: typeof hash === "string" ? hash : "" };
}

/**
 * The one rule for every ad: which zones a place may show, or null for "no ads here".
 * Null when the main switch or the place switch is off, always null for the owner, and null for
 * visitors saving mobile data (`saver`).
 */
export function adsFor(
  place: Place,
  file: AdFile | null | undefined,
  owner: boolean,
  saver = false,
): PlaceAds | null {
  if (!file || owner || saver || !file.on || !file[place]) return null;
  const video = place === "home" ? file.homeVideo : place === "shorts" ? file.shortsVideo : file.exploreVideo;
  const native = place === "home" ? file.homeNative : place === "explore" ? file.exploreNative : "";
  if (!video && !native) return null;
  return {
    video,
    native,
    every: place === "shorts" ? clamp(file.shortsEvery, 3, 50) : clamp(file.feedEvery, 4, 60),
  };
}

/** Home grid: which ad, if any, goes in front of the video at this position (0-based). */
export function feedAdAt(index: number, every: number): "video" | "native" | null {
  if (index === HOME_VIDEO_AT) return "video";
  return index > 0 && index % every === 0 ? "native" : null;
}

/** Home with fewer than three videos: the sponsored video goes after the last one instead. */
export function feedAdAtEnd(count: number): boolean {
  return count > 0 && count <= HOME_VIDEO_AT;
}

/** Shorts: the next ad goes after this many Shorts (always a multiple of `every`, never 0). */
export function nextShortsSlot(watched: number, every: number): number {
  return Math.max(1, Math.ceil(watched / every)) * every;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The owner mark: set only after the server confirmed the owner account (see useAuth), or by the
// owner's private link from Studio, whose key must match the fingerprint in the ad file.
const OWNER_FLAG = "lg:owner";
const OWNER_KEY = "lg:owner-key";
export const OWNER_PARAM = "lgowner";

export function markOwner(on: boolean): void {
  try {
    if (on) localStorage.setItem(OWNER_FLAG, "1");
    else localStorage.removeItem(OWNER_FLAG);
  } catch {
    /* storage blocked */
  }
}

/** Takes the owner key out of the address (so it is never shared by accident) and remembers it. */
export function takeOwnerKey(): void {
  try {
    const url = new URL(location.href);
    const key = url.searchParams.get(OWNER_PARAM);
    if (key === null) return;
    if (/^[a-f0-9]{16,64}$/.test(key)) localStorage.setItem(OWNER_KEY, key);
    else localStorage.removeItem(OWNER_KEY);
    url.searchParams.delete(OWNER_PARAM);
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  } catch {
    /* storage blocked */
  }
}

export async function isOwnerBrowser(ownerHash: string): Promise<boolean> {
  try {
    if (localStorage.getItem(OWNER_FLAG) === "1") return true;
    const key = localStorage.getItem(OWNER_KEY);
    return !!key && !!ownerHash && (await sha256Hex(key)) === ownerHash;
  } catch {
    return false;
  }
}
