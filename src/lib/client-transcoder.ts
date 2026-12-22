// Turns one picked video into the four files every post is made of, inside the owner's browser:
// three MP4s (H.264 + AAC, "faststart" so playback begins before the download ends) whose short
// side is 360, 540 and 720 pixels, and a 360-pixel-wide WebP poster. Used only by /admin.
// The converter (ffmpeg.wasm, about 30 MB) is downloaded on first use, never for visitors.
import { RENDITIONS } from "./upload-keys";

export const MAX_SOURCE_BYTES = 100 * 1024 * 1024;
export const MAX_SECONDS = 60;
export const POSTER_WIDTH = 360;
const CORE_VERSION = "0.12.9";
const CORE_BASE = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`;

export type SourceInfo = { duration: number; width: number; height: number };
export type EncodedFile = { name: string; blob: Blob };
export type Encoded = {
  /** First 32 hex characters of the source file's SHA-256: the name of its files. */
  hash: string;
  duration: number;
  /** Width divided by height (below 1 = a Short). */
  ratio: number;
  /** Same order as renditionFiles(): 360, 540, 720, poster. */
  files: EncodedFile[];
};
export type Progress = { step: number; steps: number; label: string; fraction: number };

/** Why a picked file cannot be converted, in the owner's words; null when it can. */
export function sourceProblem(file: { size: number; type: string }, info?: SourceInfo): string | null {
  if (file.type && !file.type.startsWith("video/")) return "Choose a video file.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > MAX_SOURCE_BYTES)
    return "This video is over 100 MB. Videos are converted on this device, which can't hold more than that.";
  if (info) {
    if (!(info.duration > 0) || !(info.width > 0) || !(info.height > 0))
      return "This video couldn't be read. Try an MP4 or MOV file.";
    if (info.duration > MAX_SECONDS + 0.5)
      return `This video is ${Math.round(info.duration)} seconds long. The limit is ${MAX_SECONDS} seconds.`;
  }
  return null;
}

/** Shrinks so the short side is `size` (never enlarges), keeps the shape, even numbers only. */
export function scaleFilter(size: number): string {
  return `scale=w='if(gt(iw,ih),-2,min(${size},iw))':h='if(gt(iw,ih),min(${size},ih),-2)'`;
}

export function renditionArgs(input: string, size: number, output: string): string[] {
  return [
    "-i", input,
    "-vf", scaleFilter(size),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", size <= 360 ? "28" : "26",
    "-profile:v", "main",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", size <= 360 ? "64k" : "96k",
    "-ac", "2",
    "-movflags", "+faststart",
    "-y", output,
  ];
}

export function posterArgs(input: string, at: number, output: string): string[] {
  return [
    "-ss", at.toFixed(2),
    "-i", input,
    "-frames:v", "1",
    "-vf", `scale=${POSTER_WIDTH}:-2`,
    "-c:v", "libwebp",
    "-quality", "78",
    "-y", output,
  ];
}

/** The poster comes from one second in, or the middle of a clip shorter than two seconds. */
export const posterTime = (duration: number) => (duration >= 2 ? 1 : Math.max(0, duration / 2));

export async function contentHash(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

/** Length and size of a video file, read by the browser's own player. */
export function probeVideo(file: Blob): Promise<SourceInfo> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const done = () => URL.revokeObjectURL(url);
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () => {
      const info = { duration: video.duration, width: video.videoWidth, height: video.videoHeight };
      done();
      resolve(info);
    };
    video.onerror = () => {
      done();
      reject(new Error("This video couldn't be read. Try an MP4 or MOV file."));
    };
    video.src = url;
  });
}

async function blobUrl(url: string, type: string): Promise<string> {
  const r = await fetch(url);
  if (!r.ok) throw new Error("The video converter couldn't be downloaded. Check your connection.");
  return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type }));
}

/**
 * Converts the file. Throws an Error with a plain message when the file is not allowed or the
 * conversion fails. `onProgress` gets the step (1..4) and how far along it is (0..1).
 */
export async function transcode(
  file: File,
  onProgress: (p: Progress) => void = () => {},
): Promise<Encoded> {
  const early = sourceProblem(file);
  if (early) throw new Error(early);
  const info = await probeVideo(file);
  const problem = sourceProblem(file, info);
  if (problem) throw new Error(problem);

  const steps = RENDITIONS.length + 1;
  onProgress({ step: 0, steps, label: "Getting the converter ready", fraction: 0 });
  const bytes = await file.arrayBuffer();
  const hash = await contentHash(bytes);
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const ffmpeg = new FFmpeg();
  let step = 0;
  let label = "";
  ffmpeg.on("progress", ({ progress }) => {
    onProgress({ step, steps, label, fraction: Math.min(1, Math.max(0, progress)) });
  });
  const run = async (args: string[], what: string) => {
    const code = await ffmpeg.exec(args);
    if (code !== 0) throw new Error(`Converting failed (${what}). Try a different file.`);
  };
  const read = async (name: string, type: string): Promise<Blob> => {
    const data = await ffmpeg.readFile(name);
    await ffmpeg.deleteFile(name);
    if (typeof data === "string" || data.byteLength === 0)
      throw new Error("Converting produced an empty file. Try a different file.");
    return new Blob([new Uint8Array(data)], { type });
  };
  try {
    await ffmpeg.load({
      coreURL: await blobUrl(`${CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await blobUrl(`${CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
    });
    await ffmpeg.writeFile("in", new Uint8Array(bytes));
    const files: EncodedFile[] = [];
    for (const size of RENDITIONS) {
      step += 1;
      label = `Making the ${size} size`;
      onProgress({ step, steps, label, fraction: 0 });
      await run(renditionArgs("in", size, `out_${size}.mp4`), `${size} size`);
      files.push({ name: String(size), blob: await read(`out_${size}.mp4`, "video/mp4") });
    }
    step += 1;
    label = "Making the cover picture";
    onProgress({ step, steps, label, fraction: 0 });
    await run(posterArgs("in", posterTime(info.duration), "poster.webp"), "cover picture");
    files.push({ name: "poster", blob: await read("poster.webp", "image/webp") });
    onProgress({ step: steps, steps, label: "Converted", fraction: 1 });
    return { hash, duration: Math.round(info.duration), ratio: info.width / info.height, files };
  } finally {
    ffmpeg.terminate();
  }
}
