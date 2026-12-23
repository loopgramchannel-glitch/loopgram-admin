import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const SRC = resolve(__dirname, "..");
const VISITOR_ROUTES = [
  "index",
  "shorts",
  "explore",
  "search",
  "post.$id",
  "shorts_.$id",
  "tag.$tag",
  "about",
  "contact",
  "dmca",
  "privacy",
  "terms",
  // Old addresses that move to Home in the browser.
  "posts",
  "you",
  // Any unknown address.
  "$",
].map((name) => resolve(SRC, "routes", `${name}.tsx`));
/** Sign-in code is shared by every page but only starts on account pages (see useAuth). */
const GATED = resolve(SRC, "hooks/useAuth.tsx");

function fileFor(from: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? resolve(SRC, spec.slice(2))
    : spec.startsWith(".")
      ? resolve(dirname(from), spec)
      : null;
  if (!base) return null;
  return (
    [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
      (path) => existsSync(path) && /\.tsx?$/.test(path),
    ) ?? null
  );
}

/** Every module a visitor page pulls in, with the packages each one imports. */
function reachable(): { files: string[]; packages: Map<string, string[]> } {
  const seen = new Set<string>();
  const packages = new Map<string, string[]>();
  const queue = [...VISITOR_ROUTES];
  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || seen.has(file) || file === GATED) continue;
    seen.add(file);
    const code = readFileSync(file, "utf8");
    const specs = [...code.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)].map(
      (match) => match[1] ?? "",
    );
    for (const spec of specs) {
      const next = fileFor(file, spec);
      if (next) queue.push(next);
      else packages.set(file, [...(packages.get(file) ?? []), spec]);
    }
  }
  return { files: [...seen], packages };
}

describe("visitor pages stay off the server", () => {
  const graph = reachable();

  it("finds every visitor page", () => {
    for (const route of VISITOR_ROUTES) expect(existsSync(route), route).toBe(true);
  });

  it("pull in no server function or server-only module", () => {
    const bad = graph.files.filter((file) => /\.(functions|server)\.tsx?$/.test(file));
    expect(bad.map((file) => file.slice(SRC.length + 1))).toEqual([]);
  });

  it("pull in no sign-in, search-service or captcha package", () => {
    const bad = [...graph.packages.entries()].flatMap(([file, specs]) =>
      specs
        .filter((spec) => /^(firebase|algoliasearch|@marsidev)/.test(spec))
        .map((spec) => `${file.slice(SRC.length + 1)} -> ${spec}`),
    );
    expect(bad).toEqual([]);
  });

  it("only fetch from the media address", () => {
    const callers = graph.files
      .filter((file) => /\bfetch\(|sendBeacon|XMLHttpRequest/.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(SRC.length + 1));
    // lib/video-ad.ts asks the ad network (ExoClick) for a video ad; it never calls the site.
    expect(callers.sort()).toEqual(["lib/api.ts", "lib/video-ad.ts"]);
    expect(readFileSync(resolve(SRC, "lib/video-ad.ts"), "utf8")).not.toMatch(/MEDIA_BASE|\/api\/|_serverFn/);
    expect(readFileSync(resolve(SRC, "lib/api.ts"), "utf8")).toContain("fetch(`${MEDIA_BASE}/");
  });

  it("list only public pages and videos in the sitemap", async () => {
    const { sitemapXml } = await import("@/lib/seo");
    const { toPost } = await import("@/lib/api");
    const post = toPost({ id: "tt-123", title: "Clip", createdAt: "2026-12-01T00:00:00Z" });
    const xml = sitemapXml(post ? [post] : []);
    expect(xml.startsWith('<?xml version="1.0"')).toBe(true);
    for (const path of ["/", "/shorts", "/explore", "/about", "/contact", "/dmca", "/privacy", "/terms", "/post/tt-123"])
      expect(xml).toContain(`<loc>https://loopgramchannel.com${path}</loc>`);
    for (const path of ["/studio", "/login", "/settings", "/posts", "/you"])
      expect(xml).not.toContain(`${path}</loc>`);
  });

});
