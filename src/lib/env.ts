// Public browser settings only (VITE_ values are shipped to every visitor; never put a secret here).
const raw = (import.meta.env["VITE_MEDIA_BASE"] as string | undefined)?.trim();

/** Where the published feed files and media live (static files behind the CDN). */
export const MEDIA_BASE = (raw || "https://media.loopgramchannel.com").replace(/\/+$/, "");

/** True only in the plain-file build for Cloudflare Pages, which has no server: owner pages
 *  (Studio, sign-in, settings) are switched off there and show "Page not found". */
export const STATIC_SITE = import.meta.env["VITE_STATIC_SITE"] === "1";

/** Mock mode: the data layer serves 60 made-up posts and requests nothing (for building pages offline). */
export const USE_MOCK = import.meta.env["VITE_USE_MOCK"] === "true";

/** Owner server address. Used only by the /admin page; visitor pages never request it. */
export const ADMIN_API_BASE = (
  (import.meta.env["VITE_ADMIN_API_BASE"] as string | undefined)?.trim() ||
  "https://admin-api.loopgramchannel.com"
).replace(/\/+$/, "");
