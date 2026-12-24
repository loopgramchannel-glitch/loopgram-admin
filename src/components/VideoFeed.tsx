// YouTube-style home feed: category chips, 16:9 video grid and Shorts shelf.
import { Link } from "@tanstack/react-router";
import { useQuery, useSuspenseInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { PostTile } from "@/components/PostTile";
import { featuredQuery, feedQuery, type HomeTab } from "@/lib/posts-query";
import { postIsShort, useRatios } from "@/components/PostView";
import { ShortTile, ShortsGrid } from "@/components/Shorts";
import type { PostT } from "@/lib/posts";
import { useReveal } from "@/lib/infinite";
import { SectionHead, ShortsReel } from "@/components/Discover";
import { asPostList, feedPosts } from "@/lib/safe-data";
import { Fragment } from "react";
import { SponsoredCard, SponsoredVideo } from "@/components/Sponsored";
import { useAds } from "@/hooks/useAds";
import { feedAdAt, feedAdAtEnd, type PlaceAds } from "@/lib/ad-config";

/** `ads` + `offset` (videos already shown above this grid) place the Home ads; without `ads` there are none. */
export function VideoGrid({
  list,
  ads,
  offset = 0,
}: {
  list: PostT[];
  ads?: PlaceAds | null;
  offset?: number;
}) {
  const adBefore = (i: number) => {
    const kind = ads ? feedAdAt(offset + i, ads.every) : null;
    if (kind === "video" && ads?.video) return <SponsoredVideo zone={ads.video} />;
    if (kind === "native" && ads?.native) return <SponsoredCard zone={ads.native} className="px-3 sm:px-0" />;
    return null;
  };
  const { shown, more, ref } = useReveal(list.length, list[0]?.id);
  return (
    <>
      <div className="relative grid grid-cols-1 gap-y-8 pb-6 sm:grid-cols-2 sm:gap-x-4 sm:px-4 lg:grid-cols-3 xl:grid-cols-4">
        {list.slice(0, shown).map((p, i) => (
          <Fragment key={p.id}>
            {adBefore(i)}
            <PostTile post={p} />
          </Fragment>
        ))}
        {ads?.video && offset === 0 && feedAdAtEnd(list.length) && <SponsoredVideo zone={ads.video} />}
      </div>
      {more && (
        <div
          ref={ref}
          className="grid grid-cols-1 gap-y-8 pb-6 sm:grid-cols-2 sm:gap-x-4 sm:px-4 lg:grid-cols-3 xl:grid-cols-4"
          aria-hidden
        >
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="aspect-video animate-pulse bg-secondary sm:rounded-xl" />
          ))}
        </div>
      )}
    </>
  );
}

const TABS: { tab: HomeTab; label: string }[] = [
  { tab: "foryou", label: "For You" },
  { tab: "new", label: "New" },
  { tab: "featured", label: "Featured" },
];

/** Sideways row of the owner's featured videos; each card keeps a fixed size while pictures load. */
function FeaturedRow({ posts }: { posts: PostT[] }) {
  if (!posts.length) return null;
  return (
    <section className="pb-6">
      <SectionHead title="Featured" sub="Picked by LoopgramChannel" />
      <div className="scrollbar-none flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4">
        {posts.slice(0, 12).map((p) => (
          <div key={p.id} className="w-[72vw] max-w-72 shrink-0 snap-start">
            <PostTile post={p} />
          </div>
        ))}
      </div>
    </section>
  );
}

