import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { Page } from "@/components/lg";
import { VideoFeed } from "@/components/VideoFeed";
import { feedQuery, homeTab } from "@/lib/posts-query";
import { siteJsonLd } from "@/lib/seo";

export const Route = createFileRoute("/")({
  validateSearch: z.object({ c: z.string().max(40).optional(), tab: z.string().optional() }),
  // Loaded in the browser from static feed files; the server never fetches or renders feed data.
  ssr: false,
  head: () => ({
    scripts: [{ type: "application/ld+json", children: JSON.stringify(siteJsonLd) }],
    links: [{ rel: "canonical", href: "https://loopgramchannel.com/" }],
    meta: [
      { property: "og:url", content: "https://loopgramchannel.com/" },
      { title: "LoopgramChannel — Trending Shorts, Viral Videos, Gaming & Music" },
      {
        name: "description",
        content:
          "Watch the hottest trending Shorts, viral creator clips, funny videos, music and gaming highlights on LoopgramChannel. Fast HD streaming, non-stop feed.",
      },
      {
        property: "og:title",
        content: "LoopgramChannel — Trending Shorts, Viral Videos, Gaming & Music",
      },
      {
        property: "og:description",
        content: "Trending Shorts, viral clips, music and gaming — non-stop on LoopgramChannel.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  loaderDeps: ({ search }) => ({ tab: homeTab(search.tab) }),
  loader: async ({ context, deps }) => {
    await context.queryClient.ensureInfiniteQueryData(feedQuery(deps.tab));
  },
  component: Home,
});

function Home() {
  const { c, tab } = Route.useSearch();
  return (
    <Page>
      <h1 className="sr-only">LoopgramChannel videos</h1>
      <VideoFeed tab={homeTab(tab)} c={c} />
    </Page>
  );
}
