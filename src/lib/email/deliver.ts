import type { SupabaseClient } from '@supabase/supabase-js';

import { renderEmail } from './render';
import { SesError, sendSesEmail, type SesConfig } from './ses';

const BATCH = 10;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const unsubscribeUrl = (siteUrl: string, token: string) =>
  `${siteUrl}/api/email/unsubscribe/${token}`;

/**
 * Send a campaign until nobody is pending or it stops being 'sending'
 * (paused by a person, by the bounce guard, or by an SES refusal).
 */
export async function deliverCampaign(
  db: SupabaseClient,
  ses: SesConfig,
  siteUrl: string,
  campaign: { id: string; subject: string; html: string },
  pauseMs = 1000
): Promise<void> {
  const pause = async (reason: string) => {
    const { error } = await db
      .from('email_campaigns')
      .update({ status: 'paused', pause_reason: reason.slice(0, 300) })
      .eq('id', campaign.id)
      .eq('status', 'sending');
    if (error) console.error('[email] pausing failed:', error.message);
  };
  const mark = async (id: string, patch: Record<string, unknown>) => {
    const { error } = await db
      .from('email_sends')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw new Error(error.message);
  };

  try {
    for (;;) {
      const { data, error } = await db.rpc('email_claim_sends', {
        p_campaign: campaign.id,
        p_limit: BATCH,
      });
      if (error) throw new Error(error.message);
      const batch = (data ?? []) as {
        id: string;
        email: string;
        name: string;
        token: string;
      }[];
      if (!batch.length) break;

      let stop: string | null = null;
      let slowDown = false;
      await Promise.all(
        batch.map(async (row) => {
          try {
            const link = unsubscribeUrl(siteUrl, row.token);
            const messageId = await sendSesEmail(ses, {
              to: row.email,
              unsubscribeUrl: link,
              ...renderEmail(campaign, row, link),
            });
            await mark(row.id, { status: 'sent', ses_message_id: messageId });
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (err instanceof SesError && err.kind !== 'rejected') {
              // Refused before sending: safe to put back in the queue.
              if (err.kind === 'stop') stop = message;
              else slowDown = true;
              await mark(row.id, { status: 'pending' });
            } else {
              // Rejected, or no answer: it may have left, so never retry.
              await mark(row.id, { status: 'failed', error: message.slice(0, 300) });
            }
          }
        })
      );
      if (stop) return await pause(stop);
      await wait(slowDown ? pauseMs * 5 : pauseMs);
    }

    // Leaves a paused campaign alone.
    const { error } = await db
      .from('email_campaigns')
      .update({ status: 'sent', finished_at: new Date().toISOString() })
      .eq('id', campaign.id)
      .eq('status', 'sending');
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error('[email] campaign stopped:', err);
    await pause(err instanceof Error ? err.message : 'error');
  }
}
