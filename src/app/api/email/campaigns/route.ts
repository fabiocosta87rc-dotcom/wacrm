import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { unknownTags } from '@/lib/email/render';
import { getSesConfig } from '@/lib/email/ses';

/** Everything the email page shows. */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin');
    const db = supabaseAdmin();
    const [campaigns, stats, tags] = await Promise.all([
      db
        .from('email_campaigns')
        .select('id, name, subject, tags, status, pause_reason, created_at, started_at')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(100),
      db.rpc('email_campaign_stats', { p_account: accountId }),
      db.rpc('email_tag_counts', { p_account: accountId }),
    ]);
    const error = campaigns.error ?? stats.error ?? tags.error;
    if (error) throw error;
    return NextResponse.json({
      ready: getSesConfig() !== null,
      campaigns: campaigns.data,
      stats: stats.data,
      tags: tags.data,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** Save a draft. Nothing is sent. */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const text = (k: string) => (typeof body[k] === 'string' ? body[k].trim() : '');
    const name = text('name');
    const subject = text('subject');
    const html = text('html');
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((t): t is string => typeof t === 'string')
      : [];
    if (!name || !subject || !html || !tags.length || html.length > 1_000_000) {
      return NextResponse.json(
        { error: 'Servono nome, oggetto, testo e almeno un gruppo' },
        { status: 400 }
      );
    }
    const unknown = unknownTags(`${subject} ${html}`);
    if (unknown.length) {
      return NextResponse.json(
        { error: `Campi non riconosciuti: ${unknown.slice(0, 5).join(' ')}` },
        { status: 400 }
      );
    }
    const { data, error } = await supabaseAdmin()
      .from('email_campaigns')
      .insert({
        account_id: ctx.accountId,
        created_by: ctx.userId,
        name: name.slice(0, 200),
        subject: subject.slice(0, 300),
        html,
        tags,
      })
      .select('id')
      .single();
    if (error) throw error;
    return NextResponse.json({ id: data.id });
  } catch (error) {
    return toErrorResponse(error);
  }
}
