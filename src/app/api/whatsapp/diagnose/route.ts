import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { metaApiBase } from '@/lib/whatsapp/meta-version'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * Admin-only diagnosis of "why can't this account send?" (Meta error #10
 * and friends). Asks Meta what the stored token may do and what Meta's own
 * messaging health check says about the number, the WhatsApp Business
 * Account, the business and the app.
 *
 * Read-only: only GET calls to the Graph API. The access token is never
 * part of the response.
 */

const NO_STORE = { 'Cache-Control': 'no-store' }

interface GraphFailure {
  ok: false
  httpStatus: number | null
  code: number | null
  subcode: number | null
  type: string | null
  message: string
  fbtraceId: string | null
}
type GraphResult = { ok: true; data: unknown } | GraphFailure

async function graph(path: string, accessToken: string): Promise<GraphResult> {
  try {
    const response = await fetch(`${metaApiBase()}/${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    })
    const body = (await response.json().catch(() => null)) as
      | { error?: { message?: string; code?: number; error_subcode?: number; type?: string; fbtrace_id?: string } }
      | null
    if (!response.ok || body?.error) {
      const e = body?.error
      return {
        ok: false,
        httpStatus: response.status,
        code: typeof e?.code === 'number' ? e.code : null,
        subcode: typeof e?.error_subcode === 'number' ? e.error_subcode : null,
        type: e?.type ?? null,
        message: e?.message ?? `Meta API error: ${response.status}`,
        fbtraceId: e?.fbtrace_id ?? null,
      }
    }
    return { ok: true, data: body }
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      code: null,
      subcode: null,
      type: 'network',
      message: err instanceof Error ? err.message : 'network error',
      fbtraceId: null,
    }
  }
}

export async function GET() {
  try {
    const { accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-diagnose:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: config } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('phone_number_id, waba_id, access_token, status, registered_at, subscribed_apps_at')
      .eq('account_id', accountId)
      .maybeSingle()

    if (!config || !config.phone_number_id || !config.access_token) {
      return NextResponse.json({ state: 'disconnected' }, { headers: NO_STORE })
    }

    const token = decrypt(config.access_token)
    const phone = config.phone_number_id
    const waba = config.waba_id

    const [tokenInfo, app, phoneInfo, phoneHealth, wabaInfo, wabaFunding, wabaOnBehalf, wabaOwner, wabaHealth, subscribed] =
      await Promise.all([
        graph(`debug_token?input_token=${encodeURIComponent(token)}`, token),
        graph('app?fields=id,name', token),
        graph(
          `${phone}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status,status,platform_type,account_mode,messaging_limit_tier,throughput`,
          token,
        ),
        graph(`${phone}?fields=health_status`, token),
        waba
          ? graph(`${waba}?fields=id,name,currency,account_review_status,business_verification_status,ownership_type`, token)
          : null,
        waba ? graph(`${waba}?fields=primary_funding_id`, token) : null,
        waba ? graph(`${waba}?fields=on_behalf_of_business_info`, token) : null,
        waba ? graph(`${waba}?fields=owner_business_info`, token) : null,
        waba ? graph(`${waba}?fields=health_status`, token) : null,
        waba ? graph(`${waba}/subscribed_apps`, token) : null,
      ])

    // Who may act on the WhatsApp account: a system user that can read the
    // number but lacks the messaging task is refused on send with error #10.
    const ownerId =
      wabaOwner && wabaOwner.ok
        ? ((wabaOwner.data as { owner_business_info?: { id?: string } } | null)?.owner_business_info?.id ?? null)
        : null
    const [assignedUsers, wabaPhones, me] = await Promise.all([
      waba && ownerId ? graph(`${waba}/assigned_users?business=${ownerId}&fields=id,name,tasks`, token) : null,
      waba ? graph(`${waba}/phone_numbers?fields=id,display_phone_number,status,platform_type,code_verification_status`, token) : null,
      graph('me?fields=id,name', token),
    ])

    return NextResponse.json(
      {
        state: config.status,
        config: {
          phoneNumberId: phone,
          wabaId: waba,
          registeredAt: config.registered_at,
          subscribedAppsAt: config.subscribed_apps_at,
        },
        token: tokenInfo,
        app,
        phone: phoneInfo,
        phoneHealth,
        waba: wabaInfo,
        wabaFunding,
        wabaOnBehalf,
        wabaOwner,
        wabaHealth,
        subscribedApps: subscribed,
        assignedUsers,
        wabaPhones,
        me,
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
