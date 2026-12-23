// Server functions for login + Studio. Every Studio function re-verifies the caller with requireOwner().
// Server-only modules are imported inside handlers so nothing secret reaches the browser bundle.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { AdSettings, ADS_OFF } from "./ad-config";
import { setResponseHeader } from "@tanstack/react-start/server";
import { EDGE_DATA_CACHE } from "./edge-cache";
import { MEDIA_LIMIT_DEFAULT, clampMediaLimit } from "./media-page";

/** Audit rows from D1; skips broken entries instead of failing the whole panel. */
export type AuditEntry = {
  at: number;
  uid?: string;
  email?: string | null;
  action?: string;
  target?: string;
  outcome?: string;
};

function parseAudit(r: unknown): AuditEntry[] {
  if (!Array.isArray(r)) return [];
  const out: AuditEntry[] = [];
  for (const x of r) {
    try {
      const v = JSON.parse(String(x));
      if (v && typeof v === "object") out.push(v as AuditEntry);
    } catch {
      /* skip */
    }
  }
  return out;
}

type IdtUser = {
  localId: string;
  email?: string;
  displayName?: string;
  disabled?: boolean;
  createdAt?: string;
  lastLoginAt?: string;
  customAttributes?: string;
};

const tok = z.object({ token: z.string().min(20).max(4096) });

export const SiteSettings = z.object({
  // Studio → Ads: switches, zones and spacing (see ad-config.ts). Off until the owner turns it on.
  ads: AdSettings.default(ADS_OFF),
  banner: z.string().trim().max(200).default(""),
  bannerOn: z.boolean().default(false),
  maintenance: z.boolean().default(false),
  // Studio → Explore: Top 10 picks (empty = automatic).
  topIds: z.array(z.string().max(64)).max(10).default([]),
  // Studio → Pages & Legal: owner-editable compliance pages (empty = built-in default).
  contactEmail: z.string().trim().max(120).default(""),
  legalPrivacy: z.string().max(20_000).default(""),
  legalTerms: z.string().max(20_000).default(""),
  legalAbout: z.string().max(20_000).default(""),
  legalDmca: z.string().max(20_000).default(""),
  legalContact: z.string().max(20_000).default(""),
});
export type SiteSettingsT = z.infer<typeof SiteSettings>;

async function readSettings(fresh = false): Promise<SiteSettingsT> {
  const { readSettingsRaw } = await import("./settings-store.server");
  const raw = await readSettingsRaw(fresh);
  try {
    return SiteSettings.parse(raw ? JSON.parse(raw) : {});
  } catch {
    return SiteSettings.parse({});
  }
}

async function owner(token: string) {
  const { requireOwner, AuthError } = await import("./auth.server");
  try {
    return await requireOwner(token);
  } catch (e) {
    if (e instanceof AuthError) throw new Error(`${e.status}: ${e.message}`);
    throw new Error("401: Could not verify session");
  }
}

/** Public: Firebase WEB config (public by Google's design) + public site settings. No secrets. */
export const getPublicConfig = createServerFn({ method: "GET" }).handler(async () => {
  try {
    setResponseHeader("cache-control", EDGE_DATA_CACHE);
  } catch {
    /* internal SSR call */
  }
  const e = (k: string) => process.env[k] ?? "";
  const { firebaseWebApiKey } = await import("./auth.server");
  const apiKey =
    (e("FIREBASE_API_KEY") || e("GOOGLE_API_KEY")).trim() ||
    (await firebaseWebApiKey().catch(() => ""));
  return {
    firebase: {
      apiKey,
      authDomain: e("FIREBASE_AUTH_DOMAIN"),
      projectId: e("FIREBASE_PROJECT_ID"),
      appId: e("FIREBASE_APP_ID"),
      messagingSenderId: e("FIREBASE_MESSAGING_SENDER_ID"),
      storageBucket: e("FIREBASE_STORAGE_BUCKET"),
    },
    settings: await readSettings(),
  };
});

