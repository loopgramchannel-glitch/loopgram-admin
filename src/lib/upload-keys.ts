// Browser-safe rules for where Studio uploads land in the owner's R2 bucket.
import { z } from "zod";

export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_VIDEO_BYTES = 5 * 1024 ** 3; // R2 single-upload limit (5 GB)
export const MAX_IMAGE_BYTES = 15 * 1024 ** 2;

export const UploadTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("original-video") }),
  z.object({ kind: z.literal("image") }),
]);
export type UploadTargetT = z.infer<typeof UploadTarget>;

const EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Returns the bucket key for an upload, or an error message when the file isn't allowed there. */
export function uploadKey(
  t: UploadTargetT,
  contentType: string,
  size: number,
  rand: string,
): { key: string } | { error: string } {
  const isVideo = (VIDEO_TYPES as readonly string[]).includes(contentType);
  const isImage = (IMAGE_TYPES as readonly string[]).includes(contentType);
  if (t.kind === "image") {
    if (!isImage) return { error: "Pictures must be JPG, PNG or WebP." };
    if (size > MAX_IMAGE_BYTES) return { error: "Pictures must be under 15 MB." };
    return { key: `media/images/${rand}.${EXT[contentType]}` };
  }
  if (!isVideo) return { error: "Videos must be MP4, WebM or MOV." };
  if (size > MAX_VIDEO_BYTES) return { error: "Videos must be under 5 GB." };
  return { key: `media/originals/${rand}.${EXT[contentType]}` };
}

/** Only owner-uploaded files can be deleted: anything inside media/, or the four files of an encoded video. */
export const isDeletableKey = (k: string) =>
  !k.includes("..") &&
  (/^media\/[A-Za-z0-9/_.-]{1,400}$/.test(k) ||
    /^v\/[a-f0-9]{16,64}_(360|540|720)\.mp4$/.test(k) ||
    /^t\/[a-f0-9]{16,64}\.webp$/.test(k));

/** Sizes every Studio-encoded video is stored in (the number is the short side in pixels). */
export const RENDITIONS = [360, 540, 720] as const;
export type RenditionFile = { name: string; key: string; contentType: string };
export const CONTENT_HASH = /^[a-f0-9]{16,64}$/;
/**
 * The four files of one encoded upload, at the addresses visitor pages read:
 * v/<hash>_360|540|720.mp4 and the poster t/<hash>.webp. Empty for anything that is not a content hash.
 */
export function renditionFiles(hash: string): RenditionFile[] {
  if (!CONTENT_HASH.test(hash)) return [];
  return [
    ...RENDITIONS.map((size) => ({
      name: String(size),
      key: `v/${hash}_${size}.mp4`,
      contentType: "video/mp4",
    })),
    { name: "poster", key: `t/${hash}.webp`, contentType: "image/webp" },
  ];
}
