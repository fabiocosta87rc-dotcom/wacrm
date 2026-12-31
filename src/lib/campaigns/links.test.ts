import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }));

import { GET, HEAD } from '@/app/r/[id]/route';
import { trackButtons, trackEmail } from './links';

function fakeDb(fail = false) {
  const rows: Record<string, string>[] = [];
  const db = {
    from: () => ({
      upsert: (list: Record<string, string>[]) => {
        rows.push(...list);
        return {
          select: async () =>
            fail
              ? { data: null, error: { message: 'down' } }
              : { data: list.map((r, i) => ({ ...r, id: `id${i}` })), error: null },
        };
      },
    }),
  };
  return { db: db as never, rows };
}
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://crm.test/'));
afterEach(() => {
  vi.unstubAllEnvs();
  rpc.mockReset();
});

describe('trackEmail', () => {
  const html =
    '<body><a class="b" href="https://x.it/a?p=1&amp;q=2"><b>Prenota</b> ora</a>' +
    "<a href='https://x.it/a?p=1&amp;q=2'>ancora</a><a href=\"mailto:a@b.it\">m</a>" +
    '<a href="https://x.it/{{nome}}">n</a><a href="{{disiscrizione}}">via</a></body>';

  it('counts each destination once and leaves personal, mail and opt-out links alone', async () => {
    const { db, rows } = fakeDb();
    const out = await trackEmail(db, 'a1', 'https://crm.test', { id: 'c1', html });
    expect(rows).toEqual([
      { account_id: 'a1', source: 'email:c1', kind: 'open', url: '', label: '' },
      { account_id: 'a1', source: 'email:c1', kind: 'click', url: 'https://x.it/a?p=1&q=2', label: 'Prenota ora' },
    ]);
    expect(out.html.match(/https:\/\/crm\.test\/r\/id1/g)).toHaveLength(2);
    expect(out.html).toContain('href="mailto:a@b.it"');
    expect(out.html).toContain('href="https://x.it/{{nome}}"');
    expect(out.html).toContain('href="{{disiscrizione}}"');
    expect(out.html).toMatch(/<img src="https:\/\/crm\.test\/r\/id0\.gif"[^>]*><\/body>$/);
  });
  it('encodes accents and leaves links with other entities as written', async () => {
    const { db, rows } = fakeDb();
    const odd = '<a href="https://x.it/?a=1&#38;b=2">z</a><a href="https://x.it/a’b">y</a>';
    const out = await trackEmail(db, 'a1', 'https://crm.test', { id: 'c1', html: odd });
    expect(rows.map((r) => r.url)).toEqual(['', 'https://x.it/a%E2%80%99b']);
    expect(out.html).toContain('href="https://x.it/?a=1&#38;b=2"');
  });
  it('sends the original email when counting is not possible', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb(true);
    expect((await trackEmail(db, 'a1', 'https://crm.test', { id: 'c1', html })).html).toBe(html);
  });
});

describe('trackButtons', () => {
  it('replaces fixed links only, and never twice', async () => {
    const { db, rows } = fakeDb();
    const other = [
      { type: 'QUICK_REPLY' as const, text: 'No' },
      { type: 'URL' as const, text: 'Tu', url: 'https://x.it/{{1}}', example: '1' },
      { type: 'URL' as const, text: 'Già', url: 'https://crm.test/r/abc' },
    ];
    const out = await trackButtons(db, 'a1', 'promo', [{ type: 'URL', text: 'Apri', url: 'https://x.it/perché' }, ...other]);
    expect(rows[0].url).toBe('https://x.it/perch%C3%A9');
    expect(out).toEqual([{ type: 'URL', text: 'Apri', url: 'https://crm.test/r/id0' }, ...other]);
    expect(await trackButtons(db, 'a1', 'promo', other)).toBe(other);
  });
  it('keeps the buttons as written when counting is not possible', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const buttons = [{ type: 'URL' as const, text: 'Apri', url: 'https://x.it' }];
    expect(await trackButtons(fakeDb(true).db, 'a1', 'promo', buttons)).toBe(buttons);
  });
});

describe('/r/[id]', () => {
  const ID = '0123456789abcd';
  const go = (id: string, agent = 'Mozilla/5.0', fn = GET, method = 'GET') =>
    fn(new Request('https://crm.test/r/x', { method, headers: { 'user-agent': agent } }), {
      params: Promise.resolve({ id }),
    });

  it('counts a person and brings them to the page', async () => {
    rpc.mockResolvedValue({ data: 'https://x.it/a', error: null });
    const res = await go(ID);
    expect(rpc).toHaveBeenCalledWith('campaign_hit', { p_id: ID, p_count: true });
    expect([res.status, res.headers.get('location')]).toEqual([302, 'https://x.it/a']);
  });
  it('encodes a destination that a header cannot carry', async () => {
    rpc.mockResolvedValue({ data: 'https://x.it/a’b', error: null });
    expect((await go(ID)).headers.get('location')).toBe('https://x.it/a%E2%80%99b');
  });
  it('does not count programs or header checks', async () => {
    rpc.mockResolvedValue({ data: 'https://x.it/a', error: null });
    for (const a of ['WhatsApp/2.24 A', 'Googlebot/2.1', 'facebookexternalhit/1.1', '']) await go(ID, a);
    await go(ID, 'Mozilla/5.0', HEAD, 'HEAD');
    expect(rpc.mock.calls.every(([, a]) => a.p_count === false)).toBe(true);
  });
  it('answers opens with an image, Gmail included', async () => {
    rpc.mockResolvedValue({ data: '', error: null });
    const res = await go(`${ID}.gif`, 'Mozilla/5.0 (via ggpht.com GoogleImageProxy)');
    expect(rpc).toHaveBeenCalledWith('campaign_hit', { p_id: ID, p_count: true });
    expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control')]).toEqual([
      200, 'image/gif', 'no-store, max-age=0',
    ]);
  });
  it('never fails on a wrong link or a database error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await go('../../x')).headers.get('location')).toBe('https://epilexpress.it/');
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect((await go(ID)).status).toBe(302);
  });
});
