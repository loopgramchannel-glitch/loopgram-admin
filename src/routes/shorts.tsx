import { createFileRoute } from "@tanstack/react-router";
import { ShortsFeed } from "@/components/ShortsFeed";
import { postsQuery } from "@/lib/posts-query";

export const Route = createFileRoute("/shorts")({
  // Loaded in the browser from static feed files; the server never fetches or renders feed data.
  ssr: false,
  head: () => ({
    links: [{ rel: "canonical", href: "https://loopgramchannel.com/shorts" }],
    meta: [
      { property: "og:url", content: "https://loopgramchannel.com/shorts" },
      { title: "Trending Shorts — LoopgramChannel" },
      {
        name: "description",
        content:
          "Browse viral, funny and trending Shorts on LoopgramChannel — new clips every hour.",
      },
      { property: "og:title", content: "Trending Shorts — LoopgramChannel" },
      {
        property: "og:description",
        content:
          "Browse viral, funny and trending Shorts on LoopgramChannel — new clips every hour.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(postsQuery),
  component: ShortsPage,
});

function ShortsPage() {
  return <ShortsFeed />;
}
