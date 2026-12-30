import { supabaseAdmin } from '@/lib/flows/admin-client';
import { getSesConfig } from '@/lib/email/ses';
import { readSesEvent, snsUrl, verifySns, type SnsMessage } from '@/lib/email/sns';

/** Deliveries, bounces and complaints, pushed by Amazon SNS. */
export async function POST(request: Request) {
  const ses = getSesConfig();
  if (!ses) return new Response('Not configured', { status: 503 });

  const raw = await request.text();
  if (raw.length > 300_000) return new Response('Too large', { status: 413 });
  let msg: SnsMessage;
  try {
    msg = JSON.parse(raw);
    if (!(await verifySns(msg, ses.topicArn)))
      return new Response('Forbidden', { status: 403 });
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  if (msg.Type === 'SubscriptionConfirmation') {
    const url = snsUrl(msg.SubscribeURL);
    const res = url && (await fetch(url, { redirect: 'error' }));
    return new Response(null, { status: res?.ok ? 200 : 502 });
  }

  let change;
  try {
    change = readSesEvent(msg.Message ?? '');
  } catch {
    return new Response(null, { status: 200 }); // SES's plain-text test message
  }
  if (change) {
    const { data, error } = await supabaseAdmin()
      .from('email_sends')
      .select('id')
      .eq('ses_message_id', change.messageId)
      .maybeSingle();
    if (!error && data) {
      const { error: applyError } = await supabaseAdmin().rpc('email_apply_event', {
        p_message_id: change.messageId,
        p_event: change.event,
      });
      if (!applyError) return new Response(null, { status: 200 });
      console.error('[email] event failed:', applyError.message);
      return new Response('Retry', { status: 500 });
    }
    // The event can outrun our own write of the message id. SNS retries;
    // test emails have no row and simply exhaust the retries.
    return new Response('Retry', { status: 500 });
  }
  return new Response(null, { status: 200 });
}
