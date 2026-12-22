import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchFeed, fetchPost, resetStaticCache, toPost } from "@/lib/api";
import { cutFeedPage } from "@/lib/posts-query";
import { feedPosts } from "@/lib/safe-data";

const BASE = "https://media.loopgramchannel.com";
const HASH = "0123456789abcdef";
const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: "short",
  title: id,
  tags: [],
  duration: 10,
  hash: "",
  thumb: `${BASE}/media/images/${id}.jpg`,
  createdAt: "2026-12-12T08:00:00.000Z",
  featured: false,
  src: `${BASE}/media/originals/${id}.mp4`,
  ...extra,
});
const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
const gone = () => new Response("not found", { status: 404 });

/** Serves the given files; anything else is a 404. Returns the list of requested addresses. */
function serve(files: Record<string, unknown>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const path = url.replace(`${BASE}/`, "").replace(/\?.*$/, "");
      return path in files ? json(files[path]) : gone();
    }),
  );
  return calls;
}

beforeEach(() => {
  resetStaticCache();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("visitors read static feed files only", () => {
  it("requests nothing except files on the media address", async () => {
    const calls = serve({
      "feed/latest.json": { v: 2, updatedAt: "", archivePages: 0 },
      "feed/v2/pool/s0.json": [item("post-a")],
      "feed/v2/new.json": [item("post-a")],
      "post/post-a.json": item("post-a"),
    });
    await fetchFeed();
    await fetchPost("post-a");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((u) => u.startsWith(`${BASE}/`))).toBe(true);
  });

  it("shows each post once when the pool and the newest list overlap", async () => {
    serve({
      "feed/latest.json": { v: 2, updatedAt: "", archivePages: 0 },
      "feed/v2/pool/s0.json": [item("post-a"), item("post-b")],
      "feed/v2/new.json": [item("post-b"), item("post-c")],
    });
    expect((await fetchFeed()).map((p) => p.id)).toEqual(["post-a", "post-b", "post-c"]);
    expect(
      feedPosts({ pages: [{ posts: [{ id: "post-a" }] }, { posts: [{ id: "post-a" }] }] }),
    ).toHaveLength(1);
  });

  it("refetches latest.json past every cache and retries once when a versioned file is gone", async () => {
    let latest = 2;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("feed/latest.json")) {
          const body = { v: latest, updatedAt: "", archivePages: 0 };
          latest = 3; // the owner published again after our first look
          return json(body);
        }
        if (url.endsWith("feed/v3/pool/s0.json")) return json([item("post-new")]);
        if (url.endsWith("feed/v3/new.json")) return json([]);
        return gone();
      }),
    );
    expect((await fetchFeed()).map((p) => p.id)).toEqual(["post-new"]);
    expect(calls.some((u) => /feed\/latest\.json\?t=\d+$/.test(u))).toBe(true);
  });

  it("falls back to the last good feed instead of throwing when the files are unreachable", async () => {
    serve({
      "feed/latest.json": { v: 2, updatedAt: "", archivePages: 0 },
      "feed/v2/pool/s0.json": [item("post-a")],
      "feed/v2/new.json": [item("post-a")],
    });
    await fetchFeed();
    resetStaticCache(); // a new visit: only this device's saved copy is left
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    expect((await fetchFeed()).map((p) => p.id)).toEqual(["post-a"]);
    await expect(fetchPost("post-a")).resolves.toMatchObject({ id: "post-a" });
  });

  it("reports a removed post as gone", async () => {
    serve({});
    await expect(fetchPost("post-removed")).resolves.toBeNull();
  });

  it("maps a feed item to a playable post and drops unusable ones", () => {
    const p = toPost(
      item("post-a", { hash: HASH, src: "", thumb: `t/${HASH}.webp`, kind: "video" }),
    );
    expect(p).toMatchObject({
      videoUrl: `${BASE}/v/${HASH}_720.mp4`,
      imageUrl: `${BASE}/t/${HASH}.webp`,
      published: true,
    });
    expect(p?.ratio).toBeGreaterThan(1);
    expect(toPost(item("post-b", { src: "http://insecure.example/x.mp4" }))?.videoUrl).toBe("");
    // Anything that is not a real content hash never becomes a media address.
    expect(toPost(item("post-c", { hash: "abc", src: "" }))?.videoUrl).toBe("");
    expect(toPost({ id: "../bad" })).toBeNull();
  });

  it("cuts 20-post pages that never repeat a post, then continues into the archive", () => {
    const list = Array.from({ length: 30 }, (_, i) => toPost(item(`post-${i}`))!);
    const first = cutFeedPage(list, undefined, 2);
    const second = cutFeedPage(list, first.next ?? undefined, 2);
    expect(first.posts).toHaveLength(20);
    expect(new Set([...first.posts, ...second.posts].map((p) => p.id)).size).toBe(30);
    expect(second.next).toBe("a:1");
    expect(cutFeedPage(list, first.next ?? undefined, 0).next).toBeNull();
  });
});
