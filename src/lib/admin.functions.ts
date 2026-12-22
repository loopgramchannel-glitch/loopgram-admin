// Owner-only actions for the /admin page (requireOwner on every call): upload links for an
// encoded video's four files, and publishing the visitor files on demand.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CONTENT_HASH } from "./upload-keys";

const tok = z.object({ token: z.string().min(20).max(4096) });

async function owner(token: string) {
  const { requireOwner, AuthError } = await import("./auth.server");
  try {
    return await requireOwner(token);
  } catch (e) {
    if (e instanceof AuthError) throw new Error(`${e.status}: ${e.message}`);
    throw new Error("401: Could not verify session");
  }
}

/** Four 15-minute links; the browser sends the encoded files straight to storage with them. */
export const adminUploadUrls = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.extend({ hash: z.string().regex(CONTENT_HASH) }).parse(d))
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const endpoint = (process.env["R2_ENDPOINT"] ?? "").replace(/\/$/, "");
    const bucket = process.env["R2_BUCKET_NAME"] ?? "";
    const accessKeyId = process.env["R2_ACCESS_KEY_ID"] ?? "";
    const secretAccessKey = process.env["R2_SECRET_ACCESS_KEY"] ?? "";
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey)
      throw new Error("503: Media bucket isn't set up.");
    const { signUploadLinks } = await import("./rendition-upload.server");
    const files = await signUploadLinks(
      { accessKeyId, secretAccessKey, bucketUrl: `${endpoint}/${bucket}` },
      data.hash,
    );
    const { audit } = await import("./auth.server");
    void audit(me, "media.upload.start", `v/${data.hash}`, "ok", { files: files.length });
    return { files };
  });

/** "Publish Feed": rewrites the visitor files from the database and clears Cloudflare's cache
 *  for what changed. `full` rewrites every file ("Rebuild all"). */
export const adminPublishFeed = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.extend({ full: z.boolean().default(false) }).parse(d))
  .handler(async ({ data }) => {
    const me = await owner(data.token);
    const { updateVisitorSite } = await import("./static-publisher.server");
    const result = await updateVisitorSite(data.full ? "admin:rebuild" : "admin:publish", {
      full: data.full,
    });
    const { audit } = await import("./auth.server");
    await audit(me, data.full ? "site.rebuild" : "site.publish", "feed", result.ok ? "ok" : "failed");
    if (!result.ok)
      return { ok: false as const, reason: result.reason };
    return {
      ok: true as const,
      version: result.v,
      posts: result.posts,
      written: result.written,
      removed: result.removed,
      failed: result.failed,
      purged: result.purged,
      rebuild: result.rebuild,
    };
  });

/** True when the last publish failed after the database changed: the page shows "Rebuild all". */
export const adminStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => tok.parse(d))
  .handler(async ({ data }) => {
    await owner(data.token);
    const { needsRebuild } = await import("./static-publisher.server");
    return { needsRebuild: await needsRebuild() };
  });