/** Verified role of the signed-in caller (the only role source the UI trusts). */
export const whoami = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.parse(d))
  .handler(async ({ data }) => {
    const { verifyIdToken, AuthError } = await import("./auth.server");
    try {
      const v = await verifyIdToken(data.token);
      return { ok: true as const, role: v.role, email: v.email ?? null };
    } catch (e) {
      return { ok: false as const, status: e instanceof AuthError ? e.status : 401 };
    }
  });

type Key = { name: string; set: boolean; required: boolean };
type Check = {
  name: string;
  status: "ok" | "down" | "not_configured";
  ms?: number;
  note?: string;
  keys: Key[];
};
/** Every key the site uses, per service. Only names and "set / missing" ever leave the server — never values. */
export const SERVICE_KEYS: Record<string, { required: string[]; optional?: string[] }> = {
  "Firebase Authentication": {
    required: [
      "FIREBASE_PROJECT_ID",
      "FIREBASE_AUTH_DOMAIN",
      "FIREBASE_APP_ID",
      "FIREBASE_CLIENT_EMAIL",
      "FIREBASE_PRIVATE_KEY",
      "OWNER_UID",
    ],
    optional: [
      "FIREBASE_API_KEY",
      "FIREBASE_MESSAGING_SENDER_ID",
      "FIREBASE_STORAGE_BUCKET",
    ],
  },
  "Cloudflare D1 database": {
    required: [
      "CLOUDFLARE_ACCOUNT_ID",
      "CLOUDFLARE_D1_DATABASE_ID",
      "CLOUDFLARE_EMAIL",
      "CLOUDFLARE_GLOBAL_API_KEY",
    ],
  },
  "Cloudflare R2": {
    required: [
      "R2_ENDPOINT",
      "R2_BUCKET_NAME",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "R2_PUBLIC_URL",
    ],
  },
  "YouTube Data API v3": { required: [], optional: ["YOUTUBE_API_KEY"] },
  "Cloudflare account": { required: ["CLOUDFLARE_EMAIL", "CLOUDFLARE_GLOBAL_API_KEY"] },
};
const keysFor = (name: string): Key[] => {
  const k = SERVICE_KEYS[name] ?? { required: [] };
  return [
    ...k.required.map((n) => ({ name: n, set: !!process.env[n]?.trim(), required: true })),
    ...(k.optional ?? []).map((n) => ({
      name: n,
      set: !!(
        process.env[n]?.trim() ||
        (n === "YOUTUBE_API_KEY" && process.env["GOOGLE_API_KEY"]?.trim())
      ),
      required: false,
    })),
  ];
};
async function timed(name: string, fn: () => Promise<unknown>): Promise<Check> {
  const keys = keysFor(name);
  if (keys.some((k) => k.required && !k.set)) return { name, status: "not_configured", keys };
  const t = Date.now();
  try {
    await fn();
    return { name, status: "ok", ms: Date.now() - t, keys };
  } catch {
    return {
      name,
      status: "down",
      ms: Date.now() - t,
      note: "Check the service configuration and try again. Provider details are not displayed.",
      keys,
    };
  }
}

export const studioHealth = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.parse(d))
  .handler(async ({ data }) => {
    await owner(data.token);
    const b = await import("./backend.server");
    const checks = await Promise.all([
      timed("Firebase Authentication", async () => {
        const { idt } = await import("./auth.server");
        await idt("accounts:query", { returnUserInfo: false, limit: "1" });
      }),
      timed("Cloudflare D1 database", async () => {
        const r = await b.d1<{ n: number }>(
          "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('posts','site_settings')",
        );
        if (Number(r.results[0]?.n) !== 2)
          throw new Error("Some tables are missing — run db/schema.sql");
      }),
      timed("YouTube Data API v3", async () => {
        const key = process.env["YOUTUBE_API_KEY"] || process.env["GOOGLE_API_KEY"];
        if (!key) throw new Error("Set YOUTUBE_API_KEY");
        const r = await fetch(
          `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${key}`,
          { signal: AbortSignal.timeout(5000) },
        );
        if (!r.ok) throw new Error(`status ${r.status}`);
      }),
      timed("Cloudflare R2", () => listR2("", 1)),
      timed("Cloudflare account", async () => {
        const r = await fetch("https://api.cloudflare.com/client/v4/user", {
          headers: {
            "X-Auth-Email": process.env["CLOUDFLARE_EMAIL"]!,
            "X-Auth-Key": process.env["CLOUDFLARE_GLOBAL_API_KEY"]!,
          },
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) throw new Error(`status ${r.status}`);
      }),
    ]);
    return { checks, at: new Date().toISOString() };
  });

export const studioOverview = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.parse(d))
  .handler(async ({ data }) => {
    await owner(data.token);
    const { idt } = await import("./auth.server");
    const [accounts, audit] = await Promise.all([
      idt<{ recordsCount?: string }>("accounts:query", { returnUserInfo: false })
        .then((r) => Number(r.recordsCount ?? 0))
        .catch(() => null),
      import("./audit-store.server").then(m => m.readAudit(0, 10))
        .then((r) => parseAudit(r))
        .catch(() => []),
    ]);
    const { ownerAdKey } = await import("./ads.server");
    return { accounts, audit, settings: await readSettings(), adKey: await ownerAdKey().catch(() => "") };
  });

