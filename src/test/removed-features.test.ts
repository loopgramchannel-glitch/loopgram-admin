import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Rebuild spec Part 1B: these features were deleted and must not come back.
const BANNED_IMPORTS =
  /from\s+["'][^"']*(algolia|turnstile|hls-attach|hls\.js|vast|watch-history|presence|queue\.server|heartbeat\.server|\/ads|AdSlot|ExoVideoAd|ContinueWatching|UpNextOverlay)["']|import\(\s*["'][^"']*(algolia|turnstile|hls\.js|vast|queue\.server|presence)["']/;
const BANNED_PACKAGES = ["@dailymotion/vast-client", "hls.js", "algoliasearch", "@marsidev/react-turnstile"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !path.endsWith("removed-features.test.ts") ? [path] : [];
  });
}

describe("features removed in the rebuild stay removed", () => {
  it("no source file imports a removed module", () => {
    const hits = files("src").filter((f) => BANNED_IMPORTS.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
  it("no removed package is installed", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const installed = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(installed.filter((n) => BANNED_PACKAGES.includes(n))).toEqual([]);
  });
  it("the app has no /api routes for visitors or cron callers", () => {
    expect(files("src/routes").filter((f) => f.includes("/api/"))).toEqual([]);
  });
});
