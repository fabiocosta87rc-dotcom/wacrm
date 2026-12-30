import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), requireApiKey: vi.fn() }));
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey: mocks.requireApiKey }));

import { POST } from './route';

const post = (body: unknown) =>
  POST(new Request('https://x.test', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  mocks.rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === 'email_audience_count' ? 1 : 2,
    error: null,
  }));
  mocks.requireApiKey.mockReset().mockResolvedValue({
    supabase: { rpc: mocks.rpc },
    accountId: 'account-1',
  });
});

describe('POST /api/v1/email-contacts', () => {
  it("imports valid people into the key's own account", async () => {
    const res = await post({
      group: ' Clienti ',
      contacts: [
        { email: 'Ada@X.it', name: 'Ada', phone: '+39 333 1' },
        { email: 'b@x.it' },
        { email: 'no' },
        null,
      ],
    });
    expect(res.status).toBe(200);
    expect(mocks.requireApiKey).toHaveBeenCalledWith(expect.anything(), 'broadcasts:send');
    expect(mocks.rpc).toHaveBeenCalledWith('email_import', {
      p_account: 'account-1',
      p_rows: [
        { email: 'ada@x.it', name: 'Ada', phone: '393331' },
        { email: 'b@x.it', name: '', phone: '' },
      ],
      p_tags: ['Clienti'],
    });
    expect((await res.json()).data).toEqual({
      group: 'Clienti',
      accepted: 2,
      rejected: 2,
      group_mailable: 1,
    });
  });

  it.each([
    { contacts: [{ email: 'a@b.it' }] },
    { group: 'g', contacts: [] },
    { group: 'g', contacts: Array(1001).fill({ email: 'a@b.it' }) },
    null,
  ])('refuses a malformed request', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reports a database failure', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'x' } });
    expect((await post({ group: 'g', contacts: [{ email: 'a@b.it' }] })).status).toBe(500);
  });
});
