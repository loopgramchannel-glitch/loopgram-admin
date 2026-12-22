import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CACHE_FIVE_MIN, CACHE_FOREVER, CACHE_LATEST } from "@/lib/static-feed";
import { cacheState, feedTargets, hitRatio, isHit, mediaTargets, onMedia } from "../../loadtest/urls";

const BASE = "https://media.loopgramchannel.com";
const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

// Rebuild spec Step 14: the load test may only request files on the media address.
describe("load test targets", () => {
  it("keeps media-address files and refuses every other address", () => {
    expect(onMedia(BASE, "t/abc.webp")).toBe(`${BASE}/t/abc.webp`);
    expect(onMedia(`${BASE}/`, "/t/abc.webp")).toBe(`${BASE}/t/abc.webp`);
    expect(onMedia(BASE, `${BASE}/media/originals/a.mp4`)).toBe(`${BASE}/media/originals/a.mp4`);
    expect(onMedia(BASE, "https://i.ytimg.com/vi/x/hq.jpg")).toBeNull();
    expect(onMedia(BASE, `${BASE}.evil.example/a.mp4`)).toBeNull();
    expect(onMedia(BASE, "//evil.example/a.mp4")).toBeNull();
    expect(onMedia(BASE, "")).toBeNull();
  });
  it("lists the manifest and the versioned feed files", () => {
    const targets = feedTargets(BASE, 7);
    expect(targets[0]).toEqual({ url: `${BASE}/feed/latest.json`, kind: "manifest" });
    expect(targets.map((t) => t.url)).toContain(`${BASE}/feed/v7/pool/s0.json`);
    expect(targets.every((t) => t.url.startsWith(`${BASE}/`))).toBe(true);
  });
  it("builds 360 and 540 videos from a hash, falls back to the stored file, never repeats", () => {
    const targets = mediaTargets(BASE, [
      { id: "p-1", hash: "abc123", thumb: "t/abc123.webp" },
      { id: "p-1", hash: "abc123", thumb: "t/abc123.webp" },
      { id: "p-2", hash: "", thumb: "https://i.ytimg.com/x.jpg", src: `${BASE}/media/originals/b.mp4` },
      { id: "p-3", src: "https://www.youtube.com/watch?v=x" },
    ]);
    expect(targets.map((t) => t.url)).toEqual([
      `${BASE}/post/p-1.json`,
      `${BASE}/t/abc123.webp`,
      `${BASE}/v/abc123_360.mp4`,
      `${BASE}/v/abc123_540.mp4`,
      `${BASE}/post/p-2.json`,
      `${BASE}/media/originals/b.mp4`,
      `${BASE}/post/p-3.json`,
    ]);
  });
});

describe("cache-hit ratio", () => {
  it("counts only HIT as a cache hit", () => {
    expect(isHit("HIT")).toBe(true);
    expect(isHit("hit ")).toBe(true);
    for (const other of ["MISS", "EXPIRED", "REVALIDATED", "DYNAMIC", "BYPASS", "", undefined])
      expect(isHit(other)).toBe(false);
    expect(cacheState("something-new")).toBe("NONE");
  });
  it("is hits divided by all answers", () => {
    expect(hitRatio({ HIT: 95, MISS: 3, DYNAMIC: 2 })).toBeCloseTo(0.95);
    expect(hitRatio({ HIT: 10 })).toBe(1);
    expect(hitRatio({})).toBe(0);
  });
});

describe("Step 14 files", () => {
  const script = read("loadtest/media-cache.js");
  const cost = read("docs/COST.md");
  const setup = read("docs/CLOUDFLARE_SETUP.md");

  it("the k6 script names no address other than the media address and reports the ratio", () => {
    const hosts = [...script.matchAll(/https?:\/\/[a-z0-9.-]+/gi)].map((m) => m[0]);
    expect(hosts.length).toBeGreaterThan(0);
    expect(hosts.filter((h) => h !== BASE)).toEqual([]);
    expect(script).not.toMatch(/\/api\/|admin-api/);
    expect(script).toContain("cf-cache-status");
    expect(script).toContain("cache_hit");
    expect(script).toContain("handleSummary");
  });
  it("COST.md covers every service, budget alerts and measured numbers", () => {
    for (const word of ["Pages", "R2", "D1", "Workers", "Budget alerts", "Measured"])
      expect(cost).toContain(word);
    expect(cost).toMatch(/cache-hit ratio/i);
  });
  it("CLOUDFLARE_SETUP.md holds the cache rules in use and the verification checklist", () => {
    for (const rule of [CACHE_LATEST, CACHE_FIVE_MIN, CACHE_FOREVER]) expect(setup).toContain(rule);
    expect(setup).toContain("Range: bytes=0-524287");
    expect(setup).toContain("cf-cache-status");
    expect(setup).toMatch(/Tiered Cache/i);
  });
  it("makes no audience-size claim", () => {
    for (const text of [script, cost, setup]) expect(text).not.toMatch(/billion|unlimited users/i);
  });
});
