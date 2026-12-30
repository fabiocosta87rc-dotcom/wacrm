import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { loadAccountMetaCredentials } from '@/lib/flows/meta-send';
import { setUserBlocked } from '@/lib/whatsapp/meta-api';
import { resolveContactSendTarget } from '@/lib/whatsapp/wa-identity';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

const CONTACT_COLUMNS =
  'id, phone, wa_user_id, blocked_at, blocked_reason, blocked_on_whatsapp';

type Ctx = Awaited<ReturnType<typeof requireRole>>;

async function loadContact(ctx: Ctx, contactId: string) {
  const { data, error } = await ctx.supabase
    .from('contacts')
    .select(CONTACT_COLUMNS)
    .eq('id', contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function changeWhatsAppBlock(
  accountId: string,
  contact: { phone: string | null; wa_user_id: string | null },
  blocked: boolean
): Promise<void> {
  const target = resolveContactSendTarget(contact);
  if (!target) throw new Error('Contact has no WhatsApp address');
  const creds = await loadAccountMetaCredentials(supabaseAdmin(), accountId);
  await setUserBlocked({ ...creds, user: target.target, blocked });
}

/**
 * Block a contact, optionally as spam. The CRM block always applies; Meta
 * only accepts one for people who wrote in the last 24 hours, so its
 * refusal is reported in `on_whatsapp` rather than failing the request.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      reason?: unknown;
    } | null;
    const reason = body?.reason === 'spam' ? 'spam' : 'blocked';

    const contact = await loadContact(ctx, id);
    if (!contact) {
      return NextResponse.json(
        { error: t('send.contactNotFound') },
        { status: 404 }
      );
    }

    const patch = {
      blocked_at: contact.blocked_at ?? new Date().toISOString(),
      blocked_reason: reason,
      blocked_by: ctx.userId,
    };
    const { error } = await ctx.supabase
      .from('contacts')
      .update(patch)
      .eq('id', id)
      .eq('account_id', ctx.accountId);
    if (error) throw error;

    const { error: convError } = await ctx.supabase
      .from('conversations')
      .update({ unread_count: 0, status: 'closed' })
      .eq('contact_id', id)
      .eq('account_id', ctx.accountId);
    if (convError) {
      console.error('[contacts/block] closing chat failed:', convError.message);
    }

    let onWhatsApp = Boolean(contact.blocked_on_whatsapp);
    if (!onWhatsApp) {
      try {
        await changeWhatsAppBlock(ctx.accountId, contact, true);
        onWhatsApp = true;
        const { error: flagError } = await ctx.supabase
          .from('contacts')
          .update({ blocked_on_whatsapp: true })
          .eq('id', id)
          .eq('account_id', ctx.accountId);
        if (flagError) throw flagError;
      } catch (err) {
        console.warn(
          '[contacts/block] WhatsApp block not applied:',
          err instanceof Error ? err.message : err
        );
      }
    }

    return NextResponse.json({
      contact: { ...patch, blocked_on_whatsapp: onWhatsApp },
      on_whatsapp: onWhatsApp,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const contact = await loadContact(ctx, id);
    if (!contact) {
      return NextResponse.json(
        { error: t('send.contactNotFound') },
        { status: 404 }
      );
    }

    // Lift Meta's block first. Showing the contact as unblocked while
    // WhatsApp still discards their messages would hide the problem.
    if (contact.blocked_on_whatsapp) {
      try {
        await changeWhatsAppBlock(ctx.accountId, contact, false);
      } catch (err) {
        console.error('[contacts/block] WhatsApp unblock failed:', err);
        return NextResponse.json(
          { error: t('contacts.unblockFailed') },
          { status: 502 }
        );
      }
    }

    const patch = {
      blocked_at: null,
      blocked_reason: null,
      blocked_by: null,
      blocked_on_whatsapp: false,
    };
    const { error } = await ctx.supabase
      .from('contacts')
      .update(patch)
      .eq('id', id)
      .eq('account_id', ctx.accountId);
    if (error) throw error;
    return NextResponse.json({ contact: patch });
  } catch (error) {
    return toErrorResponse(error);
  }
}
