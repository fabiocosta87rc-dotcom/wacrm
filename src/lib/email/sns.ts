import { createVerify } from 'node:crypto';

export type SnsMessage = Record<string, string | undefined>;

const FIELDS: Record<string, string[]> = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: [
    'Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type',
  ],
};

/** An https URL on Amazon's own SNS host, or null. */
export function snsUrl(value: string | undefined): URL | null {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' &&
      !url.port &&
      /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname)
      ? url
      : null;
  } catch {
    return null;
  }
}

const certs = new Map<string, string>();

async function loadCert(url: URL): Promise<string> {
  const cached = certs.get(url.href);
  if (cached) return cached;
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`SNS certificate: HTTP ${res.status}`);
  const pem = await res.text();
  if (certs.size > 10) certs.clear();
  certs.set(url.href, pem);
  return pem;
}

export async function verifySns(
  msg: SnsMessage,
  topicArn: string,
  getCert: (url: URL) => Promise<string> = loadCert
): Promise<boolean> {
  const fields = FIELDS[msg.Type ?? ''];
  const certUrl = snsUrl(msg.SigningCertURL);
  if (!fields || !certUrl || !msg.Signature || msg.TopicArn !== topicArn) return false;
  if (!certUrl.pathname.endsWith('.pem')) return false;
  const algorithm = { '1': 'RSA-SHA1', '2': 'RSA-SHA256' }[msg.SignatureVersion ?? ''];
  if (!algorithm) return false;
  const text = fields
    .filter((f) => msg[f] !== undefined)
    .map((f) => `${f}\n${msg[f]}\n`)
    .join('');
  return createVerify(algorithm)
    .update(text)
    .verify(await getCert(certUrl), msg.Signature, 'base64');
}

/** The change to store for an SES event, or null when it needs none. */
export function readSesEvent(
  message: string
): { messageId: string; event: 'delivered' | 'bounced' | 'complained' } | null {
  const data = JSON.parse(message) as {
    eventType?: string;
    bounce?: { bounceType?: string };
    mail?: { messageId?: string };
  };
  const messageId = data.mail?.messageId;
  if (!messageId) return null;
  if (data.eventType === 'Delivery') return { messageId, event: 'delivered' };
  if (data.eventType === 'Complaint') return { messageId, event: 'complained' };
  // Transient bounces (full mailbox) keep the address.
  if (data.eventType === 'Bounce' && data.bounce?.bounceType === 'Permanent')
    return { messageId, event: 'bounced' };
  return null;
}
