import type { SupabaseClient } from '@supabase/supabase-js';

import type { TemplateButton } from '@/types';

/** Our own address on this server, without a trailing slash. */
export const siteUrl = () =>
  process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || null;

type Target = { kind: 'open' | 'click'; url: string; label: string };

/** Creates the counted links of a campaign, or finds them again. */
async function countedLinks(
  db: SupabaseClient,
  accountId: string,
  source: string,
  targets: Target[]
): Promise<Map<string, string>> {
  const { data, error } = await db
    .from('campaign_links')
    .upsert(
      targets.map((t) => ({ account_id: accountId, source, ...t, label: t.label.slice(0, 200) })),
      { onConflict: 'account_id,source,kind,url' }
    )
    .select('id, kind, url');
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((r) => [`${r.kind} ${r.url}`, r.id as string]));
}

const HREF = /(<a\b[^>]*?\bhref=)(["'])(https?:\/\/[^"']+)\2([^>]*>)([\s\S]*?)(?=<\/a>)/gi;
/** The address a browser would open, or null when it is safer left as written. */
function destination(href: string): string | null {
  const text = href.replace(/&amp;/g, '&');
  // Other HTML entities would need a full decoder: a wrong guess breaks the link.
  if (text.includes('{{') || /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(text)) return null;
  try {
    const url = new URL(text);
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
const plain = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

/**
 * Same email, with links that are counted and an invisible image that counts
 * opens. Identical for every recipient, so nobody can be told apart.
 * If counting is not possible the campaign still leaves, uncounted.
 */
export async function trackEmail<T extends { id: string; html: string }>(
  db: SupabaseClient,
  accountId: string,
  site: string,
  campaign: T
): Promise<T> {
  try {
    const targets = new Map<string, Target>([['', { kind: 'open', url: '', label: '' }]]);
    // Personal tags would make one link per person: those stay as they are.
    const counted = (href: string) => (href.startsWith(`${site}/`) ? null : destination(href));
    for (const [, , , href, , inner] of campaign.html.matchAll(HREF)) {
      const url = counted(href);
      if (url && !targets.has(url)) targets.set(url, { kind: 'click', url, label: plain(inner) });
    }
    const ids = await countedLinks(db, accountId, `email:${campaign.id}`, [...targets.values()]);
    const open = ids.get('open ');
    const pixel = open
      ? `<img src="${site}/r/${open}.gif" width="1" height="1" alt="" style="display:block;border:0">`
      : '';
    const html = campaign.html.replace(HREF, (all, a, q, href, b, inner) => {
      const id = ids.get(`click ${counted(href)}`);
      return id ? `${a}${q}${site}/r/${id}${q}${b}${inner}` : all;
    });
    return {
      ...campaign,
      html: /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => `${pixel}</body>`) : html + pixel,
    };
  } catch (err) {
    console.error('[campaigns] email not counted:', err);
    return campaign;
  }
}

/** Counted addresses for the link buttons of a new WhatsApp template. */
export async function trackButtons(
  db: SupabaseClient,
  accountId: string,
  templateName: string,
  buttons: TemplateButton[] | undefined
): Promise<TemplateButton[] | undefined> {
  const site = siteUrl();
  const counted = (b: TemplateButton) =>
    b.type === 'URL' && !b.url.startsWith(`${site}/`) ? destination(b.url) : null;
  if (!site?.startsWith('https://') || !buttons?.some(counted)) return buttons;
  try {
    const targets = new Map<string, Target>();
    for (const b of buttons) {
      const url = counted(b);
      if (url) targets.set(url, { kind: 'click', url, label: b.text });
    }
    const ids = await countedLinks(db, accountId, `whatsapp:${templateName}`, [...targets.values()]);
    return buttons.map((b) => {
      const id = ids.get(`click ${counted(b)}`);
      return b.type === 'URL' && id ? { ...b, url: `${site}/r/${id}` } : b;
    });
  } catch (err) {
    console.error('[campaigns] buttons not counted:', err);
    return buttons;
  }
}

/** Meta refused the change: the template keeps leaving with its old buttons. */
export async function forgetButtons(
  db: SupabaseClient,
  accountId: string,
  templateName: string,
  since: string
): Promise<void> {
  const { error } = await db
    .from('campaign_links')
    .delete()
    .eq('account_id', accountId)
    .eq('source', `whatsapp:${templateName}`)
    .gte('created_at', since);
  if (error) console.error('[campaigns] unused buttons kept:', error.message);
}
