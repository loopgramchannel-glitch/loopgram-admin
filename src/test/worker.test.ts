// @vitest-environment node
// The standalone owner Worker (worker/), run against a real in-memory SQL database with the
// project's own schema and a stand-in media bucket.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { handle } from "../../worker/index";
import type { D1Like, Env, R2Like } from "../../worker/env";
import { CACHE_FOREVER, CACHE_LATEST } from "@/lib/static-feed";
import { renditionFiles } from "@/lib/upload-keys";

const ROOT = resolve(__dirname, "../..");
const HASH = "a".repeat(32);
const PROJECT = "demo-project";
const OWNER = "owner-uid-1";

function database(): D1Like {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(ROOT, "db/schema.sql"), "utf8"));
  return {
    prepare(sql) {
      let values: unknown[] = [];
      const statement = {
        bind(...v: unknown[]) {
          values = v;
          return statement;
        },
        async all() {
          const rows = db.prepare(sql).all(...(values as never[]));
          return { results: rows as Record<string, unknown>[] };
        },
        async run() {
          const r = db.prepare(sql).run(...(values as never[]));
          return { results: [], meta: { changes: Number(r.changes) } };
        },
      };
      return statement;
    },
  };
}

type Stored = { body: string; httpMetadata: { contentType: string; cacheControl: string } };
function bucket(): R2Like & { files: Map<string, Stored> } {
  const files = new Map<string, Stored>();
  return {
    files,
    async get(key) {
      const f = files.get(key);
      return f ? { text: async () => f.body } : null;
    },
    async head(key) {
      const f = files.get(key);
      return f ? { size: f.body.length, httpMetadata: f.httpMetadata } : null;
    },
    async put(key, body, options) {
      files.set(key, { body, httpMetadata: options.httpMetadata });
    },
    async delete(key) {
      for (const k of Array.isArray(key) ? key : [key]) files.delete(k);
    },
    async list({ prefix }) {
      return {
        objects: [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
        truncated: false,
      };
    },
  };
}

let keys: JSONWebKeySet;
let sign: (uid: string, audience?: string) => Promise<string>;
beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  keys = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] };
  sign = (uid, audience = PROJECT) =>
    new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setSubject(uid)
      .setIssuer(`https://securetoken.google.com/${audience}`)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(pair.privateKey);
});

let env: Env;
let media: ReturnType<typeof bucket>;
let allowed = true;
let clock = Date.UTC(2026, 11, 21);
beforeEach(() => {
  media = bucket();
  allowed = true;
  clock = Date.UTC(2026, 11, 21);
  env = {
    DB: database(),
    MEDIA: media,
    RATE_LIMIT: { limit: async () => ({ success: allowed }) },
    OWNER_UID: OWNER,
    FIREBASE_PROJECT_ID: PROJECT,
    R2_ACCOUNT_ID: "acct",
    R2_ACCESS_KEY_ID: "key-id",
    R2_SECRET_ACCESS_KEY: "key-secret",
    R2_BUCKET: "media-bucket",
    MEDIA_BASE: "https://media.example.com",
    ADMIN_ORIGIN: "https://loopgramchannel.com",
  };
});

const deps = { loadKeys: async () => keys, now: () => (clock += 1000) };
async function call(
  path: string,
  opts: { method?: string; body?: unknown; uid?: string | null; token?: string } = {},
) {
  const token = opts.token ?? (opts.uid === null ? null : await sign(opts.uid ?? OWNER));
  const res = await handle(
    new Request(`https://admin-api.example.com${path}`, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        "content-type": "application/json",
      },
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    }),
    env,
    deps,
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, res };
}

function uploadAll(hash = HASH) {
  for (const f of renditionFiles(hash))
    media.files.set(f.key, {
      body: "bytes",
      httpMetadata: { contentType: f.contentType, cacheControl: CACHE_FOREVER },
    });
}
const newPost = (over: Record<string, unknown> = {}) => ({
  post: { title: "First clip #music", hash: HASH, ratio: 0.5625, duration: 18, tags: ["music"], ...over },
  rights: true,
});
const latest = () => JSON.parse(media.files.get("feed/latest.json")?.body ?? "null") as { v: number };

