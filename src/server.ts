import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { readEnv, syncWorkerEnv } from "./lib/worker-env";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Visitor pages are static shells that read feed files from the media CDN, so this entry does
// no caching or data work for them: it only serves the owner's Studio and sign-in.
// Firebase sign-in pages served from our own domain (see auth-domain.ts).
async function proxyFirebaseAuth(request: Request, env: unknown): Promise<Response> {
  const e = env as Record<string, string | undefined> | undefined;
  const target = (e?.["FIREBASE_AUTH_DOMAIN"] || readEnv("FIREBASE_AUTH_DOMAIN")).trim();
  if (!target) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("cookie");
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return fetch(`https://${target}${url.pathname}${url.search}`, {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    redirect: "manual",
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      syncWorkerEnv(env);
      const { isFirebaseAuthPath } = await import("./lib/auth-domain");
      if (isFirebaseAuthPath(new URL(request.url).pathname))
        return await proxyFirebaseAuth(request, env);
      const db = (env as { DB?: unknown } | undefined)?.DB;
      if (db) {
        const { setNativeD1 } = await import("./lib/backend.server");
        setNativeD1(db);
      }
      const handler = await getServerEntry();
      return await normalizeCatastrophicSsrResponse(await handler.fetch(request, env, ctx));
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "worker_request_failed",
          path: new URL(request.url).pathname,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
