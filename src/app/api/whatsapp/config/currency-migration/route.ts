import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { metaApiBase } from '@/lib/whatsapp/meta-version'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * POST /api/whatsapp/config/currency-migration  (admin only)
 *
 * Meta Currency Migration API, with the stored system-user token:
 *   { action: 'start', currency: 'EUR' }        -> set_payment_method_migration_intent
 *   { action: 'status', migration_id: '...' }   -> GET /<migration_id>
 *   { action: 'complete', migration_id: '...' } -> resume_migration
 * Used when the messaging account cannot get a payment method in its
 * current currency (e.g. a USD account left behind by a former partner).
 * The card on the new account is added by the owner in Business Suite.
 */
// The Currency Migration API is documented on v23.0; older versions
// reject GET /<migration_id> with error 100/33.
const MIGRATION_API_VERSION = 'v23.0'

async function graph(path: string, token: string, init?: RequestInit) {
  const res = await fetch(`${metaApiBase(MIGRATION_API_VERSION)}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as {
      action?: unknown
      currency?: unknown
      migration_id?: unknown
    }

    const { data: config } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('access_token, waba_id')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!config?.access_token || !config.waba_id) {
      return NextResponse.json({ error: 'Configurazione WhatsApp incompleta.' }, { status: 400 })
    }

    let token: string
    try {
      token = decrypt(config.access_token)
    } catch {
      return NextResponse.json({ error: 'Token salvato non leggibile.' }, { status: 400 })
    }

    const migrationId =
      typeof body.migration_id === 'string' || typeof body.migration_id === 'number'
        ? String(body.migration_id).replace(/\D+/g, '')
        : ''

    let result
    if (body.action === 'start') {
      const currency =
        typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency) ? body.currency : null
      if (!currency) {
        return NextResponse.json({ error: 'Valuta non valida (es. EUR).' }, { status: 400 })
      }
      result = await graph(`${config.waba_id}/set_payment_method_migration_intent`, token, {
        method: 'POST',
        body: JSON.stringify({ currency }),
      })
    } else if (body.action === 'status' && migrationId) {
      result = await graph(migrationId, token)
    } else if (body.action === 'templates') {
      const target =
        typeof body.migration_id === 'string' && /^\d+$/.test(body.migration_id) ? body.migration_id : config.waba_id
      result = await graph(`${target}/message_templates?fields=name,status,language&limit=200`, token)
      if (result.ok && Array.isArray(result.data?.data)) {
        const rows = result.data.data as Array<{ name: string; status: string; language: string }>
        result = { ...result, data: { count: rows.length, templates: rows.map((r) => `${r.name}/${r.language}/${r.status}`) } }
      }
    } else if (body.action === 'complete' && migrationId) {
      result = await graph(`${migrationId}/resume_migration`, token, { method: 'POST' })
    } else {
      return NextResponse.json({ error: 'Azione non valida.' }, { status: 400 })
    }

    console.info('[whatsapp/currency-migration]', body.action, result.status)
    return NextResponse.json(
      { meta: result.data, waba_id: config.waba_id },
      { status: result.ok ? 200 : 502 }
    )
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in currency-migration:', error)
    return NextResponse.json({ error: 'Errore interno.' }, { status: 500 })
  }
}
