// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Post } from "../lib/posts";

const updateVisitorSite = vi.fn(async () => ({ ok: true }));
const flags = new Map<string, string>();

vi.mock("../lib/auth.server", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("../lib/backend.server", () => ({
  d1: vi.fn(async () => ({ results: [], meta: { changes: 1 } })),
  r2Probe: vi.fn(async () => ({ exists: true, head: null })),
}));
vi.mock("../lib/cf-purge.server", () => ({ purgePostPages: vi.fn(async () => undefined) }));
vi.mock("../lib/static-publisher.server", () => ({
  updateVisitorSite,
  databaseMeta: async () => ({ set: async (k: string, v: string) => void flags.set(k, v) }),
}));

const me = { uid: "owner" };
const post = (id: string) =>
  Post.parse({ id, title: `Video ${id}`, videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", published: true, createdAt: 1 });

describe("saving posts and rewriting the visitor files", () => {
  beforeEach(() => {
    updateVisitorSite.mockClear();
    flags.clear();
  });

  it("a single save rewrites the visitor files right away", async () => {
    const { saveOwnerPost } = await import("../lib/posts-save.server");
    await saveOwnerPost(post("one"), me);
    expect(updateVisitorSite).toHaveBeenCalledTimes(1);
  });

  it("saves in a batch never rewrite the visitor files, and leave the rebuild flag on", async () => {
    const { saveOwnerPost } = await import("../lib/posts-save.server");
    for (const id of ["aaa", "bbb", "ccc"]) {
      expect(await saveOwnerPost(post(id), me, { batch: true })).toMatchObject({ ok: true });
    }
    expect(updateVisitorSite).not.toHaveBeenCalled();
    expect(flags.get("needs_rebuild")).toBe("1");
  });
});
