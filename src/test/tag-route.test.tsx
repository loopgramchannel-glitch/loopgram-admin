// Step 8: the topic page (/tag/<topic>) reads only static files from the media address.
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MEDIA_BASE } from "@/lib/env";
import type { PostT } from "@/lib/posts";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({
    to,
    params,
    search,
    children,
    ...rest
  }: PropsWithChildren<{ to: string; params?: { id?: string }; search?: { q?: string } }>) => (
    <a href={`${to.replace("$id", params?.id ?? "")}${search?.q ? `?q=${search.q}` : ""}`} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/PostView", () => ({
  PostThumb: ({ post }: { post: PostT }) => <img alt="" data-post={post.id} />,
}));

import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { TagView } from "@/components/TagView";
import { routeTree } from "@/routeTree.gen";

const V = 77;
const item = (n: number) => ({
  id: `post-${n}`,
  title: `Look ${n}`,
  kind: "short",
  thumb: `t/${"a".repeat(16)}.webp`,
  tags: ["fashion"],
  createdAt: "2026-12-21T08:00:00.000Z",
});

/** A stand-in for the media address: only the files listed exist, everything else is 404. */
function serve(files: Record<string, unknown>) {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      const path = url.replace(`${MEDIA_BASE}/`, "").replace(/\?.*$/, "");
      return path in files
        ? new Response(JSON.stringify(files[path]), { status: 200 })
        : new Response("", { status: 404 });
    }),
  );
  return asked;
}
const base = (extra: Record<string, unknown> = {}) => ({
  "feed/latest.json": { v: V, updatedAt: "2026-12-21T08:39:38.000Z", archivePages: 0 },
  [`feed/v${V}/hidden.json`]: { ids: [] },
  [`feed/v${V}/tags.json`]: [{ tag: "fashion", count: 240 }],
  ...extra,
});
/** A fresh copy of the data layer, so nothing remembered by an earlier test leaks in. */
async function freshQueries() {
  vi.resetModules();
  return import("@/lib/posts-query");
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("topic page data", () => {
  it("loads a topic from static files on the media address and nothing else", async () => {
    const asked = serve(base({ [`feed/v${V}/tag/fashion.json`]: [item(1), item(2)] }));
    const { loadTagPage } = await freshQueries();
    const page = await loadTagPage("fashion");
    expect(page?.posts.map((p) => p.id)).toEqual(["post-1", "post-2"]);
    expect(page?.total).toBe(240);
    expect(asked).toContain(`${MEDIA_BASE}/feed/v${V}/tag/fashion.json`);
    expect(asked.length).toBeGreaterThan(0);
    for (const url of asked) {
      expect(url.startsWith(`${MEDIA_BASE}/feed/`)).toBe(true);
      expect(url).not.toMatch(/\/api\/|_serverFn/);
    }
  });

  it("treats '#Fashion' and 'fashion' as the same topic", async () => {
    const asked = serve(base({ [`feed/v${V}/tag/fashion.json`]: [item(1)] }));
    const { loadTagPage, tagFromAddress, tagQuery } = await freshQueries();
    expect(tagFromAddress("#Fashion")).toBe("fashion");
    expect(tagQuery("#Fashion").queryKey).toEqual(["tag", "fashion"]);
    expect((await loadTagPage("#Fashion"))?.posts).toHaveLength(1);
    expect(asked).toContain(`${MEDIA_BASE}/feed/v${V}/tag/fashion.json`);
  });

  it("answers 'no page' for a topic whose file is missing", async () => {
    serve(base());
    const { loadTagPage } = await freshQueries();
    expect(await loadTagPage("unknown-topic")).toBeNull();
  });

  it("answers 'no page' without any request when the address holds no topic", async () => {
    const asked = serve(base());
    const { loadTagPage } = await freshQueries();
    expect(await loadTagPage("###")).toBeNull();
    expect(asked).toEqual([]);
  });

  it("returns an empty topic when its file holds no videos", async () => {
    serve(base({ [`feed/v${V}/tags.json`]: [], [`feed/v${V}/tag/fashion.json`]: [] }));
    const { loadTagPage } = await freshQueries();
    expect(await loadTagPage("fashion")).toEqual({ posts: [], total: 0 });
  });

  it("leaves out a video the owner has hidden", async () => {
    serve(
      base({
        [`feed/v${V}/hidden.json`]: { ids: ["post-2"] },
        [`feed/v${V}/tag/fashion.json`]: [item(1), item(2)],
      }),
    );
    const { loadTagPage } = await freshQueries();
    expect((await loadTagPage("fashion"))?.posts.map((p) => p.id)).toEqual(["post-1"]);
  });

  it("answers 'no page' instead of failing when the media address is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const { loadTagPage } = await freshQueries();
    expect(await loadTagPage("fashion")).toBeNull();
  });
});