describe("owner Worker: who may call it", () => {
  it("answers 404 JSON for every address outside /api/admin/", async () => {
    for (const path of ["/", "/api/posts", "/admin/posts", "/api/adminx"]) {
      const r = await call(path);
      expect(r.status, path).toBe(404);
      expect(r.body).toEqual({ ok: false, error: "Not found." });
    }
  });
  it("refuses a missing, forged or wrong-project token with 401", async () => {
    expect((await call("/api/admin/posts", { uid: null })).status).toBe(401);
    expect((await call("/api/admin/posts", { token: "x".repeat(40) })).status).toBe(401);
    expect((await call("/api/admin/posts", { token: await sign(OWNER, "other-project") })).status).toBe(401);
  });
  it("refuses a signed-in account that is not the owner with 403", async () => {
    const r = await call("/api/admin/posts", { uid: "someone-else" });
    expect(r.status).toBe(403);
    expect(r.body["ok"]).toBe(false);
  });
  it("names what is missing (never a value) with a 500 when it is not set up", async () => {
    const broken = { ...env, OWNER_UID: "" } as Env;
    delete (broken as Partial<Env>).DB;
    const res = await handle(new Request("https://x.example.com/api/admin/posts"), broken, deps);
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      "Worker is not set up. Missing: DB, OWNER_UID",
    );
  });
  it("answers 429 when the rate limiter says no", async () => {
    allowed = false;
    expect((await call("/api/admin/posts")).status).toBe(429);
  });
  it("rejects a body that is not a JSON object with 400", async () => {
    expect((await call("/api/admin/publish", { body: [1, 2] })).status).toBe(400);
    expect((await call("/api/admin/posts/hide", { body: { id: "NOT VALID", hidden: true } })).status).toBe(400);
  });
});

describe("owner Worker: upload links", () => {
  it("gives four links signed for the exact type and cache headers", async () => {
    const r = await call("/api/admin/upload-url", { body: { hash: HASH } });
    expect(r.status).toBe(200);
    const files = r.body["files"] as { key: string; url: string; headers: Record<string, string> }[];
    expect(files.map((f) => f.key)).toEqual([
      `v/${HASH}_360.mp4`,
      `v/${HASH}_540.mp4`,
      `v/${HASH}_720.mp4`,
      `t/${HASH}.webp`,
    ]);
    for (const f of files) {
      const url = new URL(f.url);
      expect(url.host).toBe("acct.r2.cloudflarestorage.com");
      expect(url.pathname).toBe(`/media-bucket/${f.key}`);
      expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("cache-control;content-type;host");
      expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
      expect(f.headers["Cache-Control"]).toBe("public, max-age=31536000, immutable");
      expect(f.url).not.toContain("key-secret");
    }
  });
  it("refuses anything that is not a content hash", async () => {
    expect((await call("/api/admin/upload-url", { body: { hash: "../etc" } })).status).toBe(400);
  });
});

