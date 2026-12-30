import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUserBlocked } from './meta-api';

const creds = { phoneNumberId: 'pn-1', accessToken: 'tok' };

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock as unknown as { mock: { calls: [string, RequestInit][] } };
}

afterEach(() => vi.unstubAllGlobals());

describe('setUserBlocked', () => {
  it('blocks by phone number', async () => {
    const f = stubFetch(200, { block_users: { added_users: [{ input: '+39333' }] } });
    await setUserBlocked({ ...creds, user: '393331234567', blocked: true });
    const [url, init] = f.mock.calls[0];
    expect(url).toMatch(/\/pn-1\/block_users$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string).block_users).toEqual([{ user: '+393331234567' }]);
  });

  it('unblocks with DELETE', async () => {
    const f = stubFetch(200, { block_users: { removed_users: [{}] } });
    await setUserBlocked({ ...creds, user: '393331234567', blocked: false });
    expect(f.mock.calls[0][1].method).toBe('DELETE');
  });

  it('fails when Meta lists the user as failed', async () => {
    stubFetch(200, { block_users: { added_users: [], failed_users: [{}] } });
    await expect(
      setUserBlocked({ ...creds, user: '393331234567', blocked: true })
    ).rejects.toThrow('did not block');
  });

  it('surfaces the 24-hour refusal', async () => {
    stubFetch(400, { error: { code: 131047, message: 'Re-engagement required' } });
    await expect(
      setUserBlocked({ ...creds, user: '393331234567', blocked: true })
    ).rejects.toThrow('Re-engagement required');
  });
});
