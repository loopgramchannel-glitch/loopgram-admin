import { describe, expect, it } from "vitest";
import { DEFAULT_LEGAL, LEGAL_KEYS, resolveLegalText } from "@/lib/legal";
import { SiteSettings } from "@/lib/studio.functions";
import { sitemapXml, STATIC_PATHS } from "@/lib/seo";

describe("Studio-controlled legal pages", () => {
  it("falls back to built-in defaults when saved text is empty or whitespace", () => {
    for (const k of LEGAL_KEYS) {
      expect(resolveLegalText("", k)).toBe(DEFAULT_LEGAL[k]);
      expect(resolveLegalText("   \n ", k)).toBe(DEFAULT_LEGAL[k]);
    }
  });

  it("returns owner-customized text when provided in Studio", () => {
    expect(resolveLegalText("Custom privacy notice", "legalPrivacy")).toBe("Custom privacy notice");
  });

  it("parses SiteSettings with default empty legal fields and accepts custom values", () => {
    const defaults = SiteSettings.parse({});
    expect(defaults.legalPrivacy).toBe("");
    expect(defaults.contactEmail).toBe("");

    const custom = SiteSettings.parse({
      contactEmail: "legal@loopgramchannel.com",
      legalDmca: "DMCA text",
    });
    expect(custom.contactEmail).toBe("legal@loopgramchannel.com");
    expect(custom.legalDmca).toBe("DMCA text");
  });

  it("includes all compliance routes in STATIC_PATHS and sitemapXml", () => {
    for (const p of ["/about", "/privacy", "/terms", "/dmca", "/contact"]) {
      expect(STATIC_PATHS).toContain(p);
    }
    const xml = sitemapXml([]);
    expect(xml).toContain("https://loopgramchannel.com/privacy");
    expect(xml).toContain("https://loopgramchannel.com/terms");
    expect(xml).toContain("https://loopgramchannel.com/about");
    expect(xml).toContain("https://loopgramchannel.com/dmca");
    expect(xml).toContain("https://loopgramchannel.com/contact");
  });
});
