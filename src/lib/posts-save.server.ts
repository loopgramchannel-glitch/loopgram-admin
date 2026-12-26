import { postIsEmpty, type PostT } from "./posts";
import { writeCache } from "./posts.functions";

/** Shared trusted save: owner RPC and offline verification use identical durable/cache/search writes. */
export async function saveOwnerPost(
  p: PostT,
  me: { uid: string; email?: string | undefined },
  opts: { batch?: boolean } = {},
) {
  const { audit } = await import("./auth.server");
  const { d1, r2Probe } = await import("./backend.server");
  const { mediaKeyFromUrl, sniffMime, publishGate } = await import("./owner-content");
  const base = (process.env["R2_PUBLIC_URL"] ?? "").replace(/\/$/, "");
  if (p.hash) {
    // An encoded upload: its four files must be in storage with the right type and cache rule.
    const { headUploads, uploadProblem } = await import("./rendition-upload.server");
    const { renditionFiles } = await import("./upload-keys");
    const endpoint = (process.env["R2_ENDPOINT"] ?? "").replace(/\/$/, "");
    if (!base || !endpoint || !process.env["R2_BUCKET_NAME"] || !process.env["R2_ACCESS_KEY_ID"])
      throw new Error("503: Media bucket isn't set up.");
    let problem: string | null;
    try {
      problem = uploadProblem(
        renditionFiles(p.hash),
        await headUploads(
          {
            accessKeyId: process.env["R2_ACCESS_KEY_ID"],
            secretAccessKey: process.env["R2_SECRET_ACCESS_KEY"] ?? "",
            bucketUrl: `${endpoint}/${process.env["R2_BUCKET_NAME"]}`,
          },
          p.hash,
        ),
      );
    } catch {
      throw new Error("503: Couldn't check the uploaded video right now. Try again.");
    }
    if (problem) {
      await audit(me, "post.rejected", `post:${p.id}`, "denied");
      throw new Error(`400: ${problem}`);
    }
    // Owner tools show these; visitor pages pick the right size from the hash themselves.
    p = { ...p, videoUrl: `${base}/v/${p.hash}_720.mp4`, imageUrl: `${base}/t/${p.hash}.webp` };
  }
  if (postIsEmpty(p)) throw new Error("400: Write something or attach a video or picture.");
  const check = async (url: string, label: string) => {
    if (!url) return null;
    const key = mediaKeyFromUrl(url, base);
    if (!key) throw new Error(`400: The ${label} must be uploaded from Studio.`);
    let probe;
    try {
      probe = await r2Probe(key);
    } catch {
      throw new Error(`503: Couldn't check the ${label} right now. Try again.`);
    }
    return { exists: probe.exists, mime: probe.head ? sniffMime(probe.head) : null };
  };
  // Video: our own upload is checked in storage; a pasted platform link must be one we know how to play.
  const { parseVideoSource } = await import("./video-source");
  const src = p.videoUrl ? parseVideoSource(p.videoUrl, { uploadBase: base || undefined }) : null;
  if (src && src.provider === "unknown")
    throw new Error(
      "400: That video link isn't supported. Use YouTube, Vimeo, Dailymotion, Twitch, Streamable, Facebook or a direct .mp4 link.",
    );
  const videoCheck =
    !p.hash && (src?.provider === "loopgram" || (src && mediaKeyFromUrl(p.videoUrl, base)))
      ? await check(p.videoUrl, "video")
      : null;
  const gate = p.hash
    ? publishGate(p.published, null, null)
    : publishGate(p.published, videoCheck, await check(p.imageUrl, "picture"));
  if (gate.status === "REJECTED") {
    await audit(me, "post.rejected", `post:${p.id}`, "denied");
    const msg: Record<string, string> = {
      VIDEO_MISSING: "The video file isn't in storage yet — upload it again.",
      VIDEO_BAD_SIGNATURE: "That file isn't a real video (MP4, WebM or MOV).",
      IMAGE_MISSING: "The picture isn't in storage yet — upload it again.",
      IMAGE_BAD_SIGNATURE: "That file isn't a real picture (JPG, PNG or WebP).",
    };
    throw new Error(`400: ${msg[gate.reason ?? ""] ?? "This post couldn't be checked."}`);
  }
  // Permanent save first; only then refresh the cache. Same id = same item, so retries never duplicate.
  let changed = 0;
  try {
    const now = Date.now();
    // Out-of-order guard: an older, delayed save can never overwrite a newer one.
    const r = await d1(
      `INSERT INTO posts (id, status, body, created_at, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by
         WHERE posts.updated_at <= excluded.updated_at`,
      [p.id, gate.status, JSON.stringify(p), p.createdAt || now, now, me.uid],
    );
    changed = r.meta.changes ?? 1;
  } catch {
    throw new Error("502: Could not save (storage unavailable).");
  }
  if (changed === 0)
    throw new Error("409: A newer version of this post was saved. Reload and try again.");
  await writeCache();
  await audit(me, "post.save", `post:${p.id}`, "ok");
  const { purgePostPages } = await import("./cf-purge.server");
  await purgePostPages([p.id]);
  // Visitors read static files only, so the change reaches them once those files are rewritten.
  const { updateVisitorSite, databaseMeta } = await import("./static-publisher.server");
  if (opts.batch) {
    // One of many saves in a row (an account import): the visitor files are rewritten once when
    // the batch ends, not per video. The flag keeps "Rebuild all" on screen if that never happens.
    const { NEEDS_REBUILD_KEY } = await import("./publish-core");
    await (await databaseMeta()).set(NEEDS_REBUILD_KEY, "1").catch(() => undefined);
    return { ok: true, status: gate.status };
  }
  await updateVisitorSite(`save:${p.id}`);
  return { ok: true, status: gate.status };
}
