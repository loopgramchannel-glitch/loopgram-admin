import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import {
  Flame,
  Gamepad2,
  Music2,
  Newspaper,
  Film,
  Mic,
  Trophy,
  Sparkles,
  Clapperboard,
  Clock,
  Search,
} from "lucide-react";
import { Page } from "@/components/lg";
import {
  PhotoWall,
  SectionHead,
  TopicTiles,
  type Topic,
} from "@/components/Discover";
import { asPostList } from "@/lib/safe-data";
import { postsQuery, tagsQuery } from "@/lib/posts-query";
import { ShortTile } from "@/components/Shorts";
import { Fragment } from "react";
import { SponsoredCard, SponsoredVideo } from "@/components/Sponsored";
import { useAds } from "@/hooks/useAds";
import { EXPLORE_ROW_AT, EXPLORE_ROW_EVERY } from "@/lib/ad-config";

export const Route = createFileRoute("/explore")({
  // Loaded in the browser from static feed files; the server never fetches or renders feed data.
  ssr: false,
  head: () => ({
    links: [{ rel: "canonical", href: "https://loopgramchannel.com/explore" }],
    meta: [
      { property: "og:url", content: "https://loopgramchannel.com/explore" },
      { title: "Explore Trending Videos — LoopgramChannel" },
      {
        name: "description",
        content: "Trending videos and categories on LoopgramChannel: music, gaming, news and more.",
      },
      { property: "og:title", content: "Explore Trending Videos — LoopgramChannel" },
      { property: "og:description", content: "Trending videos and categories on LoopgramChannel." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(postsQuery),
  component: Explore,
});

/** Most-used hashtags (at least 3 videos each) as Explore shelves. */
function tagShelves(posts: ReturnType<typeof asPostList>) {
  const by = new Map<string, { tag: string; list: typeof posts }>();
  for (const p of posts) {
    const tags = new Set(
      [...`${p.title ?? ""} ${p.text ?? ""}`.matchAll(/#([\p{L}\p{N}_]{2,30})/gu)].map((m) =>
        m[1]!.toLowerCase(),
      ),
    );
    for (const t of tags) {
      const e = by.get(t) ?? { tag: t, list: [] };
      e.list.push(p);
      by.set(t, e);
    }
  }
  return [...by.values()]
    .filter((e) => e.list.length >= 3)
    .sort((a, b) => b.list.length - a.list.length)
    .filter((e, _i, all) => {
      // Drop a tag whose videos mostly repeat a bigger shelf (#pastry vs #dessert).
      const ids = new Set(e.list.map((p) => p.id));
      return !all.some(
        (o) =>
          o !== e &&
          (o.list.length > e.list.length || (o.list.length === e.list.length && o.tag < e.tag)) &&
          o.list.filter((p) => ids.has(p.id)).length >= ids.size * 0.6,
      );
    })
    .slice(0, 6)
    .map((e) => ({ tag: e.tag, list: e.list.slice(0, 12) }));
}

const ICONS: Record<string, typeof Flame> = {
  music: Music2,
  gaming: Gamepad2,
  news: Newspaper,
  movies: Film,
  podcasts: Mic,
  sports: Trophy,
};

function Explore() {
  const data = asPostList(useSuspenseQuery(postsQuery).data);
  const ads = useAds("explore");
  // The 30 most used topics, each with its own page. Missing or empty list: the row is left out.
  const tags = useQuery(tagsQuery).data ?? [];
  const cats = [...new Set(data.map((p) => p.category).filter(Boolean))];
  const newest = [...data].sort((a, b) => b.createdAt - a.createdAt);
  const topics: Topic[] = [
    { label: "Shorts", hint: "Swipe & watch", icon: Sparkles, tone: 1, to: "/shorts" },
    { label: "Videos", hint: "Full-length", icon: Clapperboard, tone: 2, to: "/", c: "Videos" },
    { label: "New", hint: "Just posted", icon: Clock, tone: 4, to: "/explore", hash: "new" },
    ...cats.map((c, i): Topic => ({
      label: c,
      hint: "Category",
      icon: ICONS[c.toLowerCase()] ?? Sparkles,
      tone: (((i + 4) % 5) + 1) as Topic["tone"],
      to: "/",
      c,
    })),
  ];
  return (
    <Page>
      <header className="px-4 pb-5 pt-3">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Discover</p>
        <h1 className="mt-1 text-3xl font-black tracking-tight sm:text-4xl">Explore</h1>
        <p className="mt-1 text-sm text-muted-foreground">Find something new to watch.</p>
        <Link
          to="/search"
          search={{ q: "" }}
          className="mt-4 flex items-center gap-3 rounded-full border bg-card px-4 py-3 text-sm text-muted-foreground shadow-elegant transition-colors hover:bg-accent"
        >
          <Search className="h-4 w-4 shrink-0" />
          Search videos
        </Link>
      </header>
      <TopicTiles topics={topics} />
      {tags.length > 0 && (
        <section className="pb-6" aria-label="Topics">
          <SectionHead title="Topics" sub="The most used tags" />
          <div className="scrollbar-none flex gap-2 overflow-x-auto px-4">
            {tags.map((t) => (
              <Link
                key={t.tag}
                to="/tag/$tag"
                params={{ tag: t.tag }}
                className="shrink-0 rounded-full bg-secondary px-4 py-1.5 text-sm font-medium hover:bg-accent"
              >
                #{t.tag}
                <span className="ml-1.5 text-xs text-muted-foreground">{t.count}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
      {data.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">Nothing posted yet.</p>
      ) : (
        <>
          {tagShelves(newest).map(({ tag, list }, row) => {
            const adRow = !!ads?.native && (row + 1) % EXPLORE_ROW_EVERY === 0;
            return (
              <section key={tag} className="pb-6">
                <div className="flex items-end justify-between px-4 pb-3">
                  <h2 className="text-lg font-bold">
                    <span className="text-gradient-primary">#</span>
                    {tag}
                  </h2>
                  <Link
                    to="/search"
                    search={{ q: `#${tag}` }}
                    className="text-sm font-semibold text-primary"
                  >
                    See all
                  </Link>
                </div>
                <div className="scrollbar-none relative flex snap-x gap-2.5 overflow-x-auto scroll-px-4 px-4">
                  {list.map((p, i) => (
                    <Fragment key={p.id}>
                      {adRow && ads && i === EXPLORE_ROW_AT && (
                        <SponsoredCard zone={ads.native} className="w-[60vw] max-w-64 shrink-0 snap-start" />
                      )}
                      <ShortTile post={p} className="w-[34vw] max-w-44 snap-start sm:w-40" />
                    </Fragment>
                  ))}
                </div>
              </section>
            );
          })}
          <section id="new" className="scroll-mt-16 pb-6">
            <SectionHead title="Just posted" sub="The newest uploads first" />
            <PhotoWall posts={newest} ads={ads} />
          </section>
          {ads?.video && (
            <section className="relative mx-auto max-w-xl pb-8 sm:px-4">
              <SponsoredVideo zone={ads.video} />
            </section>
          )}
        </>
      )}
    </Page>
  );
}
