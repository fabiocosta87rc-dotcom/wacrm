import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  MetaApiError,
  requestVerificationCode,
  submitVerificationCode,
} from '@/lib/whatsapp/meta-api'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * POST /api/whatsapp/config/verify-number
 *
 * Re-verifies the saved business number with Meta using the stored token:
 *   { action: 'request', method: 'SMS' | 'VOICE' }  -> Meta sends a code
 *   { action: 'verify', code: '123456' }            -> confirm the code
 * After a successful verify the owner saves the PIN again to /register.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as {
      action?: unknown
      method?: unknown
      code?: unknown
    }

    const { data: config } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('access_token, phone_number_id')
      .eq('account_id', accountId)
      .maybeSingle()

    if (!config?.access_token || !config.phone_number_id) {
      return NextResponse.json(
        { error: 'Configurazione WhatsApp mancante: salva prima le credenziali.' },
        { status: 400 }
      )
    }

    let accessToken: string
    try {
      accessToken = decrypt(config.access_token)
    } catch {
      return NextResponse.json(
        { error: 'Token salvato non leggibile: inseriscilo di nuovo e salva.' },
        { status: 400 }
      )
    }

    try {
      if (body.action === 'request') {
        const method = body.method === 'VOICE' ? 'VOICE' : 'SMS'
        await requestVerificationCode({
          phoneNumberId: config.phone_number_id,
          accessToken,
          method,
        })
        return NextResponse.json({ success: true, method })
      }
      if (body.action === 'verify') {
        const code = typeof body.code === 'string' ? body.code.replace(/\D+/g, '') : ''
        if (!/^\d{6}$/.test(code)) {
          return NextResponse.json({ error: 'Il codice deve avere 6 cifre.' }, { status: 400 })
        }
        await submitVerificationCode({ phoneNumberId: config.phone_number_id, accessToken, code })
        return NextResponse.json({ success: true })
      }
      return NextResponse.json({ error: 'Azione non valida.' }, { status: 400 })
    } catch (err) {
      const meta = err instanceof MetaApiError ? err : null
      console.error('[whatsapp/verify-number] Meta failed:', meta?.message ?? err)
      return NextResponse.json(
        {
          error: [meta?.message, meta?.details].filter(Boolean).join(' — ') || 'Meta non ha accettato la richiesta.',
          meta: meta ? { code: meta.code, subcode: meta.subcode, fbtrace_id: meta.fbtraceId } : null,
        },
        { status: 502 }
      )
    }
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in verify-number:', error)
    return NextResponse.json({ error: 'Errore interno.' }, { status: 500 })
  }
}
