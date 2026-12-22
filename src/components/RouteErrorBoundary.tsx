import { useEffect } from "react";
import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { RotateCw, WifiOff } from "lucide-react";
import { isChunkLoadError, reloadOnce } from "@/lib/chunk-reload";

/**
 * What a page shows when it fails to load or draw. It replaces only that page: the top bar and
 * the menu stay usable, and "Try Again" loads the page's data again.
 */
export function RouteErrorBoundary({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  useEffect(() => {
    // A page file from an older version is gone: load the new version instead of showing this card.
    if (isChunkLoadError(error) && reloadOnce()) return;
    console.error(error);
  }, [error]);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div role="alert" className="w-full max-w-sm rounded-2xl border bg-card p-6 text-center shadow-elegant">
        {offline && <WifiOff className="mx-auto mb-3 h-8 w-8 text-muted-foreground" aria-hidden />}
        <h1 className="text-lg font-bold text-foreground">This page didn't load</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {offline
            ? "You're offline. Check your connection, then try again."
            : "Something went wrong while loading this page. Please try again."}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              void router.invalidate();
              reset();
            }}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            <RotateCw className="h-4 w-4" />
            Try Again
          </button>
          <Link to="/" className="inline-flex items-center rounded-full border px-4 py-2 text-sm font-medium hover:bg-accent">
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}
