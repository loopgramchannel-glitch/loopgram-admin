import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ADS_OFF,
  AdSettings,
  adsFor,
  feedAdAt,
  feedAdAtEnd,
  nextShortsSlot,
  parseAdFile,
  publicAdFile,
  sha256Hex,
  isOwnerBrowser,
  markOwner,
  type AdFile,
} from "@/lib/ad-config";
import { mergeAds, parseVast } from "@/lib/video-ad";
import { CONTENT_SECURITY_POLICY } from "../../scripts/pages-output";
import { ADS_FILE } from "@/lib/ad-config";

const ALL_ON: AdFile = { ...ADS_OFF, on: true, home: true, shorts: true, explore: true, ownerHash: "" };

describe("the owner's ad rules", () => {
  it("starts with every switch off and the owner's five zones filled in", () => {
    expect(ADS_OFF).toMatchObject({ on: false, home: false, shorts: false, explore: false });
    expect(ADS_OFF).toMatchObject({
      shortsVideo: "6147432",
      homeVideo: "6147436",
      exploreVideo: "6147440",
      homeNative: "6147444",
      exploreNative: "6147448",
      shortsEvery: 8,
      feedEvery: 12,
    });
  });

  it("visitors and signed-in users see ads; the owner never does", () => {
    expect(adsFor("home", ALL_ON, false)).toEqual({ video: "6147436", native: "6147444", every: 12 });
    expect(adsFor("shorts", ALL_ON, false)).toEqual({ video: "6147432", native: "", every: 8 });
    expect(adsFor("explore", ALL_ON, false)).toEqual({ video: "6147440", native: "6147448", every: 12 });
    for (const place of ["home", "shorts", "explore"] as const) expect(adsFor(place, ALL_ON, true)).toBeNull();
  });

  it("main switch off means no ads anywhere, whatever the place switches say", () => {
    for (const place of ["home", "shorts", "explore"] as const)
      expect(adsFor(place, { ...ALL_ON, on: false }, false)).toBeNull();
  });

  it("each place has its own switch", () => {
    const file = { ...ALL_ON, shorts: false };
    expect(adsFor("shorts", file, false)).toBeNull();
    expect(adsFor("home", file, false)).not.toBeNull();
    expect(adsFor("explore", file, false)).not.toBeNull();
  });

  it("visitors saving mobile data (Data Saver) get no ads", () => {
    for (const place of ["home", "shorts", "explore"] as const)
      expect(adsFor(place, ALL_ON, false, true)).toBeNull();
  });

  it("a missing or broken ad file means no ads", () => {
    expect(adsFor("home", null, false)).toBeNull();
    for (const bad of [null, "x", 5, [], { on: "yes" }])
      expect(adsFor("home", parseAdFile(bad), false)).toBeNull();
  });

  it("Home: sponsored video in the third place, a sponsored card every 12 videos", () => {
    const at = Array.from({ length: 37 }, (_, i) => feedAdAt(i, 12));
    expect(at[2]).toBe("video");
    expect(at.flatMap((k, i) => (k === "native" ? [i] : []))).toEqual([12, 24, 36]);
    expect(at.filter(Boolean)).toHaveLength(4);
    // Fewer than three videos: the sponsored video follows the last one, once.
    expect([0, 1, 2, 3].map(feedAdAtEnd)).toEqual([false, true, true, false]);
  });

  it("Shorts: one ad after every 8 Shorts", () => {
    expect([1, 7, 8].map((n) => nextShortsSlot(n, 8))).toEqual([8, 8, 8]);
    expect([9, 16, 17].map((n) => nextShortsSlot(n, 8))).toEqual([16, 16, 24]);
  });

  it("only the holder of the owner key, or the confirmed owner account, counts as the owner", async () => {
    localStorage.clear();
    const hash = await sha256Hex("0123456789abcdef0123456789abcdef");
    expect(await isOwnerBrowser(hash)).toBe(false);
    localStorage.setItem("lg:owner-key", "ffffffffffffffffffffffffffffffff");
    expect(await isOwnerBrowser(hash)).toBe(false);
    localStorage.setItem("lg:owner-key", "0123456789abcdef0123456789abcdef");
    expect(await isOwnerBrowser(hash)).toBe(true);
    localStorage.clear();
    markOwner(true);
    expect(await isOwnerBrowser("")).toBe(true);
    markOwner(false);
    expect(await isOwnerBrowser("")).toBe(false);
  });

  it("the visitor file carries the key's fingerprint, never the key", () => {
    const file = publicAdFile(AdSettings.parse({ on: true }), "abc");
    expect(Object.keys(file).sort()).toEqual([...Object.keys(ADS_OFF), "ownerHash"].sort());
  });
});

