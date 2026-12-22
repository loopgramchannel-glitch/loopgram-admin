// LoopgramChannel owner Worker. Used by one person (the owner) from the admin page; visitor
// pages never call it. Only /api/admin/* exists here: every other address answers 404 JSON.
// Bindings: DB (D1), MEDIA (R2), RATE_LIMIT. Nothing else.
import { missingConfig, type Env } from "./env";
import { HttpError, json, readJson } from "./http";
import { requireOwner, type KeyLoader } from "./routes/admin-auth";
import { deletePost, listPosts, savePost, setFeatured, setHidden } from "./routes/admin-posts";
import { needsRebuild, publishFeed, type PublishAnswer } from "./routes/admin-publish";
import { uploadUrls } from "./routes/admin-upload";

export const PREFIX = "/api/admin/";
export type Deps = { loadKeys?: KeyLoader; now?: () => number };

function cors(request: Request, env: Partial<Env>): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  const allowed = (env.ADMIN_ORIGIN ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

const publishStatus = (answer: PublishAnswer) => (answer.ok ? 200 : 500);

async function route(request: Request, env: Env, deps: Deps): Promise<Response> {
  const path = new URL(request.url).pathname.slice(PREFIX.length).replace(/\/+$/, "");
  const method = request.method;
  const owner = await requireOwner(request, env, deps.loadKeys);
  const now = deps.now?.() ?? Date.now();
  const at = { now: new Date(now) };

  if (method === "GET" && path === "session")
    return json({ ok: true, uid: owner.uid, needsRebuild: await needsRebuild(env) });
  if (method === "GET" && path === "posts")
    return json({ ok: true, posts: await listPosts(env), needsRebuild: await needsRebuild(env) });
  if (method !== "POST") throw new HttpError(404, "Not found.");

  const body = await readJson(request);
  switch (path) {
    case "upload-url":
      return json({ ok: true, files: await uploadUrls(env, body) });
    case "posts": {
      const saved = await savePost(env, owner.uid, body, now);
      if (saved.duplicate) return json({ ok: true, ...saved });
      const publish = await publishFeed(env, at);
      return json({ ...saved, ...publish }, publishStatus(publish));
    }
    case "posts/hide": {
      const post = await setHidden(env, owner.uid, body, now);
      const publish = await publishFeed(env, at);
      return json({ id: post.id, hidden: !post.published, ...publish }, publishStatus(publish));
    }
    case "posts/feature": {
      const post = await setFeatured(env, owner.uid, body, now);
      const publish = await publishFeed(env, at);
      return json({ id: post.id, featured: post.pinned, ...publish }, publishStatus(publish));
    }
    case "posts/delete": {
      const removed = await deletePost(env, body);
      const publish = await publishFeed(env, { ...at, alsoPurge: removed.files });
      return json({ ...removed, ...publish }, publishStatus(publish));
    }
    case "publish": {
      const publish = await publishFeed(env, { ...at, full: body["full"] === true });
      return json(publish, publishStatus(publish));
    }
    default:
      throw new HttpError(404, "Not found.");
  }
}

/** Never throws: every failure becomes { ok: false, error } with a proper status. */
export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  let headers: Record<string, string> = {};
  try {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return json({ ok: false, error: "Not found." }, 404);
    headers = cors(request, env ?? {});
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

    const missing = missingConfig(env as unknown as Record<string, unknown>);
    if (missing.length)
      return json({ ok: false, error: `Worker is not set up. Missing: ${missing.join(", ")}` }, 500, headers);

    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const { success } = await env.RATE_LIMIT.limit({ key: ip });
    if (!success) return json({ ok: false, error: "Too many requests. Wait a minute." }, 429, headers);

    const response = await route(request, env, deps);
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
    return response;
  } catch (e) {
    if (e instanceof HttpError) return json({ ok: false, error: e.message }, e.status, headers);
    // The cause is logged by name only: no token, key or request body is ever written to a log.
    console.error(JSON.stringify({ level: "error", event: "admin.unhandled", name: e instanceof Error ? e.name : "unknown" }));
    return json({ ok: false, error: "Something went wrong." }, 500, headers);
  }
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
};
