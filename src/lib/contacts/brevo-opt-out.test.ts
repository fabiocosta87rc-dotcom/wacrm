import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncOptOutToBrevo } from './brevo-opt-out';

function stub(...statuses: number[]) {
  const f = vi.fn(async (..._args: [string, RequestInit]) => {
    void _args;
    return new Response(null, { status: statuses.shift() ?? 500 });
  });
  vi.stubGlobal('fetch', f);
  return f;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('syncOptOutToBrevo', () => {
  it('does nothing without a key', async () => {
    vi.stubEnv('BREVO_API_KEY', '');
    const f = stub();
    await syncOptOutToBrevo('393331234567');
    expect(f).not.toHaveBeenCalled();
  });

  it('unsubscribes by phone, then by WhatsApp number when not found', async () => {
    vi.stubEnv('BREVO_API_KEY', 'k');
    const f = stub(404, 204);
    await syncOptOutToBrevo('39 333 1234567');
    expect(f.mock.calls.map((c) => c[0])).toEqual([
      'https://api.brevo.com/v3/contacts/%2B393331234567?identifierType=phone_id',
      'https://api.brevo.com/v3/contacts/%2B393331234567?identifierType=whatsapp_id',
    ]);
    expect(JSON.parse(f.mock.calls[0][1].body as string)).toEqual({ emailBlacklisted: true });
  });

  it('never throws', async () => {
    vi.stubEnv('BREVO_API_KEY', 'k');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    await expect(syncOptOutToBrevo('393331234567')).resolves.toBeUndefined();
  });
});
