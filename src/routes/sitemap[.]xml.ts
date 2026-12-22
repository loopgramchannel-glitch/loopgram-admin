import { createFileRoute } from "@tanstack/react-router";
import { sitemapXml } from "@/lib/seo";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        // Same static feed files visitors read; no database call.
        const { fetchFeed } = await import("@/lib/api");
        const posts = await fetchFeed();
        return new Response(sitemapXml(posts), {
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=0, s-maxage=600, stale-while-revalidate=86400",
          },
        });
      },
    },
  },
});
