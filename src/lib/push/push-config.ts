/**
 * Pure helpers for Web Push — no Node or browser globals, so they are
 * unit-testable and importable from both the server and the client.
 */

export interface VapidConfig {
  publicKey: string
  privateKey: string
  subject: string
}

/**
 * Reads the VAPID key pair from the environment. Returns null (push
 * disabled, nothing breaks) when either key is missing.
 *
 *   VAPID_PUBLIC_KEY   base64url public key (also served to the browser)
 *   VAPID_PRIVATE_KEY  base64url private key — server only
 *   VAPID_SUBJECT      mailto: or https: contact; defaults to the site URL
 */
export function readVapidConfig(
  env: Record<string, string | undefined>,
): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = env.VAPID_PRIVATE_KEY?.trim()
  if (!publicKey || !privateKey) return null
  const rawSubject = env.VAPID_SUBJECT?.trim() || env.NEXT_PUBLIC_SITE_URL?.trim() || ''
  const subject = /^(mailto:|https:\/\/)/.test(rawSubject)
    ? rawSubject
    : 'mailto:noreply@example.com'
  return { publicKey, privateKey, subject }
}

/** 404 / 410 from the push service: the subscription is dead. */
export function isGoneStatus(status: number | undefined): boolean {
  return status === 404 || status === 410
}

export interface PushPayload {
  title: string
  body: string
  /** Same-origin path the notification click opens. */
  url: string
  /** Collapses repeated alerts for the same conversation. */
  tag: string
}

/** Push services cap payloads at ~4 KB; keep well under it. */
export const PUSH_BODY_MAX_CHARS = 180

export function buildPushPayload(p: PushPayload): string {
  const body =
    p.body.length > PUSH_BODY_MAX_CHARS
      ? `${p.body.slice(0, PUSH_BODY_MAX_CHARS - 1).trimEnd()}…`
      : p.body
  // Only same-origin relative paths: the service worker must never be
  // told to open an arbitrary site.
  const url = p.url.startsWith('/') && !p.url.startsWith('//') ? p.url : '/inbox'
  return JSON.stringify({ title: p.title.slice(0, 80), body, url, tag: p.tag })
}

/** Subscription JSON as produced by PushSubscription.toJSON(). */
export interface SubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
}

export function parseSubscription(raw: unknown): SubscriptionInput | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  const endpoint = typeof r.endpoint === 'string' ? r.endpoint.trim() : ''
  const p256dh = typeof r.keys?.p256dh === 'string' ? r.keys.p256dh : ''
  const auth = typeof r.keys?.auth === 'string' ? r.keys.auth : ''
  if (!endpoint.startsWith('https://') || endpoint.length > 2048) return null
  if (!p256dh || !auth || p256dh.length > 256 || auth.length > 64) return null
  return { endpoint, p256dh, auth }
}

/** base64url → Uint8Array, for PushManager.subscribe's applicationServerKey. */
export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const normal = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(normal)
  const out = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
