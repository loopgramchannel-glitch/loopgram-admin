import { QueryClient, timeoutManager } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { routeTree } from "./routeTree.gen";
import { installChunkReload } from "./lib/chunk-reload";

// After a redeploy, old page files vanish; reload once instead of showing a blank screen.
installChunkReload();

// While pages are prebuilt into static files, cache timers must not keep the build running.
if (typeof process !== "undefined" && process.env["TSS_PRERENDERING"] === "true") {
  const loose = <T,>(id: T): T => {
    (id as { unref?: () => void }).unref?.();
    return id;
  };
  timeoutManager.setTimeoutProvider({
    setTimeout: (cb, ms) => loose(setTimeout(cb, ms)),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (cb, ms) => loose(setInterval(cb, ms)),
    clearInterval: (id) => clearInterval(id),
  });
}

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, gcTime: 10 * 60_000 } },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Prebuilt pages are stored as folders (/shorts/), so both /shorts and /shorts/ open the
    // page directly instead of bouncing through a redirect.
    trailingSlash: "preserve",
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  // Hands any server-loaded query data to the browser so it is not fetched again on load.
  setupRouterSsrQueryIntegration({ router, queryClient, wrapQueryClient: false });

  return router;
};
