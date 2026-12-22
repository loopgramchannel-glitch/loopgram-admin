// Studio → Pages & Legal: owner editor for Privacy Policy, Terms of Service, About Us, and DMCA.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { safeSettings } from "@/lib/studio-safe";
import { studioOverview, studioSaveSettings, type SiteSettingsT } from "@/lib/studio.functions";
import {
  DEFAULT_CONTACT_EMAIL,
  DEFAULT_LEGAL,
  LEGAL_KEYS,
  LEGAL_META,
  type LegalKey,
} from "@/lib/legal";

export function LegalPanel() {
  const { getToken } = useAuth();
  const qc = useQueryClient();
  const tok = async () => {
    const t = await getToken();
    if (!t) throw new Error("Signed out");
    return t;
  };
  const q = useQuery({
    queryKey: ["studio", "overview"],
    queryFn: async () => studioOverview({ data: { token: await tok() } }),
  });
  const [f, setF] = useState<SiteSettingsT | null>(null);
  const [tab, setTab] = useState<LegalKey>("legalPrivacy");
  useEffect(() => {
    if (q.data && !f) setF(safeSettings(q.data.settings));
  }, [q.data]);

  const m = useMutation({
    mutationFn: async () => studioSaveSettings({ data: { token: await tok(), settings: f! } }),
    onSuccess: () => {
      toast.success("Legal pages saved. Visitors see the update immediately.");
      qc.invalidateQueries({ queryKey: ["studio"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  if (!f)
    return (
      <p className="text-sm text-muted-foreground">
        {q.isError ? "Could not load settings." : "Loading…"}
      </p>
    );
  const meta = LEGAL_META[tab];
  const currentValue = f[tab] || DEFAULT_LEGAL[tab];

  return (
    <div className="max-w-3xl space-y-4">
      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-2 font-bold">Contact & Copyright Email</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Shown on your legal pages for support and DMCA requests.
        </p>
        <input
          type="email"
          value={f.contactEmail}
          placeholder={DEFAULT_CONTACT_EMAIL}
          onChange={(e) => setF({ ...f, contactEmail: e.target.value })}
          className="h-9 w-full max-w-sm rounded-lg border bg-background px-3 text-sm"
        />
      </section>

      <section className="rounded-xl border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {LEGAL_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${tab === k ? "bg-primary text-primary-foreground" : "bg-secondary hover:bg-accent"}`}
              >
                {LEGAL_META[k].label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setF({ ...f, [tab]: DEFAULT_LEGAL[tab] });
                toast.info("Loaded recommended default. Click Save to publish.");
              }}
              className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:bg-secondary"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset default
            </button>
            <Link
              to={meta.path}
              target="_blank"
              className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:bg-secondary"
            >
              View page <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <p className="mb-2 text-xs text-muted-foreground">
          Use blank lines for paragraphs and start a line with <code>## </code> for section
          headings.
        </p>
        <textarea
          rows={16}
          value={currentValue}
          onChange={(e) => setF({ ...f, [tab]: e.target.value })}
          className="w-full rounded-lg border bg-background p-3 font-mono text-xs leading-relaxed"
        />

        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            disabled={m.isPending}
            onClick={() => m.mutate()}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {m.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save all legal pages
          </button>
        </div>
      </section>
    </div>
  );
}
