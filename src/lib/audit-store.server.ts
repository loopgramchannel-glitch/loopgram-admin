// Audit entries are independent SQL rows, never one rewritten list.
import { d1 } from './backend.server';
export async function appendAudit(entry: Record<string, unknown>) {
  await d1('INSERT INTO studio_audit (id, at, body) VALUES (?1, ?2, ?3)', [crypto.randomUUID(), Date.now(), JSON.stringify(entry)]);
}
export async function readAudit(page: number, limit: number): Promise<string[]> {
  const r = await d1<{ body: string }>('SELECT body FROM studio_audit ORDER BY at DESC, id DESC LIMIT ?1 OFFSET ?2', [limit, page * limit]);
  return r.results.map(row => row.body);
}
