// Site settings store: Cloudflare D1 only (table site_settings, key 'SITE').
// A short per-isolate memo keeps repeated Studio reads off the database.
const MEMO_MS = 15_000;
let memo: { raw: string | null; exp: number } | null = null;

/** Raw JSON string of the saved settings, or null when nothing is saved or the database is down. */
export async function readSettingsRaw(fresh = false): Promise<string | null> {
  if (!fresh && memo && memo.exp > Date.now()) return memo.raw;
  let raw: string | null = null;
  try {
    const { d1 } = await import("./backend.server");
    const r = await d1<{ data: string }>("SELECT data FROM site_settings WHERE key = 'SITE'");
    raw = r.results[0]?.data ?? null;
  } catch {
    raw = null;
  }
  memo = { raw, exp: Date.now() + MEMO_MS };
  return raw;
}

/** Saves the settings. ok = the database accepted the write. */
export async function writeSettingsRaw(json: string): Promise<{ ok: boolean }> {
  const { d1 } = await import("./backend.server");
  const stamped = JSON.stringify({ ...JSON.parse(json), _savedAt: Date.now() });
  const ok = await d1(
    "INSERT INTO site_settings (key, data, updated_at) VALUES ('SITE', ?1, ?2) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
    [stamped, Date.now()],
  )
    .then(() => true)
    .catch(() => false);
  if (ok) memo = { raw: stamped, exp: Date.now() + MEMO_MS };
  return { ok };
}