describe("topic page route", () => {
  const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
  const source = readFileSync(resolve(__dirname, "../routes/tag.$tag.tsx"), "utf8");

  it("answers /tag/<topic> with the topic page, not 'page not found'", () => {
    expect(router.matchRoutes("/tag/fashion").at(-1)?.routeId).toBe("/tag/$tag");
  });
  it("is drawn in the browser and shows the friendly error card when loading fails", () => {
    const options = router.routesById["/tag/$tag"].options;
    expect(options.ssr).toBe(false);
    expect(options.errorComponent).toBe(RouteErrorBoundary);
    expect(options.notFoundComponent).toBeDefined();
  });
  it("uses no server function, database or /api address", () => {
    expect(source).not.toMatch(/\.functions|\.server|createServerFn|useServerFn|\/api\//);
  });
});

describe("topic page view", () => {
  const posts = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `post-${i + 1}`, title: `Look ${i + 1}` }) as PostT);
  /** Lets a test say "the end of the list scrolled into view". */
  function watchScroll() {
    const seen: IntersectionObserverCallback[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: IntersectionObserverCallback) {
          seen.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    return () =>
      act(() => {
        seen.at(-1)?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
      });
  }

  it("shows the topic name, its video count and its videos", () => {
    watchScroll();
    render(<TagView tag="fashion" page={{ posts: posts(2), total: 2 }} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("fashion");
    expect(screen.getByText("2 videos")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Look 1" })).toHaveAttribute("href", "/post/post-1");
    expect(screen.getByText("That's all 2 videos.")).toBeInTheDocument();
  });

  it("shows 18 videos first and the rest when the viewer reaches the end", () => {
    const reachEnd = watchScroll();
    render(<TagView tag="fashion" page={{ posts: posts(20), total: 240 }} />);
    expect(screen.getByText("240 videos")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /^Look / })).toHaveLength(18);
    expect(screen.getByRole("status", { name: "Loading more videos" })).toBeInTheDocument();
    reachEnd();
    expect(screen.getAllByRole("link", { name: /^Look / })).toHaveLength(20);
    expect(screen.getByText("That's all 20 videos.")).toBeInTheDocument();
  });

  it("shows each video once even when the file lists it twice", () => {
    watchScroll();
    render(<TagView tag="fashion" page={{ posts: [...posts(2), ...posts(2)], total: 2 }} />);
    expect(screen.getAllByRole("link", { name: /^Look / })).toHaveLength(2);
  });

  it("says so when the topic has no videos", () => {
    render(<TagView tag="fashion" page={{ posts: [], total: 0 }} />);
    expect(screen.getByText("No videos in this topic yet.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Look / })).toBeNull();
  });

  it("offers a search when the topic has no page", () => {
    render(<TagView tag="rare-topic" page={null} />);
    expect(screen.getByText(/doesn't have its own page yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Search/ })).toHaveAttribute("href", "/search?q=rare-topic");
    expect(screen.queryByText(/videos?$/)).toBeNull();
  });
});
