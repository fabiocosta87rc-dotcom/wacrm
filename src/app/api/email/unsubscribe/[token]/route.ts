import { supabaseAdmin } from '@/lib/flows/admin-client';

type Context = { params: Promise<{ token: string }> };

const page = (body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Disiscrizione</title><body style="font:17px/1.5 system-ui,sans-serif;max-width:28rem;margin:15vh auto;padding:0 1.5rem;text-align:center;color:#222">${body}`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'referrer-policy': 'no-referrer',
      },
    }
  );

/** Asks first: mail scanners open every link, and must not unsubscribe. */
export async function GET() {
  return page(
    `<h1 style="font-size:1.4rem">Vuoi disiscriverti?</h1><p>Non riceverai più le nostre email con novità e offerte.</p><form method="post"><button style="font:inherit;padding:.7rem 1.4rem;border:0;border-radius:.5rem;background:#222;color:#fff;cursor:pointer">Sì, disiscrivimi</button></form>`
  );
}

/** The button above, and the one-click button in Gmail and others. */
export async function POST(_request: Request, { params }: Context) {
  const { token } = await params;
  if (/^[0-9a-f-]{36}$/i.test(token)) {
    const { error } = await supabaseAdmin()
      .from('email_contacts')
      .update({ status: 'unsubscribed', status_at: new Date().toISOString() })
      .eq('token', token)
      // Asking again renews the date; bounces and complaints keep theirs.
      .in('status', ['subscribed', 'unsubscribed']);
    if (error) {
      console.error('[email] unsubscribe failed:', error.message);
      return page('<h1 style="font-size:1.4rem">Qualcosa non ha funzionato</h1><p>Riprova tra qualche minuto.</p>', 500);
    }
  }
  return page('<h1 style="font-size:1.4rem">Fatto</h1><p>Non riceverai più le nostre email.</p>');
}
