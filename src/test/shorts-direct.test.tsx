import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { Post, type PostT } from "@/lib/posts";

const state = vi.hoisted(() => ({ posts: [] as PostT[], player: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useSuspenseQuery: () => ({ data: state.posts }) }));
vi.mock("@/lib/posts-query", () => ({ postsQuery: {} }));
vi.mock("@/components/PostView", () => ({
  useRatios: () => ({}),
  postIsShort: (p: PostT) => !!p.videoUrl && p.ratio > 0 && p.ratio < 1,
}));
vi.mock("@/components/Shorts", () => ({
  ShortsPlayer: (props: unknown) => {
    state.player(props);
    return null;
  },
}));
vi.mock("@/lib/share", () => ({ shareLink: vi.fn() }));
vi.mock("@/hooks/useAds", () => ({ useAds: () => null }));
import { Route } from "@/routes/shorts";

afterEach(() => {
  cleanup();
  state.player.mockClear();
  state.posts = [];
});
const Page = Route.options.component as ComponentType;
const short = (id: string) =>
  Post.parse({ id, videoUrl: `https://media.example.com/${id}.mp4`, ratio: 9 / 16, createdAt: 1 });

describe("direct Shorts watching", () => {
  it("opens the first short in the player without a thumbnail click", () => {
    state.posts = [short("first-short")];
    render(<Page />);
    expect(state.player).toHaveBeenCalledWith(
      expect.objectContaining({ startId: "first-short", shorts: state.posts }),
    );
  });
  it("keeps the playing list stable when posts refresh", () => {
    state.posts = [short("first-short")];
    const view = render(<Page />);
    state.posts = [short("new-short"), ...state.posts];
    view.rerender(<Page />);
    expect(state.player.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ startId: "first-short", shorts: [short("first-short")] }),
    );
  });
});
