// Owner-only catalog reads for Studio. Visitors read static feed files (lib/api.ts), never this.
import { d1 } from './backend.server';
import { fastPost, type PostT } from './posts';

export function rowPost(row: { body: string; status: string }): PostT | null {
  try {
    const p = fastPost(JSON.parse(row.body));
    return p ? { ...p, published: row.status === 'PUBLISHED' && p.published } : null;
  } catch { return null; }
}
export async function readPostIds(ids: string[]): Promise<PostT[]> {
  const out: PostT[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const r = await d1<{ body: string; status: string }>(`SELECT body, status FROM posts WHERE id IN (${chunk.map((_, n) => `?${n + 1}`).join(',')})`, chunk);
    out.push(...r.results.map(rowPost).filter((p): p is PostT => !!p));
  }
  return out;
}
