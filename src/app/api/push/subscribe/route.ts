import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseSubscription, readVapidConfig } from '@/lib/push/push-config'

// Web Push subscriptions for the signed-in user's devices.
//   GET    → { publicKey } (null when push is not configured on the server)
//   POST   { subscription } → saves/updates this device
//   DELETE { endpoint }     → removes this device
// Writes use the service role AFTER resolving the caller's account from
// their own profile, so a client can never subscribe into another account.

export async function GET() {
  try {
    await getCurrentAccount()
    const cfg = readVapidConfig(process.env)
    return NextResponse.json({ publicKey: cfg?.publicKey ?? null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  let ctx
  try {
    ctx = await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  if (!readVapidConfig(process.env)) {
    return NextResponse.json({ error: 'Push not configured' }, { status: 503 })
  }
  const body = await request.json().catch(() => null)
  const sub = parseSubscription(body?.subscription)
  if (!sub) return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 })

  const userAgent = (request.headers.get('user-agent') ?? '').slice(0, 300) || null
  const { error } = await supabaseAdmin()
    .from('push_subscriptions')
    .upsert(
      {
        user_id: ctx.userId,
        account_id: ctx.accountId,
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        user_agent: userAgent,
      },
      { onConflict: 'endpoint' },
    )
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
  let ctx
  try {
    ctx = await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  const body = await request.json().catch(() => null)
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : ''
  if (!endpoint) return NextResponse.json({ error: 'Missing endpoint' }, { status: 400 })
  const { error } = await supabaseAdmin()
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', endpoint)
    .eq('user_id', ctx.userId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