export const studioUsers = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    tok
      .extend({ pageToken: z.string().max(500).optional(), email: z.string().max(200).optional() })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { idt, audit } = await import("./auth.server");
    const ownerUid = process.env["OWNER_UID"];
    let users: IdtUser[] = [],
      next: string | null = null;
    if (data.email?.trim()) {
      const r = await idt<{ users?: IdtUser[] }>("accounts:lookup", {
        email: [data.email.trim().toLowerCase()],
      }).catch(() => ({ users: [] }));
      users = r.users ?? [];
    } else {
      const q = new URLSearchParams({ maxResults: "25" });
      if (data.pageToken) q.set("nextPageToken", data.pageToken);
      const r = await idt<{ users?: IdtUser[]; nextPageToken?: string }>(
        `accounts:batchGet?${q}`,
        undefined,
        "GET",
      );
      users = r.users ?? [];
      next = r.nextPageToken ?? null;
    }
    void audit(me, "users.view", data.email ? "lookup" : "list", "ok", { count: users.length });
    return {
      next,
      users: users.map((u) => {
        let role = "user";
        try {
          if (u.localId === ownerUid || JSON.parse(u.customAttributes ?? "{}").role === "owner")
            role = "owner";
        } catch {
          // Optional data: ignore.
        }
        return {
          uid: u.localId as string,
          email: (u.email ?? null) as string | null,
          name: (u.displayName ?? null) as string | null,
          disabled: !!u.disabled,
          createdAt: u.createdAt ? new Date(Number(u.createdAt)).toISOString() : null,
          lastLoginAt: u.lastLoginAt ? new Date(Number(u.lastLoginAt)).toISOString() : null,
          role,
        };
      }),
    };
  });

