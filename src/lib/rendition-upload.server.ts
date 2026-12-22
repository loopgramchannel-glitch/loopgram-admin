// Server-only: upload links and storage checks for the four files of one encoded video
// (v/<hash>_360|540|720.mp4 and t/<hash>.webp). Shared by the admin page's server functions and
// the standalone owner Worker, so both sign and check uploads the same way.
import { AwsClient } from "aws4fetch";
import { CACHE_FOREVER } from "./static-feed";
import { renditionFiles, type RenditionFile } from "./upload-keys";

export const UPLOAD_LINK_SECONDS = 900;

export type UploadLink = {
  name: string;
  key: string;
  url: string;
  /** Send exactly these headers with the upload: they are part of the link's signature. */
  headers: { "Content-Type": string; "Cache-Control": string };
};
export type BucketAccess = { accessKeyId: string; secretAccessKey: string; bucketUrl: string };

/** One 15-minute upload link per file. Empty when `hash` is not a content hash. */
export async function signUploadLinks(access: BucketAccess, hash: string): Promise<UploadLink[]> {
  const client = new AwsClient({
    accessKeyId: access.accessKeyId,
    secretAccessKey: access.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  return Promise.all(
    renditionFiles(hash).map(async (file) => {
      const headers = { "Content-Type": file.contentType, "Cache-Control": CACHE_FOREVER };
      const url = new URL(`${access.bucketUrl.replace(/\/+$/, "")}/${file.key}`);
      url.searchParams.set("X-Amz-Expires", String(UPLOAD_LINK_SECONDS));
      // allHeaders: both headers become part of the signature, so storage refuses an upload
      // that arrives with a different type or cache rule.
      const signed = await client.sign(url.toString(), {
        method: "PUT",
        headers,
        aws: { signQuery: true, allHeaders: true },
      });
      return { name: file.name, key: file.key, url: signed.url, headers };
    }),
  );
}

export type StoredFile = { size: number; contentType: string; cacheControl: string } | null;

/** The first problem with an upload's files in storage, or null when all four are right. */
export function uploadProblem(files: RenditionFile[], stored: StoredFile[]): string | null {
  if (files.length === 0) return "This video has no content hash.";
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const found = stored[i];
    if (!file) continue;
    if (!found || found.size <= 0) return `Upload is missing: ${file.key}`;
    if (found.contentType !== file.contentType) return `Wrong file type on ${file.key}`;
    if (found.cacheControl !== CACHE_FOREVER) return `Wrong cache rule on ${file.key}`;
  }
  return null;
}

/** Looks each file up in the bucket over its S3 address (used where there is no bucket binding). */
export async function headUploads(access: BucketAccess, hash: string): Promise<StoredFile[]> {
  const client = new AwsClient({
    accessKeyId: access.accessKeyId,
    secretAccessKey: access.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  return Promise.all(
    renditionFiles(hash).map(async (file): Promise<StoredFile> => {
      const r = await client.fetch(`${access.bucketUrl.replace(/\/+$/, "")}/${file.key}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(8000),
      });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`storage check ${r.status}`);
      return {
        size: Number(r.headers.get("content-length") ?? "0"),
        contentType: r.headers.get("content-type") ?? "",
        cacheControl: r.headers.get("cache-control") ?? "",
      };
    }),
  );
}
