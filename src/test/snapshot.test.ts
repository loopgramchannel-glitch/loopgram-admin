// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Post, type PostT } from "@/lib/posts";
import { matchEntries, shardKey, tagSlug, tokenize } from "@/lib/search-tokens";
import {
  buildPool,
  buildSnapshot,
  CACHE_FIVE_MIN,
  CACHE_FOREVER,
  expiredVersions,
  mulberry32,
  utcDay,
  VERSION_KEEP_MS,
} from "@/lib/static-feed";

const DAY = 86_400_000;
const NOW = new Date(Date.UTC(2026, 11, 20));
const post = (n: number, extra: Partial<PostT> = {}): PostT =>
  Post.parse({
    id: `post-${String(n).padStart(4, "0")}`,
    title: `Video ${n} basketball`,
    videoUrl: `https://media.example/${n}.mp4`,
    category: n % 2 ? "Sports" : "Music",
    createdAt: 1_700_000_000_000 + n * 1000,
    ...extra,
  });
const many = (n: number) => Array.from({ length: n }, (_, i) => post(i));
const json = (snap: ReturnType<typeof buildSnapshot>, key: string) =>
  JSON.parse(snap.versioned.find((f) => f.key === key)?.body ?? "null");

describe("search word rules", () => {
  it("lowercases, strips accents, drops short and filler words, and files by 3 letters", () => {
    expect(tokenize("The Café and NBA dunk!")).toEqual([
      { word: "cafe", prefix: "caf" },
      { word: "nba", prefix: "nba" },
      { word: "dunk", prefix: "dun" },
    ]);
    expect(tokenize("ab x")).toEqual([]);
  });
  it("files non-Latin words by their first 2 characters", () => {
    expect(tokenize("東京タワー")[0]?.prefix).toBe("東京");
  });
  it("names search files by prefix and page", () => {
    expect(shardKey("nba")).toBe("search/idx/nba.json");
    expect(shardKey("nba", 2)).toBe("search/idx/nba.p2.json");
    expect(tagSlug("#Movies & Trailers")).toBe("movies-trailers");
  });
  it("matches only entries holding every query word", () => {
    const entries = [
      { title: "NBA dunk contest", tags: ["sports"] },
      { title: "NBA highlights", tags: ["music"] },
    ];
    expect(matchEntries(entries, tokenize("nba spo"))).toEqual([entries[0]]);
    expect(matchEntries(entries, tokenize("nba"))).toHaveLength(2);
  });
});

