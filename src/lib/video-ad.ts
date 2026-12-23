// Reads one video ad from an ExoClick zone (VAST 3.0) in the visitor's browser.
// No ad, a slow answer or a blocked request all mean the same thing: null, and the page shows nothing.
import { SKIP_AFTER, VAST_URL } from "./ad-config";

export type VideoAdT = {
  src: string;
  click: string;
  impressions: string[];
  clicks: string[];
  /** start, firstQuartile, midpoint, thirdQuartile, complete, skip. */
  events: Record<string, string[]>;
  skipAfter: number;
};
type Parsed = { ad: VideoAdT | null; wrapper: string };

const web = (s: string | null | undefined) => {
  const u = (s ?? "").trim();
  return /^https:\/\/[^\s"'<>]+$/.test(u) ? u : "";
};
const seconds = (clock: string | null) => {
  const m = /^(\d+):(\d\d):(\d\d)/.exec(clock ?? "");
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
};

export function parseVast(xml: string): Parsed {
  const none: Parsed = { ad: null, wrapper: "" };
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xml, "text/xml");
  } catch {
    return none;
  }
  if (doc.querySelector("parsererror") || !doc.querySelector("Ad")) return none;
  const all = (name: string) => [...doc.getElementsByTagName(name)];
  const urls = (name: string) => all(name).map((n) => web(n.textContent)).filter(Boolean);
  const events: Record<string, string[]> = {};
  for (const t of all("Tracking")) {
    const name = t.getAttribute("event") ?? "";
    const url = web(t.textContent);
    if (name && url) (events[name] ??= []).push(url);
  }
  const files = all("MediaFile")
    .map((m) => ({
      url: web(m.textContent),
      mp4: /mp4/i.test(m.getAttribute("type") ?? ""),
      width: Number(m.getAttribute("width")) || 0,
    }))
    .filter((f) => f.url && f.mp4)
    .sort((a, b) => (a.width > 1280 ? 1 : 0) - (b.width > 1280 ? 1 : 0) || b.width - a.width);
  const skip = seconds(doc.querySelector("Linear")?.getAttribute("skipoffset") ?? null);
  const ad: VideoAdT = {
    src: files[0]?.url ?? "",
    click: urls("ClickThrough")[0] ?? "",
    impressions: urls("Impression"),
    clicks: urls("ClickTracking"),
    events,
    skipAfter: skip > 0 ? skip : SKIP_AFTER,
  };
  return { ad, wrapper: urls("VASTAdTagURI")[0] ?? "" };
}

/** A wrapper's tracking is kept and added to the ad it points at. */
export function mergeAds(outer: VideoAdT, inner: VideoAdT): VideoAdT {
  const events = { ...inner.events };
  for (const [k, v] of Object.entries(outer.events)) events[k] = [...v, ...(events[k] ?? [])];
  return {
    ...inner,
    click: inner.click || outer.click,
    impressions: [...outer.impressions, ...inner.impressions],
    clicks: [...outer.clicks, ...inner.clicks],
    events,
  };
}

export async function loadVideoAd(zone: string): Promise<VideoAdT | null> {
  if (!/^\d{1,12}$/.test(zone)) return null;
  let url = VAST_URL + zone;
  let outer: VideoAdT | null = null;
  try {
    for (let hop = 0; hop < 3 && url; hop++) {
      const r = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(6000) });
      if (!r.ok) return null;
      const { ad, wrapper } = parseVast(await r.text());
      if (!ad) return null;
      const merged: VideoAdT = outer ? mergeAds(outer, ad) : ad;
      if (merged.src) return merged;
      outer = merged;
      url = wrapper;
    }
  } catch {
    /* blocked, offline or too slow */
  }
  return null;
}

/** Tells the ad network something happened (shown, clicked, a quarter watched...). Each address once. */
export function ping(urls: string[] | undefined): void {
  for (const u of urls ?? []) {
    try {
      new Image().src = u;
    } catch {
      /* ignore */
    }
  }
}
