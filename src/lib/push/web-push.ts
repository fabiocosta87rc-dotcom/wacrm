import webpush from 'web-push'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import {
  DEFAULT_NOTIFICATION_LABELS,
  buildNotificationContent,
  conversationHref,
  pickContactDisplayName,
  type NotifiableMessage,
  type NotificationLabels,
} from '@/lib/notifications/browser-notify'
import { buildPushPayload, isGoneStatus, readVapidConfig } from './push-config'

/**
 * Server-side Web Push for new inbound customer messages.
 *
 * Called from the WhatsApp webhook (inside its `after()` block) once a
 * genuinely new customer message has been stored. Sends one push to
 * every subscribed device of the account, so the installed app / phone
 * rings even with no tab open. Never throws: a push failure must not
 * break the webhook pipeline.
 */

let configured = false

function ensureConfigured(): boolean {
  const cfg = readVapidConfig(process.env)
  if (!cfg) return false
  if (!configured) {
    webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey)
    configured = true
  }
  return true
}

function serverLabels(): NotificationLabels {
  try {
    const t = getT('Settings.browserNotifications.labels')
    return {
      fallbackTitle: t('fallbackTitle'),
      image: t('image'),
      audio: t('audio'),
      video: t('video'),
      document: t('document'),
      location: t('location'),
      template: t('template'),
    }
  } catch {
    return DEFAULT_NOTIFICATION_LABELS
  }
}

interface PushSubscriptionRow {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

/**
 * Test push to ONE of the caller's own devices (Settings → "Send test").
 * Returns false when push is not configured or the device is unknown.
 */
export async function sendTestPushToDevice(
  userId: string,
  endpoint: string,
  content: { title: string; body: string },
): Promise<boolean> {
  if (!ensureConfigured()) return false
  const admin = supabaseAdmin()
  const { data } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId)
    .eq('endpoint', endpoint)
    .maybeSingle()
  const s = data as PushSubscriptionRow | null
  if (!s) return false
  try {
    await webpush.sendNotification(
      { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
      buildPushPayload({ ...content, url: '/inbox', tag: 'wacrm-test-push' }),
      { TTL: 60, urgency: 'high' },
    )
    return true
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode
    if (isGoneStatus(status)) await admin.from('push_subscriptions').delete().eq('id', s.id)
    console.error('[push] test send failed:', status ?? err)
    return false
  }
}

export async function sendInboundMessagePush(input: {
  accountId: string
  conversationId: string
  message: NotifiableMessage
  contact: { name?: string | null; wa_username?: string | null; phone?: string | null } | null
}): Promise<void> {
  try {
    if (!ensureConfigured()) return

    const admin = supabaseAdmin()
    const { data, error } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('account_id', input.accountId)
    if (error) {
      console.error('[push] could not load subscriptions:', error.message)
      return
    }
    const subs = (data ?? []) as PushSubscriptionRow[]
    if (subs.length === 0) return

    const content = buildNotificationContent(
      input.message,
      pickContactDisplayName(input.contact),
      serverLabels(),
    )
    const payload = buildPushPayload({
      title: content.title,
      body: content.body,
      url: conversationHref(input.conversationId),
      tag: `wacrm-conv-${input.conversationId}`,
    })

    const gone: string[] = []
    const used: string[] = []
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
            { TTL: 60 * 60 * 24, urgency: 'high', timeout: 5000 },
          )
          used.push(s.id)
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode
          if (isGoneStatus(status)) {
            gone.push(s.id)
          } else {
            console.error('[push] send failed:', status ?? err)
          }
        }
      }),
    )

    // Expired / unsubscribed devices: drop them so we stop trying.
    if (gone.length > 0) {
      await admin.from('push_subscriptions').delete().in('id', gone)
    }
    if (used.length > 0) {
      await admin
        .from('push_subscriptions')
        .update({ last_used_at: new Date().toISOString() })
        .in('id', used)
    }
  } catch (err) {
    console.error('[push] unexpected error:', err)
  }
}
