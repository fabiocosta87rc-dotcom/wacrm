// ============================================================
// GET /api/v1/templates — approved message templates
// (scope: broadcasts:send).
//
// Lets an integrator (EpilGest) offer the same templates the CRM's
// own broadcast screen shows, without a Meta token of its own. Only
// APPROVED templates are listed: those are the only ones
// POST /api/v1/broadcasts can send. `param_count` is the number of
// distinct {{n}} placeholders in the body, so the caller knows how
// many positional `params` each recipient needs.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { buttonTitles, countBodyParams } from '@/lib/api/v1/templates';

type TemplateRow = {
  name: string;
  language: string | null;
  category: string | null;
  header_type: string | null;
  header_media_url: string | null;
  body_text: string | null;
  footer_text: string | null;
  buttons: unknown;
  updated_at: string | null;
};

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'broadcasts:send');

    const { data, error } = await ctx.supabase
      .from('message_templates')
      .select(
        'name, language, category, header_type, header_media_url, body_text, footer_text, buttons, updated_at'
      )
      .eq('account_id', ctx.accountId)
      .eq('status', 'APPROVED')
      .order('updated_at', { ascending: false })
      .limit(500);

    if (error) {
      console.error('[api/v1/templates] read error:', error);
      return fail('internal', 'Failed to read templates', 500);
    }

    const rows = ((data ?? []) as TemplateRow[]).map((t) => ({
      name: t.name,
      language: t.language ?? '',
      category: t.category ?? '',
      header_type: t.header_type ?? null,
      header_media: Boolean(t.header_media_url),
      body_text: t.body_text ?? '',
      footer_text: t.footer_text ?? '',
      buttons: buttonTitles(t.buttons),
      param_count: countBodyParams(t.body_text),
      updated_at: t.updated_at,
    }));

    return ok(rows);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
