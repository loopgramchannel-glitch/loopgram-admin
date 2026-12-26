// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { tagPagePaths } from "./scripts/pages-output";

// Watch pages have one address per video. The published feed files list every video, so each
// one is prebuilt as its own static file; a video added after this build is served by the
// static host's fallback page until the next build. A feed that cannot be read prebuilds none.
const MEDIA_BASE = (process.env["VITE_MEDIA_BASE"] || "https://media.loopgramchannel.com").replace(
  /\/+$/,
  "",
);
const MAX_WATCH_PAGES = 2000;

async function feedJson(path: string): Promise<unknown> {
  try {
    const res = await fetch(`${MEDIA_BASE}/${path}`, { signal: AbortSignal.timeout(15_000) });
    return res.ok ? ((await res.json()) as unknown) : null;
  } catch {
    return null;
  }
}

async function watchPagePaths(): Promise<string[]> {
  const latest = (await feedJson("feed/latest.json")) as { v?: unknown } | null;
  if (typeof latest?.v !== "number") return [];
  // The 30 most used topics each get a prebuilt page too.
  topicPages = tagPagePaths(await feedJson(`feed/v${latest.v}/tags.json`));
  const ids = new Set<string>();
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return 0;
    for (const item of list) {
      const id = (item as { id?: unknown } | null)?.id;
      if (typeof id === "string" && /^[a-z0-9-]{3,64}$/.test(id)) ids.add(id);
    }
    return list.length;
  };
  add(await feedJson(`feed/v${latest.v}/new.json`));
  for (let shard = 0; shard < 5; shard++) {
    if (add(await feedJson(`feed/v${latest.v}/pool/s${shard}.json`)) < 100) break;
  }
  return [...ids].slice(0, MAX_WATCH_PAGES).map((id) => `/post/${id}`);
}

let topicPages: string[] = [];
const BUILDING = process.argv.includes("build");
// The static visitor build (bun run build:pages) always builds the same way, wherever it runs.
// Why: on Cloudflare Pages the build tool switches itself to "Pages" mode and writes
// dist/_worker.js, so the prebuilt-page step cannot find dist/server/server.js and the build fails.
const STATIC_BUILD = process.env["VITE_STATIC_SITE"] === "1";
const STATIC_BUILD_TARGET = {
  preset: "cloudflare-module",
  output: { dir: "dist", serverDir: "dist/server", publicDir: "dist/client" },
};
const watchPages = await watchPagePaths();

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
    // Visitor pages with a fixed address are built once into static files: opening them runs
    // no server code, and their content loads in the browser from the media CDN.
    // /posts and /you are old addresses that move to Home in the browser; /sitemap.xml is
    // written once from the published feed files.
    pages: [
      "/",
      "/shorts",
      "/explore",
      "/search",
      "/about",
      "/contact",
      "/dmca",
      "/privacy",
      "/terms",
      "/posts",
      "/you",
      "/sitemap.xml",
      ...topicPages,
      ...watchPages,
    ].map((path) => ({ path })),
    prerender: { enabled: true, autoStaticPathsDiscovery: false },
    // A bare page frame (_shell.html) with no page content: the static site uses it for any
    // address that has no prebuilt file, so the browser can draw the page without a server.
    // Build only: while developing, pages keep rendering in full on the server.
    spa: { enabled: BUILDING, maskPath: "/?shell=1" },
  },
  ...(STATIC_BUILD ? { nitro: STATIC_BUILD_TARGET } : {}),
});
