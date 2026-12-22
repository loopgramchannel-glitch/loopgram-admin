import type { RefObject } from "react";
import { Loader2 } from "lucide-react";

/** The end of a paged list: loads the next batch when it scrolls into view, then says the list is done. */
export function InfiniteFooter({
  more,
  sentinel,
  total,
}: {
  more: boolean;
  sentinel: RefObject<HTMLDivElement | null>;
  total: number;
}) {
  if (more)
    return (
      <div
        ref={sentinel}
        role="status"
        aria-label="Loading more videos"
        className="flex justify-center py-6 text-muted-foreground"
      >
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  if (total === 0) return null;
  return (
    <p className="py-6 text-center text-xs text-muted-foreground">
      That's all {total} {total === 1 ? "video" : "videos"}.
    </p>
  );
}
