import { describe, expect, it } from 'vitest'
import {
  PUSH_BODY_MAX_CHARS,
  buildPushPayload,
  isGoneStatus,
  parseSubscription,
  readVapidConfig,
  urlBase64ToUint8Array,
} from './push-config'

describe('readVapidConfig', () => {
  it('is off without both keys', () => {
    expect(readVapidConfig({})).toBeNull()
    expect(readVapidConfig({ VAPID_PUBLIC_KEY: 'a' })).toBeNull()
    expect(readVapidConfig({ VAPID_PRIVATE_KEY: 'b' })).toBeNull()
  })

  it('uses VAPID_SUBJECT, else the https site URL, else a safe mailto', () => {
    const base = { VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b' }
    expect(readVapidConfig({ ...base, VAPID_SUBJECT: 'mailto:x@y.it' })?.subject).toBe('mailto:x@y.it')
    expect(readVapidConfig({ ...base, NEXT_PUBLIC_SITE_URL: 'https://crm.test' })?.subject).toBe('https://crm.test')
    expect(readVapidConfig({ ...base, NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' })?.subject).toBe(
      'mailto:noreply@example.com',
    )
  })
})

describe('isGoneStatus', () => {
  it('treats only 404 and 410 as a dead subscription', () => {
    expect(isGoneStatus(404)).toBe(true)
    expect(isGoneStatus(410)).toBe(true)
    expect(isGoneStatus(500)).toBe(false)
    expect(isGoneStatus(undefined)).toBe(false)
  })
})

describe('buildPushPayload', () => {
  it('truncates long bodies and keeps same-origin paths', () => {
    const p = JSON.parse(
      buildPushPayload({ title: 'Anna', body: 'x'.repeat(500), url: '/inbox?c=1', tag: 't' }),
    )
    expect(p.body.length).toBe(PUSH_BODY_MAX_CHARS)
    expect(p.body.endsWith('…')).toBe(true)
    expect(p.url).toBe('/inbox?c=1')
  })

  it('never lets the notification open another site', () => {
    for (const url of ['https://evil.test', '//evil.test', 'javascript:alert(1)']) {
      expect(JSON.parse(buildPushPayload({ title: 'a', body: 'b', url, tag: 't' })).url).toBe('/inbox')
    }
  })
})

describe('parseSubscription', () => {
  const ok = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } }
  it('accepts a PushSubscription.toJSON() shape', () => {
    expect(parseSubscription(ok)).toEqual({ endpoint: ok.endpoint, p256dh: 'p', auth: 'a' })
  })
  it('rejects missing keys and non-https endpoints', () => {
    expect(parseSubscription(null)).toBeNull()
    expect(parseSubscription({ ...ok, endpoint: 'http://push.example' })).toBeNull()
    expect(parseSubscription({ endpoint: ok.endpoint, keys: {} })).toBeNull()
  })
})

describe('urlBase64ToUint8Array', () => {
  it('decodes base64url without padding', () => {
    expect(Array.from(urlBase64ToUint8Array('AQID-_8'))).toEqual([1, 2, 3, 251, 255])
  })
})
