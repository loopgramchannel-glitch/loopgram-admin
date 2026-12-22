import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { PageNotFound } from "@/components/PageNotFound";
import { TagView } from "@/components/TagView";
import { tagFromAddress, tagQuery } from "@/lib/posts-query";

// One topic. Its videos come from a static file on the media address; no server is involved.
export const Route = createFileRoute("/tag/$tag")({
  ssr: false,
  head: ({ params }) => {
    const tag = tagFromAddress(params.tag);
    const title = `#${tag} videos — LoopgramChannel`;
    const description = `Watch the newest #${tag} videos and Shorts on LoopgramChannel.`;
    return {
      links: [{ rel: "canonical", href: `https://loopgramchannel.com/tag/${tag}` }],
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: `https://loopgramchannel.com/tag/${tag}` },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary" },
      ],
    };
  },
  loader: ({ context, params }) => context.queryClient.ensureQueryData(tagQuery(params.tag)),
  component: TagPage,
  notFoundComponent: PageNotFound,
  errorComponent: RouteErrorBoundary,
});

function TagPage() {
  const { tag } = Route.useParams();
  const { data } = useSuspenseQuery(tagQuery(tag));
  return <TagView tag={tagFromAddress(tag)} page={data} />;
}
