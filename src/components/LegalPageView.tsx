// Renders a Studio-controlled compliance page (Privacy, Terms, About, DMCA) with clean typography.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Copy, Mail } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { LinkedText } from "./LinkedText";
import {
  DEFAULT_CONTACT_EMAIL,
  LEGAL_KEYS,
  LEGAL_META,
  resolveLegalText,
  type LegalKey,
} from "@/lib/legal";

export function LegalPageView({ pageKey }: { pageKey: LegalKey }) {
  const { settings } = useAuth();
  const [copied, setCopied] = useState(false);
  const meta = LEGAL_META[pageKey];
  const raw = resolveLegalText(settings?.[pageKey], pageKey);
  const email = settings?.contactEmail?.trim() || DEFAULT_CONTACT_EMAIL;
  const blocks = raw
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <article className="mx-auto max-w-3xl px-4 py-8">
      <header className="mb-6 border-b pb-4">
        <h1 className="text-2xl font-black tracking-tight sm:text-3xl">{meta.label}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{meta.description}</p>
      </header>

      {pageKey === "legalContact" && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border bg-secondary/50 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Direct Email
            </p>
            <p className="mt-0.5 break-all text-sm font-semibold">{email}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`mailto:${email}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
            >
              <Mail className="h-3.5 w-3.5" /> Email Us
            </a>
            <button
              type="button"
              onClick={copyEmail}
              className="inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-2 text-xs font-semibold hover:bg-accent"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{" "}
              {copied ? "Copied" : "Copy Email"}
            </button>
          </div>
        </div>
      )}

      <div className="space-y-4 text-sm leading-relaxed text-foreground/90">
        {blocks.map((block, i) => {
          if (block.startsWith("## ")) {
            return (
              <h2 key={i} className="pt-3 text-lg font-bold tracking-tight text-foreground">
                {block.slice(3)}
              </h2>
            );
          }
          const lines = block.split("\n");
          if (lines.every((l) => l.trim().startsWith("- "))) {
            return (
              <ul key={i} className="list-disc space-y-1.5 pl-5">
                {lines.map((l, j) => (
                  <li key={j}>
                    <LinkedText text={l.trim().slice(2)} />
                  </li>
                ))}
              </ul>
            );
          }
          return (
            <p key={i} className="whitespace-pre-line">
              <LinkedText text={block} />
            </p>
          );
        })}
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t pt-5 text-xs text-muted-foreground">
        <a
          href={`mailto:${email}`}
          className="inline-flex items-center gap-1.5 font-medium text-foreground hover:underline"
        >
          <Mail className="h-4 w-4" /> {email}
        </a>
        <nav aria-label="Legal pages" className="flex flex-wrap gap-4">
          {LEGAL_KEYS.map((k) => (
            <Link key={k} to={LEGAL_META[k].path} className="hover:text-foreground hover:underline">
              {LEGAL_META[k].label}
            </Link>
          ))}
        </nav>
      </div>
    </article>
  );
}
