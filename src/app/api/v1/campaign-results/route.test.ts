import { beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ requireApiKey: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey: m.requireApiKey }));

import { GET } from './route';

beforeEach(() => {
  m.rpc.mockReset().mockResolvedValue({ data: { whatsapp: [], email: [] }, error: null });
  m.requireApiKey.mockReset().mockResolvedValue({ supabase: { rpc: m.rpc }, accountId: 'account-1' });
});
const get = (qs: string) => GET(new Request('https://x.test/?' + qs));

it('reads only the account of the key', async () => {
  const res = await get('since=2026-12-01');
  expect(m.requireApiKey).toHaveBeenCalledWith(expect.anything(), 'broadcasts:send');
  expect(m.rpc).toHaveBeenCalledWith('campaign_results', {
    p_account: 'account-1',
    p_since: '2026-12-01T00:00:00.000Z',
  });
  expect(await res.json()).toEqual({ data: { whatsapp: [], email: [] } });
});
it('needs a date', async () => {
  expect((await get('')).status).toBe(400);
  expect(m.rpc).not.toHaveBeenCalled();
});
