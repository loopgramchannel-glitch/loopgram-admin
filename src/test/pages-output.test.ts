// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assemblePages, assertNoServerCode } from "../../scripts/pages-output";

const made: string[] = [];

function build(files: Record<string, string>): { client: string; out: string } {
  const root = mkdtempSync(join(tmpdir(), "pages-"));
  made.push(root);
  const client = join(root, "client");
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(client, name)), { recursive: true });
    writeFileSync(join(client, name), body);
  }
  return { client, out: join(root, "pages") };
}

const SITE = {
  "index.html": "home",
  "_shell.html": "frame",
  "sitemap.xml": "<urlset/>",
  "about/index.html": "about",
  "post/tt-1/index.html": "video",
  "assets/app.js": "js",
  "token.html": "token",
};

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("static visitor site for Cloudflare Pages", () => {
  it("contains no worker script, functions or routing file, even if the build left some", () => {
    const { client, out } = build({
      ...SITE,
      "_worker.js": "export default {}",
      "_routes.json": "{}",
      "functions/api.js": "x",
    });
    assemblePages(client, out);
    for (const name of ["_worker.js", "_routes.json", "functions"]) {
      expect(existsSync(join(out, name)), name).toBe(false);
    }
    expect(() => assertNoServerCode(out)).not.toThrow();
  });

  it("refuses a folder that holds server code", () => {
    const { client } = build({ ...SITE, "_worker.js": "export default {}" });
    expect(() => assertNoServerCode(client)).toThrow(/_worker\.js/);
  });

  it("answers unknown addresses with the bare page frame as a real 404 page", () => {
    const { client, out } = build(SITE);
    assemblePages(client, out);
    expect(readFileSync(join(out, "404.html"), "utf8")).toBe("frame");
    expect(existsSync(join(out, "_shell.html"))).toBe(false);
    expect(readFileSync(join(out, "index.html"), "utf8")).toBe("home");
  });

  it("stores each prebuilt page so its address answers without a redirect", () => {
    const { client, out } = build(SITE);
    const summary = assemblePages(client, out);
    expect(readFileSync(join(out, "about.html"), "utf8")).toBe("about");
    expect(readFileSync(join(out, "post/tt-1.html"), "utf8")).toBe("video");
    expect(existsSync(join(out, "about"))).toBe(false);
    expect(summary.pages).toEqual(["/", "/about", "/post/tt-1"]);
    expect(readFileSync(join(out, "sitemap.xml"), "utf8")).toBe("<urlset/>");
  });

  it("serves an ownership-check file at both its addresses", () => {
    const { client, out } = build(SITE);
    assemblePages(client, out, { exactHtml: ["token"] });
    expect(readFileSync(join(out, "token"), "utf8")).toBe("token");
    expect(readFileSync(join(out, "token.html.html"), "utf8")).toBe("token");
    expect(existsSync(join(out, "token.html"))).toBe(false);
    expect(readFileSync(join(out, "_headers"), "utf8")).toContain("/token\n  Content-Type: text/html");
  });

  it("writes no forwarding or rewrite rules", () => {
    const { client, out } = build(SITE);
    assemblePages(client, out);
    expect(existsSync(join(out, "_redirects"))).toBe(false);
  });

  it("stops when the build did not produce the page frame", () => {
    const { client, out } = build({ "index.html": "home", "sitemap.xml": "x" });
    expect(() => assemblePages(client, out)).toThrow(/_shell\.html/);
  });

  it("emits strict Step 13 CSP, security headers, and font cache rules", () => {
    const { client, out } = build(SITE);
    assemblePages(client, out);
    const headers = readFileSync(join(out, "_headers"), "utf8");
    expect(headers).toContain("Content-Security-Policy: default-src 'self'");
    expect(headers).toContain(
      "Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()",
    );
    expect(headers).toContain("X-Frame-Options: DENY");
    expect(headers).toContain("/fonts/*\n  Cache-Control: public, max-age=31536000, immutable");
    expect(headers).toContain("/assets/*\n  Cache-Control: public, max-age=31536000, immutable");
    expect(headers).toContain("/sitemap.xml\n  Content-Type: application/xml; charset=utf-8");
    expect(headers).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });
});
