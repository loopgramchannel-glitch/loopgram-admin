import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Activity, RefreshCw } from "lucide-react";
import { Button } from "./ui/button";
import { useAuth } from "@/hooks/useAuth";
import { studioHealth } from "@/lib/studio.functions";

export function StudioHealthSummary() {
  const { getToken } = useAuth();
  const check = useServerFn(studioHealth);
  const q = useQuery({
    queryKey: ["studio", "health"],
    queryFn: async () => {
      const token = await getToken();
      if (!token) throw new Error("Sign in to check health.");
      return check({ data: { token } });
    },
    staleTime: 60000,
  });
  const working = q.data?.checks.filter((c) => c.status === "ok").length ?? 0;
  const total = q.data?.checks.length ?? 0;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b pb-4">
      <Activity className="size-5 text-primary" />
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">System health</h2>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {q.isPending
            ? "Checking services…"
            : q.isError
              ? "Health check unavailable"
              : `${working} of ${total} services working${working < total ? " · Attention needed" : ""}`}
        </p>
      </div>
      <Button
        variant="outline"
        size="icon"
        aria-label="Refresh system health"
        disabled={q.isFetching}
        onClick={() => void q.refetch()}
      >
        <RefreshCw className={q.isFetching ? "animate-spin" : ""} />
      </Button>
      <Button asChild variant="outline" size="sm">
        <Link to="/studio" search={{ s: "health" }}>
          View checks
        </Link>
      </Button>
    </div>
  );
}
