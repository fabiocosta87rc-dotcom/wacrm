// ============================================================
// GET  /api/v1/suppressions — who must not receive marketing (scope: contacts:read)
// POST /api/v1/suppressions — add people to that list        (scope: contacts:write)
//
// Lets an integrator (EpilGest) keep its own consent register aligned:
// a STOP or an unsubscribe recorded on one side reaches the other.
// One-way by design: nothing here ever re-subscribes anybody.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

const PAGE = 1000;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:read');
    const params = new URL(request.url).searchParams;
    const channel = params.get('channel');
    const cursor = params.get('cursor');
    const since = params.get('since');
    if (channel !== 'email' && channel !== 'whatsapp') {
      return fail('bad_request', "'channel' must be 'email' or 'whatsapp'", 400);
    }
    if (cursor && !isUuid(cursor)) {
      return fail('bad_request', "'cursor' is not valid", 400);
    }
    if (since && Number.isNaN(Date.parse(since))) {
      return fail('bad_request', "'since' must be an ISO date", 400);
    }
    const from = since ? new Date(since).toISOString() : null;

    if (channel === 'email') {
      let query = ctx.supabase
        .from('email_contacts')
        .select('id, email, status, status_at')
        .eq('account_id', ctx.accountId)
        .neq('status', 'subscribed');
      if (from) query = query.gte('status_at', from);
      if (cursor) query = query.gt('id', cursor);
      const { data, error } = await query.order('id').limit(PAGE);
      if (error) throw new Error(error.message);
      const rows = data ?? [];
      return okList(
        rows.map((r) => ({ value: r.email, reason: r.status, at: r.status_at })),
        rows.length === PAGE ? rows[PAGE - 1].id : null
      );
    }

    let query = ctx.supabase
      .from('contacts')
      .select('id, phone, opted_out_at, blocked_at')
      .eq('account_id', ctx.accountId)
      .or(
        from
          ? `opted_out_at.gte."${from}",blocked_at.gte."${from}"`
          : 'opted_out_at.not.is.null,blocked_at.not.is.null'
      );
    if (cursor) query = query.gt('id', cursor);
    const { data, error } = await query.order('id').limit(PAGE);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    return okList(
      rows.map((r) => ({
        value: r.phone,
        reason: r.opted_out_at ? 'stop' : 'blocked',
        at: [r.opted_out_at, r.blocked_at].filter(Boolean).sort().at(-1) ?? null,
      })),
      rows.length === PAGE ? rows[PAGE - 1].id : null
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');
    const body = (await request.json().catch(() => null)) as {
      emails?: unknown;
      phones?: unknown;
    } | null;
    const emails = body?.emails ?? [];
    const phones = body?.phones ?? [];
    if (!Array.isArray(emails) || !Array.isArray(phones)) {
      return fail('bad_request', "'emails' and 'phones' must be lists", 400);
    }
    // Phones are written one by one, so they get a smaller batch.
    if (emails.length + phones.length === 0 || emails.length > 500 || phones.length > 50) {
      return fail('bad_request', 'Send 1 to 500 emails and up to 50 phones', 400);
    }

    const validEmails = emails
      .map((e) => text(e).toLowerCase())
      .filter((e) => EMAIL.test(e));
    if (validEmails.length) {
      const { error } = await ctx.supabase.rpc('email_import', {
        p_account: ctx.accountId,
        p_rows: validEmails.map((email) => ({ email, name: '', phone: '', unsubscribed: true })),
        p_tags: [],
      });
      if (error) throw new Error(error.message);
    }

    const validPhones = phones.map(text).filter((p) => parseInternationalPhone(p));
    if (validPhones.length) {
      const auditUserId = await resolveAuditUserId(ctx.supabase, ctx.accountId);
      for (const phone of validPhones) {
        const { id } = await findOrCreateContact(ctx.supabase, ctx.accountId, auditUserId, { phone });
        const { error } = await ctx.supabase
          .from('contacts')
          .update({ opted_out_at: new Date().toISOString() })
          .eq('id', id)
          .eq('account_id', ctx.accountId)
          .is('opted_out_at', null);
        if (error) throw new Error(error.message);
      }
    }

    return ok({
      accepted: validEmails.length + validPhones.length,
      rejected: emails.length - validEmails.length + (phones.length - validPhones.length),
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
