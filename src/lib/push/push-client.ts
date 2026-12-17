'use client'

import { urlBase64ToUint8Array } from './push-config'

/**
 * Browser side of Web Push: service worker registration and the
 * subscribe / unsubscribe round-trip with /api/push/subscribe.
 */

/** Device flag: push is on here, so the in-tab alerts stay quiet (no doubles). */
export const PUSH_ENABLED_STORAGE_KEY = 'wacrm:push-enabled'

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

/** iPhone / iPad Safari only allows push inside the installed home-screen app. */
export function needsInstallForPush(): boolean {
  if (typeof window === 'undefined') return false
  const ua = navigator.userAgent
  const iOS = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
  if (!iOS) return false
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return !standalone
}

export function readPushEnabledFlag(): boolean {
  try {
    return window.localStorage.getItem(PUSH_ENABLED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function writePushEnabledFlag(on: boolean) {
  try {
    if (on) window.localStorage.setItem(PUSH_ENABLED_STORAGE_KEY, '1')
    else window.localStorage.removeItem(PUSH_ENABLED_STORAGE_KEY)
  } catch {
    /* private mode: the flag is only a de-duplication hint */
  }
}

/** Rejects after ms, so a stuck browser API cannot spin the UI forever. */
function withTimeout<T>(p: Promise<T>, ms: number, step: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(`[push] timeout: ${step}`)), ms)
    p.then(
      (v) => { clearTimeout(id); resolve(v) },
      (e) => { clearTimeout(id); reject(e) },
    )
  })
}

/** Last failing step of enablePush, shown on screen so a phone can be diagnosed without a console. */
let lastPushError = ''
export function getLastPushError(): string {
  return lastPushError
}
function failStep(step: string, err?: unknown): void {
  const msg = err instanceof Error ? err.message : err ? String(err) : ''
  lastPushError = msg ? `${step}: ${msg}` : step
  console.error('[push]', lastPushError)
}

export async function registerPushWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null
  try {
    await withTimeout(navigator.serviceWorker.register('/sw.js', { scope: '/' }), 15000, 'service worker register')
    return await withTimeout(navigator.serviceWorker.ready, 15000, 'service worker ready')
  } catch (err) {
    failStep('registrazione service worker', err)
    return null
  }
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  const reg = await registerPushWorker()
  if (!reg) return null
  let sub: PushSubscription | null = null
  try {
    sub = await withTimeout(reg.pushManager.getSubscription(), 15000, 'getSubscription')
  } catch (err) {
    failStep('lettura iscrizione', err)
    return null
  }
  writePushEnabledFlag(Boolean(sub))
  return sub
}

export type EnableResult = 'ok' | 'denied' | 'not-configured' | 'unsupported' | 'error'

export async function enablePush(): Promise<EnableResult> {
  if (!isPushSupported()) return 'unsupported'
  // Ask first, before any await on the network: iOS only shows the
  // prompt while the tap that triggered it is still "fresh".
  lastPushError = ''
  // Already granted (e.g. an Android app that delegates notifications):
  // skip the prompt, which in some Android web-app shells never resolves.
  let permission: NotificationPermission = Notification.permission
  if (permission !== 'granted') {
    try {
      permission = await withTimeout(Notification.requestPermission(), 30000, 'nessuna risposta')
    } catch (err) {
      failStep('richiesta permesso', err)
      return 'error'
    }
  }
  if (permission === 'denied') return 'denied'
  // Prompt dismissed without an answer: not blocked, just not enabled.
  if (permission !== 'granted') {
    failStep(`permesso «${permission}»`)
    return 'error'
  }

  const keyRes = await fetch('/api/push/subscribe', { credentials: 'include' })
  if (!keyRes.ok) {
    failStep(`chiave server (HTTP ${keyRes.status})`)
    return 'error'
  }
  const { publicKey } = (await keyRes.json()) as { publicKey: string | null }
  if (!publicKey) return 'not-configured'

  const reg = await registerPushWorker()
  if (!reg) return 'error'
  let sub: PushSubscription | null
  try {
    sub = await withTimeout(reg.pushManager.getSubscription(), 15000, 'getSubscription')
    if (!sub) {
      sub = await withTimeout(
        reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }),
        20000,
        'pushManager.subscribe',
      )
    }
  } catch (err) {
    failStep('iscrizione push', err)
    return 'error'
  }
  const save = await fetch('/api/push/subscribe', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  })
  if (!save.ok) {
    failStep(`salvataggio sul server (HTTP ${save.status})`)
    return 'error'
  }
  writePushEnabledFlag(true)
  return 'ok'
}

/**
 * Run once when the app opens. If this device had push on, make sure the
 * subscription still exists and the server still knows it; otherwise drop
 * the local flag so in-tab alerts take over instead of the device going
 * silent. Never prompts.
 */
export async function syncPushSubscription(): Promise<void> {
  if (!isPushSupported()) return
  let flagged = false
  try {
    flagged = window.localStorage.getItem(PUSH_ENABLED_STORAGE_KEY) === '1'
  } catch {
    return
  }
  if (!flagged) return
  try {
    const sub = await getCurrentPushSubscription() // refreshes the flag
    if (!sub || Notification.permission !== 'granted') {
      writePushEnabledFlag(false)
      return
    }
    await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    })
  } catch {
    /* offline: try again next time the app opens */
  }
}

export async function disablePush(): Promise<void> {
  const reg = await registerPushWorker()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await fetch('/api/push/subscribe', {
      method: 'DELETE',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {})
    await sub.unsubscribe().catch(() => false)
  }
  writePushEnabledFlag(false)
}

export async function sendTestPush(): Promise<boolean> {
  const sub = await getCurrentPushSubscription()
  if (!sub) return false
  const res = await fetch('/api/push/test', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  })
  return res.ok
}
