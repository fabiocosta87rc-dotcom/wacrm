/**
 * Carry a STOP over to Brevo, where email campaigns are sent, by marking
 * the contact as unsubscribed from emails.
 *
 * Off unless BREVO_API_KEY is set. Never throws: the STOP is already
 * stored in the CRM. There is deliberately no reverse call, because the
 * person may also have unsubscribed in Brevo on their own.
 */
export async function syncOptOutToBrevo(
  phone: string | null | undefined
): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  const digits = phone?.replace(/\D/g, '');
  if (!apiKey || !digits) return;

  try {
    // Brevo keeps the number under SMS, WhatsApp, or both.
    for (const type of ['phone_id', 'whatsapp_id']) {
      const res = await fetch(
        `https://api.brevo.com/v3/contacts/${encodeURIComponent(`+${digits}`)}?identifierType=${type}`,
        {
          method: 'PUT',
          headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ emailBlacklisted: true }),
          signal: AbortSignal.timeout(8000),
        }
      );
      if (res.ok) return;
      if (res.status !== 404) {
        console.error('[opt-out] Brevo sync failed: HTTP', res.status);
        return;
      }
    }
  } catch (error) {
    console.error(
      '[opt-out] Brevo sync failed:',
      error instanceof Error ? error.message : error
    );
  }
}
