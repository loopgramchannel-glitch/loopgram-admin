// Page sizes offered in Studio's media manager. Cloudflare R2 lists at most 1000 keys per request,
// so "select all" can only ever cover what one page loads; the clamp keeps any requested limit safe.
export const MEDIA_PAGE_SIZES = [50, 100, 250, 500, 1000] as const;
export const MEDIA_LIMIT_MIN = 10;
export const MEDIA_LIMIT_MAX = 1000;
export const MEDIA_LIMIT_DEFAULT = 250;

export function clampMediaLimit(n: number): number {
  if (!Number.isFinite(n)) return MEDIA_LIMIT_DEFAULT;
  return Math.min(MEDIA_LIMIT_MAX, Math.max(MEDIA_LIMIT_MIN, Math.floor(n)));
}
