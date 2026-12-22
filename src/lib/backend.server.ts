// Server-only clients: Cloudflare D1 and R2. Env read per call (Workers).
import { AwsClient } from "aws4fetch";
import { readEnv } from "./worker-env";

const env = readEnv;

// ---------- Cloudflare D1 (permanent database, HTTP API) ----------
export type D1Stmt = { sql: string; params?: (string | number | null)[] };
export type D1Result<T = Record<string, unknown>> = {
  results: T[];
  meta: { changes?: number; rows_read?: number };
};
// Native D1 binding (env.DB), captured per request in src/server.ts. In-process, no API rate limit.
type NativeStmt = {
  bind: (...a: unknown[]) => NativeStmt;
  all: () => Promise<{ results: unknown[]; meta: Record<string, number> }>;
};
type NativeD1 = {
  prepare: (sql: string) => NativeStmt;
  batch: (s: NativeStmt[]) => Promise<{ results: unknown[]; meta: Record<string, number> }[]>;
};
let nativeDb: NativeD1 | null = null;
export function setNativeD1(db: unknown): void {
  const d = db as NativeD1 | undefined;
  if (d && typeof d.prepare === "function" && typeof d.batch === "function") nativeDb = d;
}
export function d1Configured(): boolean {
  return (
    !!nativeDb ||
    !!(
      env("CLOUDFLARE_ACCOUNT_ID") &&
      env("CLOUDFLARE_D1_DATABASE_ID") &&
      (env("CLOUDFLARE_D1_TOKEN") || (env("CLOUDFLARE_GLOBAL_API_KEY") && env("CLOUDFLARE_EMAIL")))
    )
  );
}
function d1AuthHeaders(): Record<string, string> {
  const gk = env("CLOUDFLARE_GLOBAL_API_KEY"),
    em = env("CLOUDFLARE_EMAIL");
  if (gk && em) return { "X-Auth-Email": em, "X-Auth-Key": gk, "Content-Type": "application/json" };
  return {
    Authorization: `Bearer ${env("CLOUDFLARE_D1_TOKEN")}`,
    "Content-Type": "application/json",
  };
}
/** Runs statements in one round trip. Several statements run as one transaction (all or nothing). */
export async function d1Batch(stmts: D1Stmt[]): Promise<D1Result[]> {
  if (nativeDb) {
    const db = nativeDb;
    const prepared = stmts.map((s) => db.prepare(s.sql).bind(...(s.params ?? [])));
    const out = prepared.length === 1 ? [await prepared[0]!.all()] : await db.batch(prepared);
    return out.map((r) => ({
      results: r.results as Record<string, unknown>[],
      meta: r.meta ?? {},
    }));
  }
  if (!d1Configured())
    throw new Error(
      "D1 not configured (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_D1_DATABASE_ID / CLOUDFLARE_D1_TOKEN)",
    );
  const url = `https://api.cloudflare.com/client/v4/accounts/${env("CLOUDFLARE_ACCOUNT_ID")}/d1/database/${env("CLOUDFLARE_D1_DATABASE_ID")}/query`;
  const body =
    stmts.length === 1
      ? { sql: stmts[0]!.sql, params: stmts[0]!.params ?? [] }
      : { batch: stmts.map((s) => ({ sql: s.sql, params: s.params ?? [] })) };
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(6000),
        headers: d1AuthHeaders(),
        body: JSON.stringify(body),
      });
      const t = await r.text();
      if (r.ok) {
        const j = JSON.parse(t) as {
          success: boolean;
          result: D1Result[];
          errors?: { message: string }[];
        };
        if (j.success) return j.result;
        throw new Error(`D1 error: ${j.errors?.[0]?.message ?? "unknown"}`);
      }
      last = `D1 ${r.status}: ${t.slice(0, 300)}`;
      if (r.status < 500 && r.status !== 429) break; // permanent (bad SQL, constraint, permission)
    } catch (e) {
      last = String(e);
      if (/D1 error/.test(last)) break;
    }
    await new Promise((res) => setTimeout(res, 150 * 2 ** attempt));
  }
  throw new Error(last);
}
export async function d1<T = Record<string, unknown>>(
  sql: string,
  params: (string | number | null)[] = [],
): Promise<D1Result<T>> {
  return (await d1Batch([{ sql, params }]))[0] as D1Result<T>;
}
// ---------- R2 ----------
function r2() {
  return new AwsClient({
    accessKeyId: env("R2_ACCESS_KEY_ID"),
    secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
    region: "auto",
    service: "s3",
  });
}
/** Checks an owner file in R2: does it exist, and what do its first bytes say it is. */
export async function r2Probe(key: string): Promise<{ exists: boolean; head: Uint8Array | null }> {
  const url = `${env("R2_ENDPOINT").replace(/\/$/, "")}/${env("R2_BUCKET_NAME")}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const r = await r2().fetch(url, {
    headers: { Range: "bytes=0-63" },
    signal: AbortSignal.timeout(5000),
  });
  if (r.status === 404) return { exists: false, head: null };
  if (!r.ok && r.status !== 206) throw new Error(`R2 probe ${r.status}`);
  return { exists: true, head: new Uint8Array(await r.arrayBuffer()) };
}
