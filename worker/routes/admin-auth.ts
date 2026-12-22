// Owner check: the request must carry a Firebase sign-in token signed by Google, issued for this
// Firebase project, and belonging to the one owner account. Nothing from the browser is trusted.
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import type { Env } from "../env";
import { HttpError } from "../http";

export const GOOGLE_KEYS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
export type KeyLoader = () => Promise<JSONWebKeySet>;

type EdgeCache = { match(r: Request): Promise<Response | undefined>; put(r: Request, s: Response): Promise<void> };

/** Google's public signing keys, kept for an hour in Cloudflare's cache (no memory between requests). */
export async function googleKeys(): Promise<JSONWebKeySet> {
  const cache = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;
  const request = new Request(GOOGLE_KEYS_URL);
  let response = cache ? await cache.match(request).catch(() => undefined) : undefined;
  if (!response) {
    response = await fetch(GOOGLE_KEYS_URL, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new HttpError(503, "Sign-in keys are unavailable. Try again.");
    if (cache) {
      const copy = new Response(await response.clone().text(), {
        headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
      });
      await cache.put(request, copy).catch(() => undefined);
    }
  }
  return (await response.json()) as JSONWebKeySet;
}

export type Owner = { uid: string };

/** 401 when the token is missing or not valid, 403 when it belongs to anyone but the owner. */
export async function requireOwner(
  request: Request,
  env: Env,
  loadKeys: KeyLoader = googleKeys,
): Promise<Owner> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(header)?.[1];
  if (!token) throw new HttpError(401, "Not signed in.");
  let uid = "";
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(await loadKeys()), {
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
      algorithms: ["RS256"],
    });
    uid = typeof payload.sub === "string" ? payload.sub : "";
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(401, "Session expired. Sign in again.");
  }
  if (!uid) throw new HttpError(401, "Session expired. Sign in again.");
  if (uid !== env.OWNER_UID) throw new HttpError(403, "Not allowed.");
  return { uid };
}
