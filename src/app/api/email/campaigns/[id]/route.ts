import { after, NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { trackEmail } from '@/lib/campaigns/links';
import { deliverCampaign, unsubscribeUrl } from '@/lib/email/deliver';
import { renderEmail } from '@/lib/email/render';
import { getSesConfig, sendSesEmail } from '@/lib/email/ses';

type Context = { params: Promise<{ id: string }> };

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * `count` says who would get it, `test` sends to the signed-in admin,
 * `send` starts or resumes, `pause` stops after the current batch.
 */
export async function POST(request: Request, { params }: Context) {
  try {
    const ctx = await requireRole('admin');
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      expected?: number;
    };
    const db = supabaseAdmin();
    const { data: campaign, error } = await db
      .from('email_campaigns')
      .select('id, subject, html, tags, status')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (error) throw error;
    if (!campaign) return fail('Campagna non trovata', 404);

    if (body.action === 'pause') {
      const { error: pauseError } = await db
        .from('email_campaigns')
        .update({ status: 'paused', pause_reason: 'manual' })
        .eq('id', id)
        .eq('status', 'sending');
      if (pauseError) throw pauseError;
      return NextResponse.json({ ok: true });
    }

    const audience = async () => {
      const { data, error: countError } = await db.rpc('email_audience_count', {
        p_account: ctx.accountId,
        p_tags: campaign.tags,
      });
      if (countError) throw countError;
      return data as number;
    };
    if (body.action === 'count') return NextResponse.json({ count: await audience() });

    const ses = getSesConfig();
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
    if (!ses || !siteUrl) return fail('Amazon SES non è ancora collegato', 503);

    if (body.action === 'test') {
      const { data: auth } = await ctx.supabase.auth.getUser();
      const to = auth.user?.email;
      if (!to) return fail('Il tuo utente non ha un indirizzo email');
      const link = unsubscribeUrl(siteUrl, 'prova');
      const email = renderEmail(campaign, { name: 'Prova' }, link);
      await sendSesEmail(ses, {
        to,
        unsubscribeUrl: link,
        ...email,
        subject: `[PROVA] ${email.subject}`,
      });
      return NextResponse.json({ to });
    }

    if (body.action === 'send') {
      // The number the person confirmed must still be the real one.
      if (campaign.status === 'draft') {
        const count = await audience();
        if (count !== body.expected)
          return fail(`I destinatari ora sono ${count}: controlla e conferma di nuovo`, 409);
      }
      const { data: pending, error: startError } = await db.rpc('email_campaign_start', {
        p_campaign: id,
        p_account: ctx.accountId,
      });
      if (startError) throw startError;
      if (pending === null) return fail('La campagna è già in invio o già inviata', 409);
      if (pending === 0 && campaign.status === 'draft') return fail('Nessun destinatario');
      after(async () =>
        deliverCampaign(db, ses, siteUrl, await trackEmail(db, ctx.accountId, siteUrl, campaign))
      );
      return NextResponse.json({ pending });
    }
    return fail('Azione non valida');
  } catch (error) {
    if (error instanceof Error && error.name === 'SesError') return fail(error.message, 502);
    return toErrorResponse(error);
  }
}
