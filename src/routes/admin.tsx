import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { AdminPanel } from "@/components/AdminPanel";
import { PageNotFound } from "@/components/PageNotFound";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { authErrorMessage, validateCredentials } from "@/lib/auth";
import { STATIC_SITE } from "@/lib/env";

// The owner's admin page. Sign-in code loads only here and on the other owner pages; every
// action behind it is checked again on the server (owner account only).
export const Route = createFileRoute("/admin")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Admin — LoopgramChannel" },
      { name: "description", content: "LoopgramChannel owner admin: upload, manage and publish videos." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Admin — LoopgramChannel" },
      { property: "og:description", content: "LoopgramChannel owner admin." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OwnerOnly,
  errorComponent: RouteErrorBoundary,
});

/** The plain-file visitor site has no server, so this owner page does not exist there. */
function OwnerOnly() {
  return STATIC_SITE ? <PageNotFound /> : <AdminPage />;
}

function AdminPage() {
  const auth = useAuth();
  if (!auth.ready)
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  if (!auth.user) return <SignIn />;
  if (auth.role !== "owner")
    return (
      <div className="mx-auto max-w-sm px-4 py-16 text-center">
        <h1 className="text-xl font-bold">Not allowed</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This page is only for the channel owner.
        </p>
        <Button className="mt-6" variant="outline" onClick={() => void auth.signOut()}>
          Sign out
        </Button>
      </div>
    );
  return <AdminPanel />;
}

function SignIn() {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="text-2xl font-black tracking-tight">Admin sign in</h1>
      <p className="mt-1 text-sm text-muted-foreground">For the channel owner only.</p>
      <form
        className="mt-6 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const problem = validateCredentials(email, password);
          if (problem) {
            setError(problem);
            return;
          }
          setBusy(true);
          setError(null);
          try {
            await auth.signIn(email, password);
          } catch (err) {
            setError(authErrorMessage((err as { code?: string } | null)?.code));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="admin-email">Email</Label>
          <Input
            id="admin-email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="admin-password">Password</Label>
          <Input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Sign in
        </Button>
      </form>
    </div>
  );
}
