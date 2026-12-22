import { createFileRoute } from "@tanstack/react-router";
import { LegalPageView } from "@/components/LegalPageView";
import { LEGAL_META } from "@/lib/legal";
import { abs } from "@/lib/seo";

const meta = LEGAL_META.legalContact;

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { title: meta.title },
      { name: "description", content: meta.description },
      { property: "og:title", content: meta.title },
      { property: "og:description", content: meta.description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: abs(meta.path) }],
  }),
  component: () => <LegalPageView pageKey="legalContact" />,
});
