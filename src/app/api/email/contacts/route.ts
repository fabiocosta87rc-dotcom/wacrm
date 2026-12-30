import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';

/** Import one chunk of a contact file (the browser splits large files). */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as {
      rows?: unknown;
      tag?: unknown;
    } | null;
    const tag = typeof body?.tag === 'string' ? body.tag.trim().slice(0, 80) : '';
    if (!tag || !Array.isArray(body?.rows) || body.rows.length > 1000) {
      return NextResponse.json({ error: 'Dati non validi' }, { status: 400 });
    }
    const { data, error } = await supabaseAdmin().rpc('email_import', {
      p_account: ctx.accountId,
      p_rows: body.rows,
      p_tags: [tag],
    });
    if (error) throw error;
    return NextResponse.json({ imported: data });
  } catch (error) {
    return toErrorResponse(error);
  }
}
