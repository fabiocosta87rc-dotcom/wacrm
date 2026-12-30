import type { SupabaseClient } from '@supabase/supabase-js';
import { phoneVariants } from '@/lib/whatsapp/phone-utils';
import { fetchAllPages } from '@/lib/supabase/paged-query';

export interface SuppressionFields {
  blocked_at?: string | null;
  opted_out_at?: string | null;
}

/** Blocked by the team, or asked to stop: no bots and no broadcasts. */
export function isSuppressed(
  contact: SuppressionFields | null | undefined
): boolean {
  return Boolean(contact?.blocked_at || contact?.opted_out_at);
}

export interface SuppressedContacts {
  ids: Set<string>;
  hasPhone: (phone: string) => boolean;
}

/**
 * Contacts broadcasts must skip. Throws on a read failure: sending to
 * someone who said STOP is worse than not sending at all.
 * `accountId` may be omitted only with an RLS-scoped client.
 */
export async function loadSuppressedContacts(
  db: SupabaseClient,
  accountId?: string
): Promise<SuppressedContacts> {
  const rows = await fetchAllPages<{
    id: string;
    phone_normalized: string | null;
  }>((from, to) => {
    let query = db
      .from('contacts')
      .select('id, phone_normalized')
      .or('blocked_at.not.is.null,opted_out_at.not.is.null');
    if (accountId) query = query.eq('account_id', accountId);
    return query.order('id').range(from, to);
  });
  const phones = new Set(rows.map((r) => r.phone_normalized).filter(Boolean));
  return {
    ids: new Set(rows.map((r) => r.id)),
    hasPhone: (phone) =>
      phoneVariants(phone.replace(/\D/g, '')).some((v) => phones.has(v)),
  };
}
