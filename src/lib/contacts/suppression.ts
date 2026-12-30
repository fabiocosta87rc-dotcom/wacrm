import type { SupabaseClient } from '@supabase/supabase-js';
import { phoneVariants } from '@/lib/whatsapp/phone-utils';
import { fetchAllPages } from '@/lib/supabase/paged-query';
import type { MessageTemplate } from '@/types';

export interface SuppressionFields {
  blocked_at?: string | null;
  opted_out_at?: string | null;
}

/**
 * Appointment reminders are the one automatic message that survives a STOP.
 * Requires Meta's Utility category, so a promotion that merely mentions
 * appointments never qualifies.
 */
export function isAppointmentReminder(
  template: Pick<MessageTemplate, 'name' | 'body_text'> & {
    category: string;
  } | null | undefined
): boolean {
  return (
    template?.category?.toLowerCase() === 'utility' &&
    /appuntament|promemoria|appointment|reminder/i.test(
      `${template.name} ${template.body_text}`
    )
  );
}

/**
 * Blocked by the team, or asked to stop: no bots and no broadcasts.
 * `reminder` lifts the STOP, never the block.
 */
export function isSuppressed(
  contact: SuppressionFields | null | undefined,
  reminder = false
): boolean {
  return Boolean(contact?.blocked_at || (!reminder && contact?.opted_out_at));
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
  accountId?: string,
  reminder = false
): Promise<SuppressedContacts> {
  const rows = await fetchAllPages<{
    id: string;
    phone_normalized: string | null;
  }>((from, to) => {
    let query = db
      .from('contacts')
      .select('id, phone_normalized')
      .or(
        reminder
          ? 'blocked_at.not.is.null'
          : 'blocked_at.not.is.null,opted_out_at.not.is.null'
      );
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
