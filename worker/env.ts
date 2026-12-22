// What Cloudflare hands the owner Worker. Exactly three bindings (database, media bucket,
// rate limiter) plus text settings. The small interfaces below describe only the calls this
// Worker makes, so tests can stand in for the real services.
export interface D1Result {
  results: Record<string, unknown>[];
  meta?: { changes?: number };
}
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  all(): Promise<D1Result>;
  run(): Promise<D1Result>;
}
export interface D1Like {
  prepare(sql: string): D1Statement;
}

export interface R2Head {
  size: number;
  httpMetadata?: { contentType?: string; cacheControl?: string };
}
export interface R2Like {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  head(key: string): Promise<R2Head | null>;
  put(
    key: string,
    body: string,
    options: { httpMetadata: { contentType: string; cacheControl: string } },
  ): Promise<unknown>;
  delete(key: string | string[]): Promise<unknown>;
  list(options: {
    prefix: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}

export interface RateLimitLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export type Env = {
  DB: D1Like;
  MEDIA: R2Like;
  RATE_LIMIT: RateLimitLike;
  /** Secrets (wrangler secret put). */
  OWNER_UID: string;
  FIREBASE_PROJECT_ID: string;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET: string;
  /** Optional: clearing removed files from Cloudflare's cache (token limited to Cache Purge). */
  CF_ZONE_ID?: string;
  CF_API_TOKEN?: string;
  /** Plain settings (wrangler.toml [vars]). */
  MEDIA_BASE?: string;
  ADMIN_ORIGIN?: string;
};

export const REQUIRED_BINDINGS = ["DB", "MEDIA", "RATE_LIMIT"] as const;
export const REQUIRED_SECRETS = [
  "OWNER_UID",
  "FIREBASE_PROJECT_ID",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
] as const;

/** Names (never values) of anything this Worker needs and does not have. */
export function missingConfig(env: Partial<Record<string, unknown>> | null | undefined): string[] {
  const e = env ?? {};
  return [
    ...REQUIRED_BINDINGS.filter((name) => !e[name] || typeof e[name] !== "object"),
    ...REQUIRED_SECRETS.filter((name) => typeof e[name] !== "string" || !e[name]),
  ];
}

export const mediaBase = (env: Env) =>
  (env.MEDIA_BASE || "https://media.loopgramchannel.com").replace(/\/+$/, "");

/** Runs one statement and returns its rows. */
export async function query(
  db: D1Like,
  sql: string,
  params: (string | number | null)[] = [],
): Promise<D1Result> {
  const statement = params.length ? db.prepare(sql).bind(...params) : db.prepare(sql);
  return /^\s*select/i.test(sql) ? statement.all() : statement.run();
}
