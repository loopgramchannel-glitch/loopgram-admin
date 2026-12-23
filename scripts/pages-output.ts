// Packages the prebuilt visitor site (dist/client) into a folder Cloudflare Pages can serve as
// plain files: no worker script, no functions, no server. Why: visitor traffic must never run
// server code, so the static site must be deployable without any.
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";

/** Anything that would make Cloudflare Pages run code for a request. */
export const SERVER_CODE_ENTRIES = ["_worker.js", "_worker.js.map", "_routes.json", "functions"];

export type PagesOptions = {
  /** File names (without .html) that must also answer at their exact ".html" address. */
  exactHtml?: string[];
};

export type PagesSummary = { files: number; pages: string[] };

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** What a visitor page may load, and from where (Step 13). Anything not listed is blocked. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // Inline: the page-start scripts and style variables written into each prebuilt page.
  // ExoClick (magsrv.com) is the one ad network; its ads bring their own pictures and videos.
  "script-src 'self' 'unsafe-inline' https://*.magsrv.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https: https://media.loopgramchannel.com https://i.ytimg.com https://vumbnail.com https://*.ytimg.com",
  "media-src 'self' blob: https: https://media.loopgramchannel.com",
  "connect-src 'self' https://*.magsrv.com https://media.loopgramchannel.com",
  "frame-src 'self' https://*.magsrv.com https://www.youtube.com https://youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://www.dailymotion.com https://geo.dailymotion.com https://player.twitch.tv https://clips.twitch.tv https://streamable.com https://www.facebook.com https://platform.twitter.com https://x.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), interest-cohort=()";

const FOREVER = "public, max-age=31536000, immutable";

export function headersFile(exactHtml: string[] = []): string {
  return [
    "/*",
    "  X-Content-Type-Options: nosniff",
    "  X-Frame-Options: DENY",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    `  Permissions-Policy: ${PERMISSIONS_POLICY}`,
    `  Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
    "",
    "/assets/*",
    `  Cache-Control: ${FOREVER}`,
    "",
    "/fonts/*",
    `  Cache-Control: ${FOREVER}`,
    "",
    "/sw.js",
    "  Cache-Control: public, max-age=0, must-revalidate",
    "",
    "/sitemap.xml",
    "  Content-Type: application/xml; charset=utf-8",
    "  Cache-Control: public, max-age=600",
    "",
    ...exactHtml.flatMap((name) => [`/${name}`, "  Content-Type: text/html; charset=utf-8", ""]),
  ].join("\n");
}

export const MAX_TAG_PAGES = 30;
/**
 * Addresses of the topic pages to prebuild, from the published topic list (feed/v<N>/tags.json).
 * Each becomes dist/pages/tag/<slug>.html. Anything that is not a plain topic slug is skipped, and
 * an unreadable list prebuilds none (those pages are then drawn in the browser from the page frame).
 */
export function tagPagePaths(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const slugs = new Set<string>();
  for (const item of tags) {
    const tag = (item as { tag?: unknown } | null)?.tag;
    if (typeof tag === "string" && /^[a-z0-9-]{1,30}$/.test(tag)) slugs.add(tag);
    if (slugs.size >= MAX_TAG_PAGES) break;
  }
  return [...slugs].map((slug) => `/tag/${slug}`);
}

/** Fails when the folder holds anything Cloudflare Pages would run as code. */
export function assertNoServerCode(outDir: string): void {
  const found = SERVER_CODE_ENTRIES.filter((name) => existsSync(join(outDir, name)));
  if (found.length > 0) {
    throw new Error(`Static site must not contain server code: ${found.join(", ")}`);
  }
}

export function assemblePages(
  clientDir: string,
  outDir: string,
  options: PagesOptions = {},
): PagesSummary {
  for (const required of ["index.html", "_shell.html", "sitemap.xml"]) {
    if (!existsSync(join(clientDir, required))) {
      throw new Error(`Build output is missing ${required} in ${clientDir}`);
    }
  }

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(clientDir, outDir, {
    recursive: true,
    filter: (source) => {
      const top = relative(clientDir, source).split(sep)[0] ?? "";
      return !SERVER_CODE_ENTRIES.includes(top);
    },
  });

  // Any address without a prebuilt file gets the bare page frame with a real 404 status; the
  // browser then draws the right page (a newer video) or "Page not found".
  renameSync(join(outDir, "_shell.html"), join(outDir, "404.html"));

  // Pages serves about.html at /about directly; about/index.html would first bounce /about to
  // /about/. Flatten so the addresses used in links and the sitemap answer without a redirect.
  const pages: string[] = ["/"];
  for (const file of walk(outDir)) {
    const rel = relative(outDir, file).split(sep).join("/");
    if (!rel.endsWith("/index.html")) continue;
    const route = rel.slice(0, -"/index.html".length);
    renameSync(file, join(outDir, `${route}.html`));
    const folder = join(outDir, route);
    if (readdirSync(folder).length === 0) rmdirSync(folder);
    pages.push(`/${route}`);
  }

  // Pages answers /name.html with a redirect to /name. A check that must get the file at both
  // addresses without a redirect needs it stored twice: as "name" and as "name.html.html".
  const exact = (options.exactHtml ?? []).filter((name) => existsSync(join(outDir, `${name}.html`)));
  for (const name of exact) {
    copyFileSync(join(outDir, `${name}.html`), join(outDir, `${name}.html.html`));
    renameSync(join(outDir, `${name}.html`), join(outDir, name));
  }

  writeFileSync(join(outDir, "_headers"), headersFile(exact));

  assertNoServerCode(outDir);
  return { files: walk(outDir).length, pages: pages.sort() };
}
