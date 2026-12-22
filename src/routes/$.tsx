import { createFileRoute, notFound, type ErrorComponentProps } from "@tanstack/react-router";
import { PageNotFound } from "@/components/PageNotFound";

// Any address no other page claims. It lives inside the shared page layout so the bare page
// frame the static site serves for unknown addresses draws "Page not found" without a mismatch.
export const Route = createFileRoute("/$")({
  loader: () => {
    throw notFound();
  },
  head: () => ({
    meta: [
      { title: "Page not found | LoopgramChannel" },
      { name: "description", content: "This LoopgramChannel page doesn't exist or has been moved." },
      { property: "og:title", content: "Page not found | LoopgramChannel" },
      { property: "og:description", content: "This page doesn't exist or has been moved." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PageNotFound,
  notFoundComponent: PageNotFound,
  errorComponent: PageError,
});

function PageError({ error }: ErrorComponentProps) {
  console.error(error);
  return <PageNotFound />;
}
