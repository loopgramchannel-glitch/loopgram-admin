// Multipart R2 transfers retain one 16 MiB part, never a whole video.
export const MEDIA_PART_BYTES = 16 * 1024 * 1024;
export const IMPORT_VIDEO_MAX_BYTES = 300 * 1024 * 1024;
export const IMPORT_COVER_MAX_BYTES = 5 * 1024 * 1024;

type StorageClient = { fetch: (url: string, init: RequestInit) => Promise<Response> };

function declaredSize(response: Response): number | null {
  // Fetch may decompress a body, making the wire Content-Length irrelevant.
  if (response.headers.has("content-encoding")) return null;
  const value = response.headers.get("content-length");
  if (value === null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

async function* parts(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  partBytes: number,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  let total = 0;
  let buffer = new Uint8Array(partBytes);
  let used = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxBytes) throw new Error("400: File is too large to import. Use Add video.");
      let offset = 0;
      while (offset < next.value.byteLength) {
        const count = Math.min(partBytes - used, next.value.byteLength - offset);
        buffer.set(next.value.subarray(offset, offset + count), used);
        used += count;
        offset += count;
        if (used === partBytes) {
          yield buffer;
          buffer = new Uint8Array(partBytes);
          used = 0;
        }
      }
    }
    if (used) yield buffer.subarray(0, used);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Covers and storage XML are small but still must not be buffered without a bound. */
export async function readBoundedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) throw new Error("502: Empty file response.");
  const expected = declaredSize(response);
  if (expected !== null && expected > maxBytes) {
    await response.body.cancel().catch(() => {});
    throw new Error("400: File is too large to import. Use Add video.");
  }
  // One bounded buffer: this reader is only for small metadata/covers.
  for await (const part of parts(response.body, maxBytes, maxBytes + 1)) {
    if (expected !== null && part.byteLength !== expected)
      throw new Error("502: Incomplete file response.");
    return part;
  }
  throw new Error("502: Empty file response.");
}

const xmlEscape = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
const xmlUnescape = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
async function smallXml(response: Response): Promise<string> {
  return new TextDecoder().decode(await readBoundedBody(response, 64 * 1024));
}

/** Sequential multipart uploads work even without Content-Length; failed uploads are aborted. */
export async function transferVideo(
  client: StorageClient,
  destination: string,
  source: Response,
): Promise<number> {
  if (!source.ok || !source.body) throw new Error("502: Video download failed.");
  const expected = declaredSize(source);
  let uploadId = "";
  let completed = false;
  const urlFor = (params: Record<string, string>) => {
    const url = new URL(destination);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
  };
  try {
    if (expected !== null && expected > IMPORT_VIDEO_MAX_BYTES)
      throw new Error("400: Video is too large to import (300 MB max). Use Add video.");
    const start = await client.fetch(urlFor({ uploads: "" }), {
      method: "POST",
      headers: { "Content-Type": "video/mp4" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!start.ok) {
      await start.body?.cancel().catch(() => {});
      throw new Error(`502: The bucket refused the upload (${start.status}).`);
    }
    const match = /<UploadId>([^<]+)<\/UploadId>/.exec(await smallXml(start));
    if (!match?.[1]) throw new Error("502: The bucket didn't start the upload.");
    uploadId = xmlUnescape(match[1]);
    const uploaded: { number: number; etag: string }[] = [];
    let size = 0;
    for await (const part of parts(source.body, IMPORT_VIDEO_MAX_BYTES, MEDIA_PART_BYTES)) {
      const number = uploaded.length + 1;
      const result = await client.fetch(urlFor({ uploadId, partNumber: String(number) }), {
        method: "PUT",
        body: part,
        signal: AbortSignal.timeout(30_000),
      });
      const etag = result.headers.get("etag");
      await result.body?.cancel().catch(() => {});
      if (!result.ok || !etag)
        throw new Error(`502: The bucket refused video part ${number} (${result.status}).`);
      size += part.byteLength;
      uploaded.push({ number, etag });
    }
    if (!size || (expected !== null && expected !== size))
      throw new Error("502: Incomplete video download.");
    const finish = await client.fetch(urlFor({ uploadId }), {
      method: "POST",
      headers: { "Content-Type": "application/xml" },
      body: `<CompleteMultipartUpload>${uploaded.map((p) => `<Part><PartNumber>${p.number}</PartNumber><ETag>${xmlEscape(p.etag)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`,
      signal: AbortSignal.timeout(30_000),
    });
    if (!finish.ok) {
      await finish.body?.cancel().catch(() => {});
      throw new Error(`502: The bucket couldn't finish the video (${finish.status}).`);
    }
    const resultXml = await smallXml(finish);
    if (/<Error[\s>]/.test(resultXml) || !/<CompleteMultipartUploadResult[\s/>]/.test(resultXml))
      throw new Error(`502: The bucket couldn't finish the video (${finish.status}).`);
    completed = true;
    return size;
  } finally {
    if (!source.body.locked) await source.body.cancel().catch(() => {});
    if (uploadId && !completed) {
      const abort = await client
        .fetch(urlFor({ uploadId }), { method: "DELETE", signal: AbortSignal.timeout(10_000) })
        .catch(() => null);
      await abort?.body?.cancel().catch(() => {});
    }
  }
}
