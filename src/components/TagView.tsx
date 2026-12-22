import { Link } from "@tanstack/react-router";
import { Hash, Play, Search } from "lucide-react";
import { Page } from "@/components/lg";
import { PostThumb } from "@/components/PostView";
import { InfiniteFooter } from "@/components/InfiniteFooter";
import { niceTitle } from "@/lib/discover";
import { useInfiniteList } from "@/lib/infinite";
import type { TagPage } from "@/lib/posts-query";

const count = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "video" : "videos"}`;

/** One topic: its name, how many videos it has, and those videos. `page` null = no page for this topic. */
export function TagView({ tag, page }: { tag: string; page: TagPage | null }) {
  const { items, total, more, ref } = useInfiniteList(page?.posts ?? [], tag, 18);
  return (
    <Page>
      <header className="px-4 pb-5 pt-3">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Topic</p>
        <h1 className="mt-1 flex min-w-0 items-center gap-1 text-3xl font-black tracking-tight sm:text-4xl">
          <Hash className="h-7 w-7 shrink-0 text-primary" aria-hidden />
          <span className="truncate">{tag}</span>
        </h1>
        {page && <p className="mt-1 text-sm text-muted-foreground">{count(page.total)}</p>}
      </header>
      {!page ? (
        <div className="px-4 py-6">
          <p className="text-sm text-muted-foreground">
            This topic doesn't have its own page yet. Search for it instead.
          </p>
          <Link
            to="/search"
            search={{ q: tag }}
            className="mt-4 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            <Search className="h-4 w-4" />
            Search “{tag}”
          </Link>
        </div>
      ) : total === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No videos in this topic yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-0.5 sm:gap-1.5 sm:px-4 md:grid-cols-4 lg:grid-cols-6">
            {items.map((p) => (
              <Link
                key={p.id}
                to="/post/$id"
                params={{ id: p.id }}
                aria-label={niceTitle(p, "Video")}
                className="group relative block overflow-hidden bg-scrim sm:rounded-lg"
              >
                <PostThumb
                  post={p}
                  className="aspect-[3/4] w-full !object-cover transition-transform group-hover:scale-105"
                />
                <Play className="absolute right-1.5 top-1.5 h-3.5 w-3.5 fill-scrim-foreground text-scrim-foreground drop-shadow" />
              </Link>
            ))}
          </div>
          <InfiniteFooter more={more} sentinel={ref} total={total} />
        </>
      )}
    </Page>
  );
}
