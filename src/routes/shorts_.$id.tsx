import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { PageNotFound } from "@/components/PageNotFound";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { ShortsFeed } from "@/components/ShortsFeed";
import { postQuery, postsQuery } from "@/lib/posts-query";

// Direct link to one Short: it plays first, then the Shorts feed carries on behind it.
export const Route = createFileRoute("/shorts_/$id")({
  // Loaded in the browser from static feed files; the server never fetches or renders feed data.
  ssr: false,
  head: ({ params }) => ({
    links: [{ rel: "canonical", href: `https://loopgramchannel.com/post/${params.id}` }],
    meta: [
      { title: "Shorts — LoopgramChannel" },
      {
        name: "description",
        content: "Watch this Short on LoopgramChannel, then keep swiping for more.",
      },
      { property: "og:title", content: "Shorts — LoopgramChannel" },
      {
        property: "og:description",
        content: "Watch this Short on LoopgramChannel, then keep swiping for more.",
      },
      { property: "og:type", content: "video.other" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: async ({ context, params }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(postsQuery),
      context.queryClient.ensureQueryData(postQuery(params.id)),
    ]);
  },
  component: ShortLink,
  notFoundComponent: PageNotFound,
  errorComponent: RouteErrorBoundary,
});

function ShortLink() {
  const { id } = Route.useParams();
  const { data: post } = useSuspenseQuery(postQuery(id));
  if (!post)
    return (
      <div className="p-8 text-center">
        <p className="mb-3">This video isn't available.</p>
        <Link to="/shorts" className="text-primary">
          Watch Shorts
        </Link>
      </div>
    );
  return <ShortsFeed key={id} start={post} />;
}
