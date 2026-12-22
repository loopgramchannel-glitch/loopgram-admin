import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Post } from "@/lib/posts";
import { SiteSettings } from "@/lib/studio.functions";
import { pickTopTen } from "@/lib/discover";

const mocks = vi.hoisted(() => ({ overview: vi.fn(), save: vi.fn(), posts: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ getToken: async () => "test-owner-token" }),
}));
vi.mock("@/lib/studio.functions", async (original) => ({
  ...(await original<typeof import("@/lib/studio.functions")>()),
  studioOverview: mocks.overview,
  studioSaveSettings: mocks.save,
}));
vi.mock("@/lib/posts-query", () => ({
  postsQuery: { queryKey: ["posts"], queryFn: mocks.posts },
}));
vi.mock("@/components/PostView", () => ({ PostThumb: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { ShowcasePanel } from "@/components/StudioShowcase";

const posts = ["aaa", "bbb", "ccc"].map((id) =>
  Post.parse({ id, title: id, createdAt: 123, imageUrl: `https://media.example.com/${id}.jpg` }),
);

describe("Explore Showcase cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.posts.mockResolvedValue(posts);
    mocks.save.mockResolvedValue({ ok: true });
    mocks.overview.mockResolvedValue({
      settings: SiteSettings.parse({ topIds: ["aaa", "bbb"]}),
    });
  });
  afterEach(cleanup);

  it("saves reordered Top 10 picks and resolves them for Explore", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ShowcasePanel />
      </QueryClientProvider>,
    );
    const remove = await screen.findAllByRole("button", { name: "Remove from Top 10" });
    const first = remove[0]?.closest("li");
    if (!first) throw new Error("Missing first selected post");
    fireEvent.click(within(first).getByRole("button", { name: "Move down" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        data: {
          token: "test-owner-token",
          settings: SiteSettings.parse({ topIds: ["bbb", "aaa"]}),
        },
      }),
    );
    const saved = mocks.save.mock.calls[0]?.[0] as
      { data: { settings: { topIds: string[] } } } | undefined;
    if (!saved) throw new Error("Save did not run");
    expect(pickTopTen(posts, saved.data.settings.topIds, posts).map((p) => p.id)).toEqual([
      "bbb",
      "aaa",
      "ccc",
    ]);
    client.clear();
  });

  it("discards obsolete featured settings while retaining stored Top 10 picks", () => {
    const parsed = SiteSettings.parse({ heroOn: true, heroId: "aaa", topIds: ["bbb"] });
    expect(parsed).not.toHaveProperty("heroOn");
    expect(parsed).not.toHaveProperty("heroId");
    expect(parsed.topIds).toEqual(["bbb"]);
  });
});
