// Mock mode only (VITE_USE_MOCK=true): 60 made-up posts served in the exact published file
// shapes, built with the real file builder so the mock can never drift from the contract.
import { Post, type PostT } from "./posts";
import { buildSnapshot } from "./static-feed";

const TOPICS = ["music", "gaming", "sports", "comedy", "food", "travel"];
const picture = (n: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 16"><rect width="9" height="16" fill="hsl(${(n * 37) % 360} 55% 32%)"/></svg>`,
  )}`;

export function mockPosts(now = Date.UTC(2026, 11, 1)): PostT[] {
  return Array.from({ length: 60 }, (_, i) =>
    Post.parse({
      id: `mock-${String(i + 1).padStart(2, "0")}`,
      title: `Sample ${TOPICS[i % TOPICS.length]} clip ${i + 1}`,
      text: `Made-up post number ${i + 1} for building pages without a network.`,
      category: TOPICS[i % TOPICS.length],
      imageUrl: "",
      ratio: i % 4 === 0 ? 16 / 9 : 9 / 16,
      duration: 10 + (i % 50),
      pinned: i % 15 === 0,
      createdAt: now - i * 3_600_000,
    }),
  );
}

let files: Map<string, string> | null = null;
function build(): Map<string, string> {
  const snap = buildSnapshot(mockPosts(), 1, new Date(Date.UTC(2026, 11, 1)));
  const out = new Map<string, string>([["feed/latest.json", JSON.stringify(snap.manifest)]]);
  for (const f of [...snap.versioned, ...snap.archive, ...snap.shards, ...snap.posts]) {
    // Give every mock item a small inline picture so tiles are not empty.
    out.set(
      f.key,
      f.body.replace(/"id":"mock-(\d+)"([^{}]*?)"thumb":""/g, (_m, n: string, mid: string) => {
        return `"id":"mock-${n}"${mid}"thumb":${JSON.stringify(picture(Number(n)))}`;
      }),
    );
  }
  return out;
}

export function mockJson(path: string): { ok: boolean; status: number; data: unknown } {
  files ??= build();
  const body = files.get(decodeURIComponent(path.replace(/\?.*$/, "")));
  return body ? { ok: true, status: 200, data: JSON.parse(body) as unknown } : { ok: false, status: 404, data: null };
}
