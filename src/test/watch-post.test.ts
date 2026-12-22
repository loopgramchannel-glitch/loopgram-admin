import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { fetchFeed, fetchPost } from "@/lib/api";
import { appendWatchShorts, loadWatchPost } from "@/lib/watch-post";
import type { PostT } from "@/lib/posts";

vi.mock("@/lib/api", () => ({
  fetchFeed: vi.fn(),
  fetchPost: vi.fn(),
  fetchManifest: vi.fn(),
  fetchArchivePage: vi.fn(),
}));
afterEach(() => vi.clearAllMocks());

describe("watch loading", () => {
  it("loads only the selected post, never the full feed", async () => {
    vi.mocked(fetchPost).mockResolvedValue(null);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await expect(loadWatchPost(client, "selected-post")).resolves.toBeNull();
    expect(fetchPost).toHaveBeenCalledWith("selected-post");
    expect(fetchFeed).not.toHaveBeenCalled();
    client.clear();
  });
  it("appends deferred Shorts without moving or duplicating the playing post", () => {
    const post = (id: string) => ({ id }) as PostT;
    const current = [post("playing")];
    const incoming = [post("next"), post("playing"), post("next"), post("last")];
    expect(appendWatchShorts(current, incoming).map((p) => p.id)).toEqual([
      "playing",
      "next",
      "last",
    ]);
    expect(appendWatchShorts(current, current)).toBe(current);
  });
});
