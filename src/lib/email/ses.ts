import { createHash, createHmac } from 'node:crypto';

/** Amazon SES v2 over plain HTTPS, signed with Signature Version 4. */

export interface SesConfig {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  from: string;
  configurationSet: string;
  topicArn: string;
}

/** Null until every value is set: bounces must be tracked from email one. */
export function getSesConfig(env = process.env): SesConfig | null {
  const config = {
    region: env.SES_REGION?.trim() ?? '',
    accessKeyId: env.SES_ACCESS_KEY_ID?.trim() ?? '',
    secretAccessKey: env.SES_SECRET_ACCESS_KEY?.trim() ?? '',
    from: env.SES_FROM?.trim() ?? '',
    configurationSet: env.SES_CONFIGURATION_SET?.trim() ?? '',
    topicArn: env.SES_TOPIC_ARN?.trim() ?? '',
  };
  return Object.values(config).every(Boolean) ? config : null;
}

export class SesError extends Error {
  constructor(
    message: string,
    /** `stop` = the account cannot send at all; the campaign must pause. */
    readonly kind: 'throttled' | 'stop' | 'rejected'
  ) {
    super(message);
    this.name = 'SesError';
  }
}

const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data).digest();

export function signSesRequest(
  config: Pick<SesConfig, 'region' | 'accessKeyId' | 'secretAccessKey'>,
  path: string,
  body: string,
  now = new Date()
): Record<string, string> {
  const host = `email.${config.region}.amazonaws.com`;
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = stamp.slice(0, 8);
  const scope = `${day}/${config.region}/ses/aws4_request`;
  const signed = 'content-type;host;x-amz-date';
  const canonical = [
    'POST',
    path,
    '',
    'content-type:application/json',
    `host:${host}`,
    `x-amz-date:${stamp}`,
    '',
    signed,
    sha256(body),
  ].join('\n');
  const key = hmac(
    hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, day), config.region), 'ses'),
    'aws4_request'
  );
  const signature = createHmac('sha256', key)
    .update(['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n'))
    .digest('hex');
  return {
    'content-type': 'application/json',
    'x-amz-date': stamp,
    authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
  };
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl: string;
}

export async function sendSesEmail(
  config: SesConfig,
  email: OutgoingEmail
): Promise<string> {
  const path = '/v2/email/outbound-emails';
  const part = (Data: string) => ({ Data, Charset: 'UTF-8' });
  const body = JSON.stringify({
    FromEmailAddress: config.from,
    Destination: { ToAddresses: [email.to] },
    ConfigurationSetName: config.configurationSet,
    Content: {
      Simple: {
        Subject: part(email.subject),
        Body: { Html: part(email.html), Text: part(email.text) },
        Headers: [
          { Name: 'List-Unsubscribe', Value: `<${email.unsubscribeUrl}>` },
          { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
        ],
      },
    },
  });
  const res = await fetch(`https://email.${config.region}.amazonaws.com${path}`, {
    method: 'POST',
    headers: signSesRequest(config, path, body),
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    MessageId?: string;
    message?: string;
    Message?: string;
  };
  if (res.ok && payload.MessageId) return payload.MessageId;

  const type = res.headers.get('x-amzn-errortype')?.split(':')[0] ?? '';
  const message = payload.message ?? payload.Message ?? `HTTP ${res.status}`;
  // Only a clear verdict on this one message is 'rejected'. The daily quota
  // arrives as a throttling error whose text names the quota.
  const kind = /daily/i.test(message)
    ? 'stop'
    : res.status === 429 || /Throttl|TooManyRequests/i.test(type)
      ? 'throttled'
      : type === 'MessageRejected' && !/not verified/i.test(message)
        ? 'rejected'
        : 'stop';
  throw new SesError(`${type || 'SES'}: ${message}`, kind);
}