export function VideoFeed({
  tab = "foryou",
  c,
  children,
  footer,
}: {
  tab?: HomeTab;
  c?: string | undefined;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const feed = useSuspenseInfiniteQuery(feedQuery(tab));
  const ads = useAds("home");
  // The Featured row never holds the page back: it appears once its small file has arrived.
  const featured = useQuery({ ...featuredQuery, enabled: tab === "foryou" && !c });
  const featuredRow = asPostList(featured.data).filter((p) => !postIsShort(p, {}));
  const at = (cat?: string) => ({
    ...(tab === "foryou" ? {} : { tab }),
    ...(cat ? { c: cat } : {}),
  });
  // Pages are joined in order; each video appears once.
  const data = feedPosts(feed.data);
  const more = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feed;
  useEffect(() => {
    const el = more.current;
    if (!el || !hasNextPage) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: "1200px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, data.length]);
  const ratios = useRatios(data.map((p) => p.videoUrl));
  const short = (p: PostT) => postIsShort(p, ratios);
  const cats = feed.data.pages[0]?.cats ?? [];
  const inCat = c && c !== "Shorts" && c !== "Videos" ? data.filter((p) => p.category === c) : data;
  const shorts = inCat.filter(short);
  const videos = inCat.filter((p) => !short(p));
  const chip = (on: boolean) =>
    `shrink-0 rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${on ? "bg-inverse text-inverse-foreground" : "bg-secondary hover:bg-accent"}`;
  const empty = (t: string) => (
    <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t}</p>
  );
  const rest = inCat;
  const restShorts = rest.filter(short);
  const restVideos = rest.filter((p) => !short(p));
  return (
    <>
      <div className="sticky top-14 z-20 bg-background/95 backdrop-blur">
        <nav aria-label="Feed" className="flex gap-6 border-b border-border px-4">
          {TABS.map((t) => (
            <Link
              key={t.tab}
              to="/"
              search={t.tab === "foryou" ? {} : { tab: t.tab }}
              {...(t.tab === tab ? { "aria-current": "page" as const } : {})}
              className={`-mb-px border-b-2 py-2.5 text-sm font-semibold transition-colors ${t.tab === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="scrollbar-none flex gap-2 overflow-x-auto px-4 py-3">
          <Link to="/" search={at()} className={chip(!c)}>
            All
          </Link>
          <Link to="/" search={at("Shorts")} className={chip(c === "Shorts")}>
            Shorts
          </Link>
          <Link to="/" search={at("Videos")} className={chip(c === "Videos")}>
            Videos
          </Link>
          {cats.map((x) => (
            <Link key={x} to="/" search={at(x)} className={chip(c === x)}>
              {x}
            </Link>
          ))}
        </div>
      </div>
      {tab === "foryou" && !c && <FeaturedRow posts={featuredRow} />}
      {inCat.length === 0 ? (
        empty(
          tab === "featured" && !c ? "No featured videos yet." : "Nothing posted here yet.",
        )
      ) : c === "Shorts" ? (
        shorts.length ? (
          <div className="grid grid-cols-2 gap-2 px-2 pb-6 sm:grid-cols-3 sm:px-4 lg:grid-cols-5 xl:grid-cols-6">
            {shorts.map((p) => (
              <ShortTile key={p.id} post={p} className="w-full" />
            ))}
          </div>
        ) : (
          empty("No Shorts yet.")
        )
      ) : c === "Videos" ? (
        videos.length ? (
          <VideoGrid list={videos} ads={ads} />
        ) : (
          empty("No videos yet.")
        )
      ) : (
        <>
          <ShortsReel posts={restShorts.slice(0, 12)} sub="Swipe sideways for more" />
          {children}
          {/* Home with only Shorts: the sponsored video sits under the Shorts row instead. */}
          {ads?.video && restVideos.length === 0 && (
            <section className="relative mx-auto max-w-xl pb-8 sm:px-4">
              <SponsoredVideo zone={ads.video} />
            </section>
          )}
          {restVideos.length > 0 && (
            <SectionHead title={tab === "foryou" ? "Videos for you" : "Latest videos"} />
          )}
          <VideoGrid list={restVideos.slice(0, 8)} ads={ads} />
          {restShorts.length > 12 && <ShortsGrid posts={restShorts.slice(12)} title="More" />}
          <VideoGrid list={restVideos.slice(8)} ads={ads} offset={8} />
        </>
      )}
      {hasNextPage && (
        <div
          ref={more}
          aria-hidden
          className="grid grid-cols-1 gap-y-8 pb-6 sm:grid-cols-2 sm:gap-x-4 sm:px-4 lg:grid-cols-3 xl:grid-cols-4"
        >
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="aspect-video animate-pulse bg-secondary sm:rounded-xl" />
          ))}
        </div>
      )}
      {feed.isFetchNextPageError && (
        <button
          className="mx-auto mb-6 block rounded-full bg-secondary px-4 py-2 text-sm font-semibold"
          onClick={() => void fetchNextPage()}
        >
          Try again
        </button>
      )}
      {!hasNextPage && footer}
    </>
  );
}
