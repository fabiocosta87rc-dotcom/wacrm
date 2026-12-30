import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { syncOptOutToBrevo } from '@/lib/contacts/brevo-opt-out';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

async function setOptOut(
  params: Promise<{ id: string }>,
  optedOutAt: string | null
) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;
    const patch = { opted_out_at: optedOutAt, opted_out_text: null };
    const { data, error } = await ctx.supabase
      .from('contacts')
      .update(patch)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('phone');
    if (error) throw error;
    if (!data?.length) {
      return NextResponse.json(
        { error: t('send.contactNotFound') },
        { status: 404 }
      );
    }
    if (optedOutAt) await syncOptOutToBrevo(data[0].phone);
    return NextResponse.json({ contact: patch });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** Record a STOP by hand (asked by phone, in the shop, in other words). */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return setOptOut(params, new Date().toISOString());
}

/** The customer agreed to hear from us again. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return setOptOut(params, null);
}