export const studioUserAction = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    tok
      .extend({
        uid: z.string().min(1).max(128),
        action: z.enum(["disable", "enable", "revoke", "delete"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { idt, audit } = await import("./auth.server");
    if (
      data.action !== "revoke" &&
      (data.uid === me.uid || data.uid === process.env["OWNER_UID"])
    ) {
      void audit(me, `user.${data.action}`, data.uid, "denied", {
        reason: "owner account protected",
      });
      throw new Error("403: The owner account can't be disabled here.");
    }
    if (data.action === "delete") {
      try {
        await idt("accounts:delete", { localId: data.uid });
      } catch {
        await audit(me, "user.delete", data.uid, "failed");
        throw new Error("502: Firebase rejected the delete. Try again.");
      }
      await audit(me, "user.delete", data.uid, "ok");
      return { ok: true };
    }
    const body =
      data.action === "revoke"
        ? { localId: data.uid, validSince: String(Math.floor(Date.now() / 1000)) }
        : { localId: data.uid, disableUser: data.action === "disable" };
    try {
      await idt("accounts:update", body);
      await audit(me, `user.${data.action}`, data.uid, "ok");
      return { ok: true };
    } catch (e) {
      await audit(me, `user.${data.action}`, data.uid, "failed");
      throw new Error("502: Firebase rejected the change. Try again.");
    }
  });

/** Owner logout: revokes refresh tokens so the old session can't reach Studio again. */
export const studioLogout = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.parse(d))
  .handler(async ({ data }) => {
    const { verifyIdToken, idt, audit } = await import("./auth.server");
    const v = await verifyIdToken(data.token).catch(() => null);
    if (!v || v.role !== "owner") return { ok: true };
    await idt("accounts:update", {
      localId: v.uid,
      validSince: String(Math.floor(Date.now() / 1000)),
    }).catch(() => {});
    await audit(v, "studio.logout", "session", "ok");
    return { ok: true };
  });

export const studioSaveSettings = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.extend({ settings: SiteSettings }).parse(d))
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { writeSettingsRaw } = await import("./settings-store.server");
    const { audit } = await import("./auth.server");
    const before = await readSettings(true);
    const { ok } = await writeSettingsRaw(JSON.stringify(data.settings));
    await audit(me, "settings.update", "site", ok ? "ok" : "failed", {
      before,
      after: data.settings,
    }).catch(() => {});
    if (!ok) throw new Error("502: Could not save settings (storage unavailable).");
    // Visitors read the ad switches from one small file on the media address.
    const { publishAdFile } = await import("./ads.server");
    const live = await publishAdFile(data.settings.ads).catch(() => false);
    if (!live) throw new Error("502: Saved, but the ad switches could not be sent to the visitor site. Try again.");
    return { ok: true };
  });

export const studioAudit = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    tok.extend({ page: z.number().int().min(0).max(200).default(0) }).parse(d),
  )
  .handler(async ({ data }) => {
    await owner(data.token);
    const { readAudit } = await import("./audit-store.server");
    const r = await readAudit(data.page, 50);
    return { entries: parseAudit(r), page: data.page };
  });

async function listR2(cursor: string, max = 50) {
  const { AwsClient } = await import("aws4fetch");
  const c = new AwsClient({
    accessKeyId: process.env["R2_ACCESS_KEY_ID"]!,
    secretAccessKey: process.env["R2_SECRET_ACCESS_KEY"]!,
    service: "s3",
    region: "auto",
  });
  const q = new URLSearchParams({ "list-type": "2", "max-keys": String(max) });
  if (cursor) q.set("continuation-token", cursor);
  const r = await c.fetch(
    `${process.env["R2_ENDPOINT"]!.replace(/\/$/, "")}/${process.env["R2_BUCKET_NAME"]}?${q}`,
    { signal: AbortSignal.timeout(6000) },
  );
  const xml = await r.text();
  if (!r.ok) throw new Error(`R2 ${r.status}`);
  const tag = (s: string, t: string) => s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1] ?? "";
  const items = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map((m) => ({
    key: tag(m[1]!, "Key"),
    size: Number(tag(m[1]!, "Size")),
    modified: tag(m[1]!, "LastModified"),
  }));
  return { items, next: tag(xml, "NextContinuationToken") || null };
}

export const studioMedia = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    tok
      .extend({
        cursor: z.string().max(1000).default(""),
        limit: z.number().default(MEDIA_LIMIT_DEFAULT).transform(clampMediaLimit),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await owner(data.token);
    try {
      const r = await listR2(data.cursor, data.limit);
      return { ...r, publicUrl: process.env["R2_PUBLIC_URL"] ?? null };
    } catch {
      throw new Error("502: Could not list R2 files.");
    }
  });

/** Owner-only audience snapshot from Firebase sign-ins. */
export const studioMoney = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.parse(d))
  .handler(async ({ data }) => {
    await owner(data.token);
    const users = await (async () => {
      const { idt } = await import("./auth.server");
      const r = await idt<{ users?: IdtUser[] }>(
        "accounts:batchGet?maxResults=1000",
        undefined,
        "GET",
      );
      const now = Date.now();
      const list = r.users ?? [];
      const within = (d: number) =>
        list.filter((u) => Number(u.lastLoginAt ?? 0) > now - d * 864e5).length;
      return { total: list.length, day: within(1), week: within(7), month: within(30) };
    })().catch(() => null);
    return { users };
  });
