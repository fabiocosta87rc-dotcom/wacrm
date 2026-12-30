// ============================================================
// POST /api/v1/email-contacts — put people in an email group
// (scope: broadcasts:send, the same key that launches broadcasts).
//
// Lets an integrator (EpilGest) hand a customer segment to the email
// section, where the campaign is written and sent. Nothing is sent
// from here. Anyone already unsubscribed stays unsubscribed.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'broadcasts:send');
    const body = (await request.json().catch(() => null)) as {
      group?: unknown;
      contacts?: unknown;
    } | null;
    const group = text(body?.group);
    const contacts = body?.contacts;
    if (!group || group.length > 80) {
      return fail('bad_request', "'group' is required (1-80 characters)", 400);
    }
    if (!Array.isArray(contacts) || !contacts.length || contacts.length > 1000) {
      return fail('bad_request', "'contacts' must list 1 to 1000 people", 400);
    }

    const rows = contacts
      .map((c) => ({
        email: text(c?.email).toLowerCase(),
        name: text(c?.name).slice(0, 200),
        phone: text(c?.phone).replace(/\D/g, ''),
      }))
      .filter((c) => EMAIL.test(c.email));

    if (rows.length) {
      const { error } = await ctx.supabase.rpc('email_import', {
        p_account: ctx.accountId,
        p_rows: rows,
        p_tags: [group],
      });
      if (error) throw new Error(error.message);
    }
    const { data: mailable, error } = await ctx.supabase.rpc('email_audience_count', {
      p_account: ctx.accountId,
      p_tags: [group],
    });
    if (error) throw new Error(error.message);

    return ok({
      group,
      accepted: rows.length,
      rejected: contacts.length - rows.length,
      group_mailable: mailable,
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
