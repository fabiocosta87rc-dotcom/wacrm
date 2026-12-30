import { createSign, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deliverCampaign } from './deliver';
import { parseEmailCsv } from './parse-csv';
import { renderEmail, unknownTags } from './render';
import { getSesConfig, sendSesEmail, signSesRequest, type SesConfig } from './ses';
import { readSesEvent, snsUrl, verifySns } from './sns';

const ses: SesConfig = {
  region: 'eu-west-1',
  accessKeyId: 'AKID',
  secretAccessKey: 'secret',
  from: 'Centro <info@example.com>',
  configurationSet: 'crm',
  topicArn: 'arn:aws:sns:eu-west-1:1:ses',
};

afterEach(() => vi.unstubAllGlobals());

function respond(status: number, body: unknown, type?: string) {
  const f = vi.fn(async (..._a: [string, RequestInit]) => {
    void _a;
    return Response.json(body, {
      status,
      headers: type ? { 'x-amzn-errortype': type } : undefined,
    });
  });
  vi.stubGlobal('fetch', f);
  return f;
}
const mail = { to: 'a@b.it', subject: 's', html: 'h', text: 't', unsubscribeUrl: 'https://x/u' };

describe('ses', () => {
  it('is off until every value is set', () => {
    expect(getSesConfig({ SES_REGION: 'eu-west-1' } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });

  it('signs like the official AWS library', () => {
    const at = new Date('2026-12-30T09:00:00.000Z');
    const a = signSesRequest(ses, '/v2/email/outbound-emails', '{}', at);
    expect(a['x-amz-date']).toBe('20261230T090000Z');
    // Reference value computed with AWS's own botocore.
    expect(a.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKID/20261230/eu-west-1/ses/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=101a077ba3dd3fa2ca911162d41d9911e112e1ad58dea37bd8b5fd632aefa535'
    );
    expect(signSesRequest(ses, '/v2/email/outbound-emails', '{"a":1}', at).authorization).not.toBe(a.authorization);
  });

  it('adds the one-click unsubscribe headers', async () => {
    const f = respond(200, { MessageId: 'm1' });
    expect(await sendSesEmail(ses, mail)).toBe('m1');
    const body = JSON.parse(f.mock.calls[0][1].body as string);
    expect(body.Content.Simple.Headers).toEqual([
      { Name: 'List-Unsubscribe', Value: '<https://x/u>' },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ]);
    expect(body.ConfigurationSetName).toBe('crm');
  });

  it.each([
    [429, 'TooManyRequestsException', 'Maximum sending rate exceeded.', 'throttled'],
    [429, 'TooManyRequestsException', 'Daily message quota exceeded.', 'stop'],
    [400, 'SendingPausedException', 'paused', 'stop'],
    [400, 'MessageRejected', 'Email address is not verified.', 'stop'],
    [400, 'MessageRejected', 'Illegal address', 'rejected'],
  ])('%s %s "%s" is %s', async (status, type, message, kind) => {
    respond(status, { message }, type);
    await expect(sendSesEmail(ses, mail)).rejects.toMatchObject({ kind });
  });
});

describe('render', () => {
  it('fills the name, escapes it, and adds one unsubscribe link', () => {
    const r = renderEmail(
      { subject: 'Ciao {{nome}}', html: "<body><p>Ciao {{ contact.FIRSTNAME | default : '' }}</p></body>" },
      { name: '<Ada> Rossi' },
      'https://x/u'
    );
    expect(r.subject).toBe('Ciao <Ada>');
    expect(r.html).toContain('Ciao &#60;Ada&#62;');
    expect(r.html.match(/https:\/\/x\/u/g)).toHaveLength(1);
    expect(r.html).toMatch(/Disiscriviti<\/a><\/div><\/body>$/);
    expect(r.text).toContain('(https://x/u)');
  });
  it('keeps a link the author placed, and reports unknown tags', () => {
    const r = renderEmail({ subject: 's', html: '<a href="{{ unsubscribe }}">via</a>' }, { name: '' }, 'https://x/u');
    expect(r.html).toBe('<a href="https://x/u">via</a>');
    expect(unknownTags('{{nome}} {{ mirror }} {% if x %}')).toEqual(['{{ mirror }}', '{% if x %}']);
  });
});

describe('parseEmailCsv', () => {
  it('reads a Brevo-style export', () => {
    const r = parseEmailCsv(
      '\uFEFFCONTACT ID;EMAIL;FIRSTNAME;LASTNAME;SMS;EMAIL_BLACKLISTED\r\n1;Ada@X.it;"Ada; M.";Rossi;+39 333 1;1\r\n2;b@x.it;;;0039444;0\n3;;Solo;Tel;39;0\n'
    );
    expect(r).toEqual({
      hasStatus: true,
      invalid: 1,
      rows: [
        { email: 'ada@x.it', name: 'Ada; M. Rossi', phone: '393331', unsubscribed: true },
        { email: 'b@x.it', name: '', phone: '39444', unsubscribed: false },
      ],
    });
  });
  it('refuses a file without emails and says when the status is missing', () => {
    expect(parseEmailCsv('nome,telefono\na,1')).toBeNull();
    expect(parseEmailCsv('email\na@b.it')?.hasStatus).toBe(false);
  });
});

describe('sns', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
  const base = {
    Type: 'Notification',
    MessageId: 'i',
    Message: '{}',
    Timestamp: 't',
    TopicArn: ses.topicArn,
    SignatureVersion: '2',
    SigningCertURL: 'https://sns.eu-west-1.amazonaws.com/c.pem',
  };
  const text = `Message\n{}\nMessageId\ni\nTimestamp\nt\nTopicArn\n${ses.topicArn}\nType\nNotification\n`;
  const Signature = createSign('RSA-SHA256').update(text).sign(privateKey, 'base64');
  const cert = async () => pem;

  it('accepts a genuine message and refuses a changed or foreign one', async () => {
    expect(await verifySns({ ...base, Signature }, ses.topicArn, cert)).toBe(true);
    expect(await verifySns({ ...base, Signature, Message: '{"x":1}' }, ses.topicArn, cert)).toBe(false);
    expect(await verifySns({ ...base, Signature }, 'arn:other', cert)).toBe(false);
  });
  it('only trusts Amazon SNS hosts', () => {
    expect(snsUrl('https://sns.eu-west-1.amazonaws.com/x')).not.toBeNull();
    expect(snsUrl('https://sns.eu-west-1.amazonaws.com.evil.it/x')).toBeNull();
    expect(snsUrl('http://sns.eu-west-1.amazonaws.com/x')).toBeNull();
  });
  it('drops the address only on a permanent bounce', () => {
    const ev = (bounceType: string) =>
      readSesEvent(JSON.stringify({ eventType: 'Bounce', bounce: { bounceType }, mail: { messageId: 'm' } }));
    expect(ev('Permanent')).toEqual({ messageId: 'm', event: 'bounced' });
    expect(ev('Transient')).toBeNull();
  });
});

describe('deliverCampaign', () => {
  function fakeDb(batches: unknown[][]) {
    const updates: { table: string; patch: Record<string, unknown> }[] = [];
    const db = {
      rpc: async () => ({ data: batches.shift() ?? [], error: null }),
      from: (table: string) => ({
        update: (patch: Record<string, unknown>) => {
          updates.push({ table, patch });
          const b = { eq: () => b, then: (r: (v: unknown) => unknown) => r({ error: null }) };
          return b;
        },
      }),
    };
    return { db: db as never, updates };
  }
  const row = { id: 's1', email: 'a@b.it', name: 'Ada', token: 't' };
  const campaign = { id: 'c', subject: 's', html: 'h' };

  it('records the message id and finishes', async () => {
    respond(200, { MessageId: 'm1' });
    const { db, updates } = fakeDb([[row]]);
    await deliverCampaign(db, ses, 'https://crm', campaign, 0);
    expect(updates[0].patch).toMatchObject({ status: 'sent', ses_message_id: 'm1' });
    expect(updates[1]).toMatchObject({ table: 'email_campaigns', patch: { status: 'sent' } });
  });
  it('pauses and requeues when Amazon stops the account', async () => {
    respond(400, { message: 'paused' }, 'SendingPausedException');
    const { db, updates } = fakeDb([[row], [row]]);
    await deliverCampaign(db, ses, 'https://crm', campaign, 0);
    expect(updates.map((u) => u.patch.status)).toEqual(['pending', 'paused']);
  });
  it('never retries when the outcome is unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('timeout'); }));
    const { db, updates } = fakeDb([[row]]);
    await deliverCampaign(db, ses, 'https://crm', campaign, 0);
    expect(updates[0].patch.status).toBe('failed');
  });
});
