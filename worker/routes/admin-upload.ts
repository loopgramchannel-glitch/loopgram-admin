// Short-lived upload links: the browser sends each encoded file straight to the media bucket,
// so no video ever passes through this Worker. A link is only valid with the exact
// Content-Type and Cache-Control headers it was signed for.
import {
  signUploadLinks,
  uploadProblem,
  type UploadLink,
} from "../../src/lib/rendition-upload.server";
import { renditionFiles } from "../../src/lib/upload-keys";
import type { Env } from "../env";
import { HttpError } from "../http";

export async function uploadUrls(env: Env, body: Record<string, unknown>): Promise<UploadLink[]> {
  const links = await signUploadLinks(
    {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucketUrl: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET}`,
    },
    typeof body["hash"] === "string" ? body["hash"] : "",
  );
  if (links.length === 0) throw new HttpError(400, "hash must be 16 to 64 hex characters.");
  return links;
}

/** After upload: every file must exist with the right type and cache rule, or the post is refused. */
export async function verifyUploads(env: Env, hash: string): Promise<void> {
  const files = renditionFiles(hash);
  const heads = await Promise.all(files.map((file) => env.MEDIA.head(file.key)));
  const problem = uploadProblem(
    files,
    heads.map((head) =>
      head
        ? {
            size: head.size,
            contentType: head.httpMetadata?.contentType ?? "",
            cacheControl: head.httpMetadata?.cacheControl ?? "",
          }
        : null,
    ),
  );
  if (problem) throw new HttpError(400, problem);
}
