// Network and Data Saver rules for video: which file size to play, how eagerly to load the next
// video, and the choices a visitor made (kept on this device only).
import { MEDIA_BASE } from "./env";
import type { PostT } from "./posts";

export type Rendition = 360 | 540 | 720;
type Connection = { saveData?: boolean; effectiveType?: string; type?: string };

const SAVER_KEY = "lg:datasaver";
const UNMUTED_KEY = "lg:unmuted";
const CHANGE = "lg-datasaver";

function connection(): Connection | undefined {
  return typeof navigator === "undefined"
    ? undefined
    : (navigator as Navigator & { connection?: Connection }).connection;
}

/**
 * Data saver on (browser setting or our switch), or a slow network: 360.
 * Fast mobile data: 540. Everything else (wifi, desktop): 720.
 */
export function pickRendition(c: Connection | undefined, dataSaver: boolean): Rendition {
  if (dataSaver || c?.saveData) return 360;
  const speed = c?.effectiveType;
  if (speed === "slow-2g" || speed === "2g" || speed === "3g") return 360;
  if (speed === "4g" && c?.type === "cellular") return 540;
  return 720;
}

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function write(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    /* blocked storage: the choice lasts for this page only */
  }
}

export const dataSaverOn = () => read(SAVER_KEY);
export function setDataSaver(on: boolean) {
  write(SAVER_KEY, on);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE));
}
export function onDataSaverChange(listener: () => void): () => void {
  window.addEventListener(CHANGE, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE, listener);
    window.removeEventListener("storage", listener);
  };
}
/** True when either our switch or the browser's own data-saver setting is on. */
export const savingData = () => dataSaverOn() || connection()?.saveData === true;

/** Videos start muted; once a visitor turns sound on, later videos start with sound. */
export const soundChosen = () => read(UNMUTED_KEY);
export const rememberSound = (on: boolean) => write(UNMUTED_KEY, on);

/** The file to play: the right size for Studio-encoded uploads, the one file for everything else. */
export function playUrl(
  p: Pick<PostT, "hash" | "videoUrl">,
  rendition: Rendition = pickRendition(connection(), dataSaverOn()),
): string {
  return p.hash ? `${MEDIA_BASE}/v/${p.hash}_${rendition}.mp4` : p.videoUrl;
}

/** How the hidden "next" video loads: the whole file normally, only its header in data saver. */
export const nextPreload = (): "auto" | "metadata" => (savingData() ? "metadata" : "auto");

const postersRequested = new Set<string>();
/** Loads a poster ahead of time with an Image object (never a video request). */
export function preloadPoster(url: string | undefined): void {
  if (!url || typeof Image === "undefined" || postersRequested.has(url)) return;
  if (postersRequested.size > 200) postersRequested.clear();
  postersRequested.add(url);
  new Image().src = url;
}
