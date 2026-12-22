// Step 13: a page that fails shows a friendly card without taking the rest of the site down,
// and a visitor without a connection is told so.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineBanner } from "@/components/OfflineBanner";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { routeTree } from "@/routeTree.gen";

const OFFLINE_NOTE = "You're offline. Showing videos saved on this device.";
const connection = (online: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
const goes = (event: "online" | "offline") => act(() => void window.dispatchEvent(new Event(event)));

/** A small site: a top bar that must survive, and one page whose loading can be made to fail. */
function site(load: () => Promise<string>) {
  const root = createRootRoute({
    component: () => (
      <>
        <header>LoopgramChannel</header>
        <OfflineBanner />
        <Outlet />
      </>
    ),
  });
  const watch = createRoute({
    getParentRoute: () => root,
    path: "/watch",
    loader: load,
    errorComponent: RouteErrorBoundary,
    component: () => <p>Video loaded</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([watch]),
    history: createMemoryHistory({ initialEntries: ["/watch"] }),
  });
  return render(<RouterProvider router={router} />);
}

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("page error card", () => {
  it("replaces only the failed page and keeps the rest of the site", async () => {
    connection(true);
    site(() => Promise.reject(new Error("Failed to fetch")));
    const card = await screen.findByRole("alert");
    expect(card).toHaveTextContent("This page didn't load");
    expect(card).toHaveTextContent("Something went wrong while loading this page. Please try again.");
    expect(card).not.toHaveTextContent("Failed to fetch");
    expect(screen.getByText("LoopgramChannel")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
    expect(screen.queryByText("Video loaded")).toBeNull();
  });

  it("loads the page again when Try Again is pressed", async () => {
    connection(true);
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("Failed to fetch"))
      .mockResolvedValue("ok");
    site(load);
    fireEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    expect(await screen.findByText("Video loaded")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps showing the card when the retry fails too", async () => {
    connection(true);
    const load = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("Failed to fetch"));
    site(load);
    fireEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    await vi.waitFor(() => expect(load.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(await screen.findByRole("alert")).toHaveTextContent("This page didn't load");
    expect(screen.getByText("LoopgramChannel")).toBeInTheDocument();
  });

  it("also catches a page that breaks while it is being drawn", async () => {
    connection(true);
    const root = createRootRoute({ component: () => <Outlet /> });
    const broken = createRoute({
      getParentRoute: () => root,
      path: "/watch",
      errorComponent: RouteErrorBoundary,
      component: () => {
        throw new Error("data is undefined");
      },
    });
    const router = createRouter({
      routeTree: root.addChildren([broken]),
      history: createMemoryHistory({ initialEntries: ["/watch"] }),
    });
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("This page didn't load");
  });

  it("tells a visitor without a connection that they are offline", async () => {
    connection(false);
    site(() => Promise.reject(new Error("Failed to fetch")));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You're offline. Check your connection, then try again.",
    );
  });

  it.each(["/post/$id", "/shorts_/$id", "/search", "/tag/$tag"] as const)(
    "is the error page of %s",
    (id) => {
      const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
      expect(router.routesById[id].options.errorComponent).toBe(RouteErrorBoundary);
    },
  );
});

describe("offline notice", () => {
  it("stays hidden while the device is connected", () => {
    connection(true);
    render(<OfflineBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("is shown straight away when the page opens without a connection", () => {
    connection(false);
    render(<OfflineBanner />);
    expect(screen.getByRole("status")).toHaveTextContent(OFFLINE_NOTE);
  });

  it("appears when the connection drops and disappears when it returns", () => {
    const line = connection(true);
    render(<OfflineBanner />);
    line.mockReturnValue(false);
    goes("offline");
    expect(screen.getByRole("status")).toHaveTextContent(OFFLINE_NOTE);
    line.mockReturnValue(true);
    goes("online");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stops listening once it leaves the page", () => {
    connection(true);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    render(<OfflineBanner />).unmount();
    for (const event of ["online", "offline"]) {
      const listener = add.mock.calls.find(([name]) => name === event)?.[1];
      expect(listener).toBeDefined();
      expect(remove).toHaveBeenCalledWith(event, listener);
    }
  });

  it("sits in the page frame, above every page", () => {
    const shell = readFileSync(resolve(__dirname, "../components/Shell.tsx"), "utf8");
    expect(shell).toMatch(/<main[^>]*>\s*<OfflineBanner \/>\s*\{children\}/);
  });
});