describe("the published file contract", () => {
  it("writes 5 pool files, newest 100, featured, hidden, tags and one file per top tag", () => {
    const snap = buildSnapshot([...many(250), post(900, { pinned: true })], 7, NOW);
    const keys = snap.versioned.map((f) => f.key);
    for (let k = 0; k < 5; k++) expect(keys).toContain(`feed/v7/pool/s${k}.json`);
    for (const name of ["new", "featured", "hidden", "tags", "tag/sports", "tag/music"])
      expect(keys).toContain(`feed/v7/${name}.json`);
    expect(snap.versioned.every((f) => f.cache === CACHE_FOREVER)).toBe(true);
    expect(json(snap, "feed/v7/new.json")).toHaveLength(100);
    expect(json(snap, "feed/v7/featured.json").map((i: { id: string }) => i.id)).toEqual(["post-0900"]);
    expect(json(snap, "feed/v7/hidden.json")).toEqual({ ids: [] });
    expect(json(snap, "feed/v7/tags.json")[0]).toEqual({ tag: "music", count: 126 });
    expect(json(snap, "feed/v7/pool/s0.json")[0].id).toBe("post-0900");
  });

  it("keeps items small and in the agreed shape", () => {
    const snap = buildSnapshot([post(1, { hash: "0123456789abcdef", ratio: 0.56, duration: 18 })], 3, NOW);
    expect(json(snap, "feed/v3/new.json")[0]).toEqual({
      id: "post-0001",
      kind: "short",
      title: "Video 1 basketball",
      tags: ["sports"],
      duration: 18,
      hash: "0123456789abcdef",
      thumb: "t/0123456789abcdef.webp",
      createdAt: new Date(1_700_000_001_000).toISOString(),
      featured: false,
    });
  });

  it("keeps the pool the same all day and changes the older sample the next day", () => {
    const posts = many(700);
    const ids = (d: Date) => buildPool(posts, d).map((p) => p.id);
    expect(ids(NOW)).toEqual(ids(new Date(NOW.getTime() + 5 * 3600_000)));
    expect(ids(NOW)).not.toEqual(ids(new Date(NOW.getTime() + DAY)));
    expect(ids(NOW)).toHaveLength(500);
    expect(new Set(ids(NOW)).size).toBe(500);
    expect(utcDay(NOW)).toBe(Math.floor(NOW.getTime() / DAY));
    const a = mulberry32(42),
      b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it("writes an archive page only when it is full, at revision 1", () => {
    const snap = buildSnapshot(many(250), 1, NOW);
    expect(snap.archive.map((f) => f.key)).toEqual(["archive/p0.r1.json", "archive/p1.r1.json"]);
    expect(snap.manifest).toMatchObject({ v: 1, archivePages: 2, archiveRevs: { "0": 1, "1": 1 } });
    expect(JSON.parse(snap.archive[0]?.body ?? "[]")).toHaveLength(100);
  });

  it("rewrites only the archive page that held a removed post, as a new revision", () => {
    const posts = many(250);
    const first = buildSnapshot(posts, 1, NOW);
    const second = buildSnapshot(
      posts.map((p) => (p.id === "post-0150" ? { ...p, title: "Edited" } : p)),
      2,
      NOW,
      first.state,
    );
    expect(second.archive.map((f) => f.key)).toEqual(["archive/p1.r2.json"]);
    expect(second.remove).toContain("archive/p1.r1.json");
    expect(second.manifest.archiveRevs).toEqual({ "0": 1, "1": 2 });
  });

  it("takes a removed post out of every file, lists it as hidden and removes its post file", () => {
    const posts = many(120);
    const first = buildSnapshot(posts, 1, NOW);
    const second = buildSnapshot(
      posts.filter((p) => p.id !== "post-0119"),
      2,
      new Date(NOW.getTime() + 1000),
      first.state,
    );
    expect(second.gone).toEqual(["post-0119"]);
    expect(json(second, "feed/v2/hidden.json")).toEqual({ ids: ["post-0119"] });
    expect(second.remove).toContain("post/post-0119.json");
    const everything = [...second.versioned, ...second.archive, ...second.shards, ...second.posts]
      .filter((f) => !f.key.endsWith("hidden.json"))
      .map((f) => f.body)
      .join("");
    expect(everything).not.toContain("post-0119");
  });

  it("forgets a hidden id after 30 days and when the post is public again", () => {
    const posts = many(3);
    const first = buildSnapshot(posts, 1, NOW);
    const hiddenRun = buildSnapshot(posts.slice(1), 2, NOW, first.state);
    expect(Object.keys(hiddenRun.state.hidden)).toEqual(["post-0000"]);
    const later = buildSnapshot(posts.slice(1), 3, new Date(NOW.getTime() + 31 * DAY), hiddenRun.state);
    expect(later.state.hidden).toEqual({});
    const back = buildSnapshot(posts, 4, NOW, hiddenRun.state);
    expect(back.state.hidden).toEqual({});
  });

  it("writes search files by prefix, 500 entries a page, and only the files a change touched", () => {
    const first = buildSnapshot(many(600), 1, NOW);
    const vid = first.shards.filter((f) => f.key.startsWith("search/idx/vid"));
    expect(vid.map((f) => f.key).sort()).toEqual(["search/idx/vid.json", "search/idx/vid.p1.json"]);
    const page0 = JSON.parse(vid.find((f) => f.key === "search/idx/vid.json")?.body ?? "{}");
    expect(page0.pages).toBe(2);
    expect(page0.items).toHaveLength(500);
    expect(Object.keys(page0.items[0]).sort()).toEqual(["id", "tags", "thumb", "title"]);
    expect(vid.every((f) => f.cache === CACHE_FIVE_MIN && f.body.length < 150_000)).toBe(true);

    const small = many(5);
    const a = buildSnapshot(small, 1, NOW);
    const b = buildSnapshot([...small, post(50, { title: "Zebra crossing" })], 2, NOW, a.state);
    expect(b.shards.map((f) => f.key)).toContain("search/idx/zeb.json");
    expect(b.shards.map((f) => f.key)).not.toContain("search/idx/bas.json");
    const c = buildSnapshot(small, 3, NOW, b.state);
    expect(c.remove).toEqual(expect.arrayContaining(["search/idx/zeb.json", "post/post-0050.json"]));
  });

  it("writes a post file with description and related ids, and skips unchanged ones", () => {
    const posts = many(20);
    const first = buildSnapshot(posts, 1, NOW);
    const file = JSON.parse(first.posts.find((f) => f.key === "post/post-0003.json")?.body ?? "{}");
    expect(file.related).toHaveLength(12);
    expect(file.related).not.toContain("post-0003");
    expect(file).toHaveProperty("description");
    expect(first.posts.every((f) => f.cache === CACHE_FIVE_MIN)).toBe(true);
    expect(buildSnapshot(posts, 2, NOW, first.state).posts).toEqual([]);
  });

  it("keeps a version for 48 hours after it stops being current", () => {
    const t = NOW.getTime();
    const versions = [
      { v: 1, at: t - 5 * DAY },
      { v: 2, at: t - VERSION_KEEP_MS - 1 },
      { v: 3, at: t - 1000 },
    ];
    expect(expiredVersions(versions, t)).toEqual([1]);
    expect(expiredVersions([{ v: 9, at: t - 99 * DAY }], t)).toEqual([]);
  });
});
