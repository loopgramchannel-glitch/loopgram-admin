// Pure rules for the /admin upload form (tested in src/test/admin.test.ts).
import { Post, type PostT } from "./posts";
import { tagSlug } from "./search-tokens";

export const RIGHTS_LABEL = "I own or have licensed this content.";
export const MAX_TAGS = 8;

/** "Music, #Hip Hop dance" -> ["music", "hip", "hop", "dance"]: lowercase, each once, at most 8. */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[\s,]+/)) {
    const tag = tagSlug(part);
    if (tag.length >= 2 && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** The same video always gets the same post id, so uploading it twice never makes two posts. */
export const uploadPostId = (hash: string) => `up-${hash.slice(0, 24)}`;

/** Why the upload form cannot be sent yet; null when it can. */
export function formProblem(form: { hasFile: boolean; title: string; rights: boolean }): string | null {
  if (!form.hasFile) return "Choose a video first.";
  if (!form.title.trim()) return "Give the video a title.";
  if (!form.rights) return "Tick the box to confirm you own or have licensed this content.";
  return null;
}

export function uploadPost(input: {
  hash: string;
  duration: number;
  ratio: number;
  title: string;
  description: string;
  tags: string[];
  featured: boolean;
  now: number;
}): PostT {
  return Post.parse({
    id: uploadPostId(input.hash),
    title: input.title,
    text: input.description,
    hash: input.hash,
    duration: Math.min(86400, Math.max(0, input.duration)),
    ratio: Math.min(10, Math.max(0, input.ratio)),
    tags: input.tags.slice(0, MAX_TAGS),
    pinned: input.featured,
    published: true,
    createdAt: input.now,
  });
}
