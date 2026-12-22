// The owner's posts in the database: list, save, hide, feature, delete.
import { isPublicEligible, postMediaKeys } from "../../src/lib/owner-content";
import { fastPost, Post, postIsEmpty, sortPosts, type PostT } from "../../src/lib/posts";
import { renditionFiles } from "../../src/lib/upload-keys";
import { mediaBase, query, type Env } from "../env";
import { HttpError } from "../http";
import { verifyUploads } from "./admin-upload";

const POST_ID = /^[a-z0-9-]{3,64}$/;

function postId(body: Record<string, unknown>): string {
  const id = body["id"];
  if (typeof id !== "string" || !POST_ID.test(id)) throw new HttpError(400, "Unknown post id.");
  return id;
}

async function readRow(env: Env, id: string): Promise<{ post: PostT; status: string } | null> {
  const row = (await query(env.DB, "SELECT body, status FROM posts WHERE id = ?1", [id]))
    .results[0];
  if (!row) return null;
  try {
    const post = fastPost(JSON.parse(String(row["body"] ?? "null")));
    return post ? { post, status: String(row["status"] ?? "") } : null;
  } catch {
    return null;
  }
}

async function writeRow(env: Env, post: PostT, uid: string, now: number): Promise<void> {
  // Same id = same post, so a repeated save never makes a second copy; an older, delayed save
  // can never overwrite a newer one.
  const r = await query(
    env.DB,
    `INSERT INTO posts (id, status, body, created_at, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by
       WHERE posts.updated_at <= excluded.updated_at`,
    [post.id, post.published ? "PUBLISHED" : "DRAFT", JSON.stringify(post), post.createdAt, now, uid],
  );
  if ((r.meta?.changes ?? 1) === 0)
    throw new HttpError(409, "A newer version of this post was saved. Reload and try again.");
}

/** Every post, hidden ones included, featured first then newest. */
export async function listPosts(env: Env): Promise<PostT[]> {
  const rows = (
    await query(env.DB, "SELECT body, status FROM posts ORDER BY created_at DESC LIMIT 10000")
  ).results;
  const out: PostT[] = [];
  for (const row of rows) {
    try {
      const post = fastPost(JSON.parse(String(row["body"] ?? "null")));
      if (post)
        out.push({ ...post, published: isPublicEligible(String(row["status"] ?? ""), post.published) });
    } catch {
      /* an unreadable row is left out */
    }
  }
  return sortPosts(out);
}

export type SaveAnswer = { id: string; duplicate: boolean };

/**
 * Creates or edits a post. A new encoded upload needs the "I own or have licensed this content"
 * confirmation and its four files in storage. Publishing the same upload (same hash) a second
 * time changes nothing and answers with the post that already exists.
 */
export async function savePost(
  env: Env,
  uid: string,
  body: Record<string, unknown>,
  now = Date.now(),
): Promise<SaveAnswer> {
  const raw = (body["post"] ?? null) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object") throw new HttpError(400, "post is required.");
  const hash = typeof raw["hash"] === "string" ? raw["hash"] : "";
  const parsed = Post.safeParse({
    ...raw,
    id: raw["id"] ?? (hash ? `up-${hash.slice(0, 24)}` : undefined),
    createdAt: raw["createdAt"] ?? now,
  });
  if (!parsed.success)
    throw new HttpError(400, `Post is not valid: ${parsed.error.issues[0]?.path.join(".") ?? "input"}`);
  const post = parsed.data;
  if (postIsEmpty(post) && !post.hash) throw new HttpError(400, "A post needs a title or a video.");

  const existing = await readRow(env, post.id);
  if (post.hash) {
    const same = (
      await query(
        env.DB,
        "SELECT id FROM posts WHERE json_extract(body, '$.hash') = ?1 AND id != ?2 LIMIT 1",
        [post.hash, post.id],
      )
    ).results[0];
    if (same) return { id: String(same["id"]), duplicate: true };
    if (!existing) {
      if (body["rights"] !== true)
        throw new HttpError(400, "Confirm that you own or have licensed this content.");
      await verifyUploads(env, post.hash);
    }
  }
  await writeRow(env, existing ? { ...post, createdAt: existing.post.createdAt } : post, uid, now);
  return { id: post.id, duplicate: false };
}

async function change(
  env: Env,
  uid: string,
  body: Record<string, unknown>,
  field: "hidden" | "featured",
  now: number,
): Promise<PostT> {
  const id = postId(body);
  const value = body[field];
  if (typeof value !== "boolean") throw new HttpError(400, `${field} must be true or false.`);
  const row = await readRow(env, id);
  if (!row) throw new HttpError(404, "That post no longer exists.");
  const post: PostT =
    field === "hidden" ? { ...row.post, published: !value } : { ...row.post, pinned: value };
  await writeRow(env, post, uid, now);
  return post;
}

/** Hidden posts leave every visitor list but keep their files, so they can be shown again. */
export const setHidden = (env: Env, uid: string, body: Record<string, unknown>, now = Date.now()) =>
  change(env, uid, body, "hidden", now);
export const setFeatured = (env: Env, uid: string, body: Record<string, unknown>, now = Date.now()) =>
  change(env, uid, body, "featured", now);

/** Removes the post and its media files. Returns the storage addresses that were deleted. */
export async function deletePost(
  env: Env,
  body: Record<string, unknown>,
): Promise<{ id: string; files: string[] }> {
  const id = postId(body);
  const row = await readRow(env, id);
  await query(env.DB, "DELETE FROM posts WHERE id = ?1", [id]);
  if (!row) return { id, files: [] };
  const keys = postMediaKeys(row.post, mediaBase(env), (hash) =>
    renditionFiles(hash).map((file) => file.key),
  );
  if (keys.length) await env.MEDIA.delete(keys);
  return { id, files: keys };
}
