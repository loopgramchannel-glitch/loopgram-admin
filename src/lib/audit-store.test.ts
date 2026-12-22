import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ d1: vi.fn() }));
vi.mock('./backend.server', () => ({ d1: mocks.d1 }));
import { appendAudit, readAudit } from './audit-store.server';
describe('audit entries are single rows', () => {
  beforeEach(() => vi.resetAllMocks());
  it('writes one independent SQL row per action without loading old entries', async () => {
    mocks.d1.mockResolvedValue({ results: [] });
    const entry = { action: 'media.import', uid: 'owner' };
    await appendAudit(entry);
    expect(mocks.d1).toHaveBeenCalledTimes(1);
    expect(mocks.d1.mock.calls[0]?.[0]).toContain('INSERT INTO studio_audit');
    expect(mocks.d1.mock.calls[0]?.[1]).toEqual([expect.any(String), expect.any(Number), JSON.stringify(entry)]);
  });
  it('reads exactly the requested audit page for Studio', async () => {
    mocks.d1.mockResolvedValue({ results: [{ body: '{"action":"media.import"}' }] });
    expect(await readAudit(2, 50)).toEqual(['{"action":"media.import"}']);
    expect(mocks.d1.mock.calls[0]?.[1]).toEqual([50, 100]);
  });
});
