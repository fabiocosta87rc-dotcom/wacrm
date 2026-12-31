// ============================================================
// GET /api/v1/campaign-results?since=ISO date (scope: broadcasts:send)
//
// Totals of what was sent: one row per WhatsApp template and per email
// campaign, with deliveries, reads or opens, replies and link clicks.
// Totals only: no contact ever leaves through here.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'broadcasts:send');
    const since = new URL(request.url).searchParams.get('since') ?? '';
    if (Number.isNaN(Date.parse(since))) {
      return fail('bad_request', "'since' must be an ISO date", 400);
    }
    const { data, error } = await ctx.supabase.rpc('campaign_results', {
      p_account: ctx.accountId,
      p_since: new Date(since).toISOString(),
    });
    if (error) throw new Error(error.message);
    return ok(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