describe("video ads", () => {
  const vast = (inner: string) => `<?xml version="1.0"?><VAST version="3.0">${inner}</VAST>`;
  const inline = vast(`<Ad id="1"><InLine><Impression><![CDATA[https://s.magsrv.com/imp]]></Impression><Creatives><Creative><Linear skipoffset="00:00:05"><TrackingEvents><Tracking event="start"><![CDATA[https://s.magsrv.com/start]]></Tracking><Tracking event="complete"><![CDATA[javascript:alert(1)]]></Tracking></TrackingEvents><VideoClicks><ClickThrough><![CDATA[https://adv.example/go]]></ClickThrough><ClickTracking><![CDATA[https://s.magsrv.com/click]]></ClickTracking></VideoClicks><MediaFiles><MediaFile type="video/webm" width="640"><![CDATA[https://cdn.example/a.webm]]></MediaFile><MediaFile type="video/mp4" width="1920"><![CDATA[https://cdn.example/big.mp4]]></MediaFile><MediaFile type="video/mp4" width="720"><![CDATA[https://cdn.example/a.mp4]]></MediaFile></MediaFiles></Linear></Creative></Creatives></InLine></Ad>`);

  it("reads the video, the click address and the tracking, and drops unsafe addresses", () => {
    const { ad } = parseVast(inline);
    expect(ad).toMatchObject({
      src: "https://cdn.example/a.mp4",
      click: "https://adv.example/go",
      impressions: ["https://s.magsrv.com/imp"],
      clicks: ["https://s.magsrv.com/click"],
      skipAfter: 5,
    });
    expect(ad?.events).toEqual({ start: ["https://s.magsrv.com/start"] });
  });

  it("no ad from the network means nothing to show", () => {
    expect(parseVast(vast("")).ad).toBeNull();
    expect(parseVast("not xml <").ad).toBeNull();
  });

  it("keeps a wrapper's tracking when it points at another ad", () => {
    const outer = parseVast(
      vast(`<Ad><Wrapper><VASTAdTagURI><![CDATA[https://s.magsrv.com/next]]></VASTAdTagURI><Impression><![CDATA[https://w.example/imp]]></Impression></Wrapper></Ad>`),
    );
    expect(outer.wrapper).toBe("https://s.magsrv.com/next");
    const merged = mergeAds(outer.ad!, parseVast(inline).ad!);
    expect(merged.impressions).toEqual(["https://w.example/imp", "https://s.magsrv.com/imp"]);
    expect(merged.src).toBe("https://cdn.example/a.mp4");
  });
});

describe("where ad code may live", () => {
  const AD_CODE = /Sponsored["']|hooks\/useAds|lib\/video-ad|magsrv/;
  it("Studio, Admin, Sign-in and the watch page load no ad code", () => {
    for (const file of [
      "src/routes/studio.tsx",
      "src/routes/admin.tsx",
      "src/routes/login.tsx",
      "src/routes/settings.tsx",
      "src/routes/post.$id.tsx",
      "src/routes/search.tsx",
      "src/routes/tag.$tag.tsx",
      "src/components/AdminPanel.tsx",
      "src/components/Shell.tsx",
      "src/routes/__root.tsx",
    ])
      expect(AD_CODE.test(readFileSync(file, "utf8")), file).toBe(false);
  });
  it("only Home, Shorts and Explore ask for ads", () => {
    const users = ["src/components/VideoFeed.tsx", "src/components/ShortsFeed.tsx", "src/routes/explore.tsx"];
    for (const file of users) expect(readFileSync(file, "utf8")).toMatch(/useAds\("(home|shorts|explore)"\)/);
  });
  it("the ad file is the one the visitor pages read", () => {
    expect(ADS_FILE).toBe("site/ads.json");
    expect(readFileSync("src/lib/api.ts", "utf8")).toContain(`getJson("${ADS_FILE}")`);
  });
  it("the visitor site lets the ad network load, and nothing wider for scripts", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self' 'unsafe-inline' https://*.magsrv.com;");
    expect(CONTENT_SECURITY_POLICY).toMatch(/connect-src 'self' https:\/\/\*\.magsrv\.com /);
  });
});
