// YouTube-style progressive feed: show a small batch, add the next batch when the viewer nears the bottom.
import { useEffect, useMemo, useRef, useState } from "react";

export const FEED_BATCH = 16;

/** Next visible count after one "load more" step, never past the total. */
export function nextCount(shown: number, total: number, batch = FEED_BATCH): number {
  return Math.min(total, shown + batch);
}

export function useReveal(total: number, resetKey: unknown, batch = FEED_BATCH) {
  const [shown, setShown] = useState(batch);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setShown(batch);
  }, [resetKey, batch]);
  useEffect(() => {
    const el = ref.current;
    if (!el || shown >= total) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) setShown((s) => nextCount(s, total, batch));
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, total, batch]);
  return { shown: Math.min(shown, total), more: shown < total, ref };
}

/** Keeps the first copy of every id, in order (lists built from several files can overlap). */
export function uniqueById<T extends { id: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

/**
 * The one engine for paged lists: every id once, a first batch on screen, and the next batch
 * when the viewer nears the end. Put `ref` on <InfiniteFooter>.
 */
export function useInfiniteList<T extends { id: string }>(
  list: T[],
  resetKey: unknown,
  batch = FEED_BATCH,
) {
  const all = useMemo(() => uniqueById(list), [list]);
  const { shown, more, ref } = useReveal(all.length, resetKey, batch);
  return { items: all.slice(0, shown), total: all.length, more, ref };
}
