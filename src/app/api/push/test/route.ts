import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'
import { sendTestPushToDevice } from '@/lib/push/web-push'

// POST { endpoint } → sends a test notification to that device, only if
// it belongs to the signed-in user.
export async function POST(request: Request) {
  let ctx
  try {
    ctx = await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  const body = await request.json().catch(() => null)
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : ''
  if (!endpoint) return NextResponse.json({ error: 'Missing endpoint' }, { status: 400 })

  const t = getT('Settings.pushNotifications')
  const ok = await sendTestPushToDevice(ctx.userId, endpoint, {
    title: t('testTitle'),
    body: t('testBody'),
  })
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: 'Push failed' }, { status: 502 })
}
