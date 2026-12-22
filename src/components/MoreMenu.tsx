// Shared top-bar menu: privacy and legal links for everyone, account links only once signed in.
// Visitors have no accounts, so they are never shown a sign-in or account link.
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Check,
  Copy,
  FileText,
  Info,
  Mail,
  MoreVertical,
  Shield,
  Scale,
  Settings,
  UserCircle2,
  LayoutDashboard,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { DEFAULT_CONTACT_EMAIL, LEGAL_KEYS, LEGAL_META, type LegalKey } from "@/lib/legal";

const ICONS: Record<LegalKey, typeof Info> = {
  legalAbout: Info,
  legalPrivacy: Shield,
  legalTerms: FileText,
  legalDmca: Scale,
  legalContact: Mail,
};

export function MoreMenu() {
  const { settings, ready, user, role } = useAuth();
  const email = settings?.contactEmail?.trim() || DEFAULT_CONTACT_EMAIL;
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const label = user ? "Account settings and more" : "More";

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div ref={box} className="relative shrink-0">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        title="More"
        className="inline-flex shrink-0 items-center rounded-full p-1.5 hover:bg-accent sm:p-2"
      >
        <MoreVertical className="h-5 w-5 shrink-0" />
      </Button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-5rem)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border bg-card p-2 text-card-foreground shadow-xl"
        >
          {user && (
            <div className="flex min-w-0 items-center gap-2.5 border-b px-3 py-3">
              <UserCircle2 className="h-7 w-7 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="break-all text-sm font-medium">{user.email ?? "Signed in"}</p>
                {ready && <p className="text-xs text-muted-foreground">{role === "owner" ? "Owner" : "Member"}</p>}
              </div>
            </div>
          )}
          <div className="space-y-0.5 py-2">
            {user && <Button asChild variant="ghost" className="w-full justify-start">
              <Link to="/settings" role="menuitem" onClick={() => setOpen(false)}><Settings /><span>Account settings</span></Link>
            </Button>}
            {ready && user && role === "owner" && <Button asChild variant="ghost" className="w-full justify-start">
              <Link to="/studio" role="menuitem" onClick={() => setOpen(false)}><LayoutDashboard /><span>Creator Studio</span></Link>
            </Button>}
          </div>
          <hr className="mb-2 border-border" />
          <div className="space-y-0.5">
            {LEGAL_KEYS.map((k) => {
              const Icon = ICONS[k];
              return (
                <Link
                  key={k}
                  to={LEGAL_META[k].path}
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium hover:bg-secondary"
                >
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span>{LEGAL_META[k].label}</span>
                </Link>
              );
            })}
          </div>
          <hr className="my-2 border-border" />
          <div className="px-2 pb-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Contact email
            </p>
            <p className="mt-1 break-all rounded-lg bg-secondary px-2.5 py-1.5 text-xs font-medium">
              {email}
            </p>
            <div className="mt-2 flex gap-2">
              <Button asChild size="sm" className="min-w-0 flex-1"><a
                href={`mailto:${email}`}
                onClick={() => setOpen(false)}
              >
                <Mail className="h-3.5 w-3.5" />
                Email us
              </a></Button>
              <Button size="sm" variant="secondary"
                onClick={copy}
                className="min-w-0 flex-1"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <p className="mt-2 px-2 text-[11px] text-muted-foreground">© 2026 LoopgramChannel</p>
        </div>
      )}
    </div>
  );
}