describe("owner Worker: posts and publishing", () => {
  it("refuses a new upload without the rights confirmation or without its files", async () => {
    uploadAll();
    expect((await call("/api/admin/posts", { body: { ...newPost(), rights: false } })).status).toBe(400);
    media.files.delete(`v/${HASH}_540.mp4`);
    const r = await call("/api/admin/posts", { body: newPost() });
    expect(r.status).toBe(400);
    expect(r.body["error"]).toBe(`Upload is missing: v/${HASH}_540.mp4`);
    expect(media.files.has("feed/latest.json")).toBe(false);
  });
  it("refuses an upload stored with the wrong cache rule", async () => {
    uploadAll();
    media.files.get(`t/${HASH}.webp`)!.httpMetadata.cacheControl = "no-cache";
    expect((await call("/api/admin/posts", { body: newPost() })).status).toBe(400);
  });
  it("saves a post and publishes the visitor files, latest.json with its 30-second rule", async () => {
    uploadAll();
    const r = await call("/api/admin/posts", { body: newPost() });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, duplicate: false, posts: 1 });
    const id = String(r.body["id"]);
    const v = latest().v;
    expect(media.files.get("feed/latest.json")?.httpMetadata).toEqual({
      contentType: "application/json",
      cacheControl: CACHE_LATEST,
    });
    expect(media.files.get(`feed/v${v}/new.json`)?.httpMetadata.cacheControl).toBe(CACHE_FOREVER);
    const post = JSON.parse(media.files.get(`post/${id}.json`)?.body ?? "{}") as Record<string, unknown>;
    expect(post).toMatchObject({ id, kind: "short", hash: HASH, thumb: `t/${HASH}.webp`, featured: false });
    expect(JSON.parse(media.files.get(`feed/v${v}/tags.json`)?.body ?? "[]")).toContainEqual({
      tag: "music",
      count: 1,
    });
    expect(media.files.has(`feed/v${v}/tag/music.json`)).toBe(true);
  });
  it("does nothing new when the same upload is published twice", async () => {
    uploadAll();
    const first = await call("/api/admin/posts", { body: newPost({ id: "clip-one" }) });
    const v = latest().v;
    const again = await call("/api/admin/posts", { body: newPost({ id: "clip-two" }) });
    expect(again.body).toEqual({ ok: true, id: first.body["id"], duplicate: true });
    expect(latest().v).toBe(v);
    const list = (await call("/api/admin/posts")).body["posts"] as unknown[];
    expect(list).toHaveLength(1);
  });
  it("hides a post from every visitor file, and shows it again", async () => {
    uploadAll();
    await call("/api/admin/posts", { body: newPost({ id: "clip-one" }) });
    const hidden = await call("/api/admin/posts/hide", { body: { id: "clip-one", hidden: true } });
    expect(hidden.body).toMatchObject({ ok: true, hidden: true });
    let v = latest().v;
    expect(media.files.has("post/clip-one.json")).toBe(false);
    expect(JSON.parse(media.files.get(`feed/v${v}/new.json`)!.body)).toEqual([]);
    expect(JSON.parse(media.files.get(`feed/v${v}/hidden.json`)!.body)).toEqual({ ids: ["clip-one"] });
    // The media stays, so the post can come back.
    expect(media.files.has(`v/${HASH}_720.mp4`)).toBe(true);
    const list = (await call("/api/admin/posts")).body["posts"] as { published: boolean }[];
    expect(list[0]?.published).toBe(false);

    await call("/api/admin/posts/hide", { body: { id: "clip-one", hidden: false } });
    v = latest().v;
    expect(media.files.has("post/clip-one.json")).toBe(true);
    expect(JSON.parse(media.files.get(`feed/v${v}/hidden.json`)!.body)).toEqual({ ids: [] });
  });
  it("features a post", async () => {
    uploadAll();
    await call("/api/admin/posts", { body: newPost({ id: "clip-one" }) });
    const r = await call("/api/admin/posts/feature", { body: { id: "clip-one", featured: true } });
    expect(r.body).toMatchObject({ ok: true, featured: true });
    const featured = JSON.parse(media.files.get(`feed/v${latest().v}/featured.json`)!.body) as { id: string }[];
    expect(featured.map((p) => p.id)).toEqual(["clip-one"]);
  });
  it("deletes a post together with its four media files", async () => {
    uploadAll();
    await call("/api/admin/posts", { body: newPost({ id: "clip-one" }) });
    const r = await call("/api/admin/posts/delete", { body: { id: "clip-one" } });
    expect(r.body).toMatchObject({ ok: true, id: "clip-one" });
    expect(r.body["files"]).toEqual(renditionFiles(HASH).map((f) => f.key));
    for (const f of renditionFiles(HASH)) expect(media.files.has(f.key), f.key).toBe(false);
    expect(media.files.has("post/clip-one.json")).toBe(false);
    expect((await call("/api/admin/posts")).body["posts"]).toEqual([]);
  });
  it("reports needsRebuild instead of throwing when storage fails after the save", async () => {
    uploadAll();
    const put = media.put.bind(media);
    media.put = async (key, body, options) => {
      if (key.startsWith("feed/v")) throw new Error("storage down");
      return put(key, body, options);
    };
    const r = await call("/api/admin/posts", { body: newPost({ id: "clip-one" }) });
    expect(r.status).toBe(500);
    expect(r.body).toMatchObject({ ok: false, needsRebuild: true });
    media.put = put;
    expect((await call("/api/admin/session")).body["needsRebuild"]).toBe(true);
    const rebuilt = await call("/api/admin/publish", { body: { full: true } });
    expect(rebuilt.body).toMatchObject({ ok: true, posts: 1 });
    expect((await call("/api/admin/session")).body["needsRebuild"]).toBe(false);
  });
});

describe("owner Worker: what it is allowed to use", () => {
  const toml = readFileSync(join(ROOT, "worker/wrangler.toml"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
  it("has exactly three bindings: DB, MEDIA, RATE_LIMIT", () => {
    const names = [...toml.matchAll(/^\s*(?:binding|name)\s*=\s*"([A-Z_]+)"/gm)].map((m) => m[1]);
    expect(names.sort()).toEqual(["DB", "MEDIA", "RATE_LIMIT"]);
    expect(toml).toMatch(/\[\[d1_databases\]\]/);
    expect(toml).toMatch(/\[\[r2_buckets\]\]/);
    expect(toml).toMatch(/\[\[ratelimits\]\]/);
  });
  it("has no KV, Redis, queue, Durable Object or cron setting, and no secret value", () => {
    expect(toml).not.toMatch(/kv_namespaces|queues|durable_objects|triggers|crons|analytics_engine|upstash|redis/i);
    expect(toml).not.toMatch(/(SECRET|TOKEN|KEY)\s*=\s*"/);
  });
  it("is never routed on the main site or the media address", () => {
    expect(toml).not.toMatch(/pattern\s*=\s*"(www\.)?loopgramchannel\.com/);
    expect(toml).not.toMatch(/pattern\s*=\s*"media\./);
  });
  it("uses no KV, Redis or queue in its code", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? walk(path) : /\.ts$/.test(name) ? [path] : [];
      });
    const bad = walk(join(ROOT, "worker")).filter((file) =>
      /KVNamespace|upstash|redis|\.send\(|DurableObject|scheduled\(/i.test(readFileSync(file, "utf8")),
    );
    expect(bad).toEqual([]);
  });
});
