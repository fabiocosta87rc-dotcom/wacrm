import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  rpc: vi.fn(),
  findOrCreate: vi.fn(),
  calls: [] as [string, ...unknown[]][],
  result: { data: [] as unknown[], error: null as { message: string } | null },
}));
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey: m.requireApiKey }));
vi.mock('@/lib/api/v1/contacts', () => ({
  resolveAuditUserId: async () => 'user-1',
  findOrCreateContact: m.findOrCreate,
}));

import { GET, POST } from './route';

const query = () => {
  const q: Record<string, unknown> = {
    then: (done: (v: unknown) => unknown) => Promise.resolve(m.result).then(done),
  };
  for (const k of ['select', 'eq', 'neq', 'gte', 'gt', 'or', 'order', 'limit', 'update', 'is']) {
    q[k] = (...args: unknown[]) => {
      m.calls.push([k, ...args]);
      return q;
    };
  }
  return q;
};
const get = (qs: string) => GET(new Request('https://x.test/?' + qs));
const post = (body: unknown) =>
  POST(new Request('https://x.test', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  m.calls.length = 0;
  m.result = { data: [], error: null };
  m.rpc.mockReset().mockResolvedValue({ error: null });
  m.findOrCreate.mockReset().mockResolvedValue({ id: 'c1', created: false });
  m.requireApiKey.mockReset().mockResolvedValue({
    supabase: { rpc: m.rpc, from: (t: string) => (m.calls.push(['from', t]), query()) },
    accountId: 'account-1',
  });
});

describe('GET /api/v1/suppressions', () => {
  it('lists unsubscribed emails of the key account only', async () => {
    m.result.data = [{ id: 'x', email: 'a@x.it', status: 'unsubscribed', status_at: 't' }];
    const res = await get('channel=email');
    expect(m.requireApiKey).toHaveBeenCalledWith(expect.anything(), 'contacts:read');
    expect(m.calls).toContainEqual(['eq', 'account_id', 'account-1']);
    expect(m.calls).toContainEqual(['neq', 'status', 'subscribed']);
    expect(await res.json()).toEqual({
      data: [{ value: 'a@x.it', reason: 'unsubscribed', at: 't' }],
      meta: { next_cursor: null },
    });
  });

  it('pages when full and filters by date', async () => {
    m.result.data = Array.from({ length: 1000 }, (_, i) => ({ id: 'id' + i, email: 'e', status: 'bounced', status_at: null }));
    const res = await get('channel=email&since=2026-12-31T10:00:00Z');
    expect((await res.json()).meta.next_cursor).toBe('id999');
    expect(m.calls).toContainEqual(['gte', 'status_at', '2026-12-31T10:00:00.000Z']);
  });

  it('reports STOP and blocked phones', async () => {
    m.result.data = [
      { id: '1', phone: '391', opted_out_at: 's', blocked_at: null },
      { id: '2', phone: '392', opted_out_at: null, blocked_at: 'b' },
      { id: '3', phone: '393', opted_out_at: '2026-01-01', blocked_at: '2026-02-01' },
    ];
    expect((await (await get('channel=whatsapp')).json()).data).toEqual([
      { value: '391', reason: 'stop', at: 's' },
      { value: '392', reason: 'blocked', at: 'b' },
      { value: '393', reason: 'stop', at: '2026-02-01' },
    ]);
  });

  it.each(['', 'channel=sms', 'channel=email&cursor=1', 'channel=whatsapp&since=x"),a.eq.(1'])(
    'refuses %s',
    async (qs) => {
      expect((await get(qs)).status).toBe(400);
      expect(m.calls).toEqual([]);
    }
  );

  it('reports a database failure', async () => {
    m.result.error = { message: 'x' };
    expect((await get('channel=email')).status).toBe(500);
  });
});

describe('POST /api/v1/suppressions', () => {
  it('unsubscribes emails and stops phones, never the opposite', async () => {
    const res = await post({ emails: ['Ada@X.it', 'no'], phones: ['+393331234567', '333'] });
    expect(m.requireApiKey).toHaveBeenCalledWith(expect.anything(), 'contacts:write');
    expect(m.rpc).toHaveBeenCalledWith('email_import', {
      p_account: 'account-1',
      p_rows: [{ email: 'ada@x.it', name: '', phone: '', unsubscribed: true }],
      p_tags: [],
    });
    expect(m.calls).toContainEqual(['update', { opted_out_at: expect.any(String) }]);
    expect(m.calls).toContainEqual(['is', 'opted_out_at', null]);
    expect((await res.json()).data).toEqual({ accepted: 2, rejected: 2 });
  });

  it.each([null, {}, { emails: 'a@b.it' }, { phones: Array(51).fill('+393331234567') }])(
    'refuses a malformed request',
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(m.rpc).not.toHaveBeenCalled();
    }
  );
});
