// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  IMPORT_VIDEO_MAX_BYTES,
  MEDIA_PART_BYTES,
  readBoundedBody,
  transferVideo,
} from "./media-transfer.server";

function video(size: number, headers: Record<string, string> = {}) {
  let remaining = size;
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!remaining) {
          controller.close();
          return;
        }
        const n = Math.min(remaining, 1024 * 1024);
        controller.enqueue(new Uint8Array(n).fill(7));
        remaining -= n;
      },
      cancel,
    }),
    { headers },
  );
  return { response, cancel };
}
function bucket(failPart = 0, finishError = false) {
  const sizes: number[] = [];
  const methods: string[] = [];
  let completion = "";
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    methods.push(init.method ?? "GET");
    const params = new URL(url).searchParams;
    if (params.has("uploads"))
      return new Response(
        "<InitiateMultipartUploadResult><UploadId>test&amp;id</UploadId></InitiateMultipartUploadResult>",
      );
    expect(params.get("uploadId")).toBe("test&id");
    if (init.method === "PUT") {
      if (!(init.body instanceof Uint8Array)) throw new Error("Expected bounded part");
      sizes.push(init.body.byteLength);
      expect(init.body[0]).toBe(7);
      return new Response(null, {
        status: Number(params.get("partNumber")) === failPart ? 503 : 200,
        headers: { etag: '"part"' },
      });
    }
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    completion = String(init.body);
    return new Response(
      finishError ? "<Error><Code>InvalidPart</Code></Error>" : "<CompleteMultipartUploadResult/>",
    );
  });
  return { fetch, sizes, methods, completion: () => completion };
}
const destination = "https://storage.example/bucket/media/originals/test.mp4";
describe("bounded video imports", () => {
  it("uploads unknown-length videos in ordered 16 MiB parts", async () => {
    const source = video(MEDIA_PART_BYTES + 3);
    const storage = bucket();
    expect(await transferVideo(storage, destination, source.response)).toBe(MEDIA_PART_BYTES + 3);
    expect(storage.sizes).toEqual([16 * 1024 * 1024, 3]);
    expect(storage.completion()).toContain("<PartNumber>2</PartNumber>");
    expect(storage.methods).toEqual(["POST", "PUT", "PUT", "POST"]);
  });
  it("rejects a declared video above 300 MiB before starting storage", async () => {
    const source = video(1, { "content-length": String(IMPORT_VIDEO_MAX_BYTES + 1) });
    const storage = bucket();
    await expect(transferVideo(storage, destination, source.response)).rejects.toThrow(
      "300 MB max",
    );
    expect(storage.fetch).not.toHaveBeenCalled();
    expect(source.cancel).toHaveBeenCalled();
  });
  it("enforces 300 MiB even with no Content-Length and aborts partial storage", async () => {
    const storage = bucket();
    await expect(
      transferVideo(storage, destination, video(IMPORT_VIDEO_MAX_BYTES + 1).response),
    ).rejects.toThrow("too large");
    expect(Math.max(...storage.sizes)).toBe(MEDIA_PART_BYTES);
    expect(storage.methods.at(-1)).toBe("DELETE");
    expect(storage.completion()).toBe("");
  });
  it("accepts exactly 300 MiB without one whole-video buffer", async () => {
    const storage = bucket();
    expect(await transferVideo(storage, destination, video(IMPORT_VIDEO_MAX_BYTES).response)).toBe(
      300 * 1024 * 1024,
    );
    expect(storage.sizes).toHaveLength(19);
    expect(Math.max(...storage.sizes)).toBe(MEDIA_PART_BYTES);
  });
  it("aborts failed parts and cancels the download", async () => {
    const storage = bucket(1);
    const source = video(MEDIA_PART_BYTES * 2);
    await expect(transferVideo(storage, destination, source.response)).rejects.toThrow("part 1");
    expect(storage.methods).toEqual(["POST", "PUT", "DELETE"]);
    expect(source.cancel).toHaveBeenCalled();
  });
  it("does not complete a truncated download", async () => {
    const storage = bucket();
    await expect(
      transferVideo(storage, destination, video(3, { "content-length": "10" }).response),
    ).rejects.toThrow("Incomplete");
    expect(storage.methods.at(-1)).toBe("DELETE");
  });
  it("treats a storage error inside HTTP 200 as failure and aborts", async () => {
    const storage = bucket(0, true);
    await expect(transferVideo(storage, destination, video(3).response)).rejects.toThrow(
      "couldn't finish",
    );
    expect(storage.methods.at(-1)).toBe("DELETE");
  });
  it("rejects an empty video", async () => {
    const storage = bucket();
    await expect(transferVideo(storage, destination, video(0).response)).rejects.toThrow(
      "Incomplete",
    );
    expect(storage.methods.at(-1)).toBe("DELETE");
  });
});
describe("bounded covers", () => {
  it("reads a small image unchanged", async () => {
    expect(await readBoundedBody(video(3).response, 10)).toEqual(new Uint8Array([7, 7, 7]));
  });
  it("rejects oversized chunked images", async () => {
    await expect(readBoundedBody(video(11).response, 10)).rejects.toThrow("too large");
  });
});
