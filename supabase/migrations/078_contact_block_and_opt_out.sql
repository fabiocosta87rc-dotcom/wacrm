-- Blocked / spam contacts and automatic STOP tracking.
--
-- blocked_at:   the team blocked the contact. Inbound messages are dropped
--               and nothing is sent to them.
-- opted_out_at: the contact asked to stop ("STOP"). They can still write and
--               a person can still answer, but bots, automations and
--               broadcasts skip them.
--
-- Additive only: apply BEFORE deploying the code that reads these columns.

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_reason TEXT,
  ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blocked_on_whatsapp BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS opted_out_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opted_out_text TEXT;

ALTER TABLE public.contacts
  DROP CONSTRAINT IF EXISTS contacts_blocked_reason_check;
ALTER TABLE public.contacts
  ADD CONSTRAINT contacts_blocked_reason_check
  CHECK (blocked_reason IS NULL OR blocked_reason IN ('blocked', 'spam'));

CREATE INDEX IF NOT EXISTS idx_contacts_suppressed
  ON public.contacts (account_id)
  WHERE blocked_at IS NOT NULL OR opted_out_at IS NOT NULL;

-- Contacts whose whole message was STOP before this migration existed.
UPDATE public.contacts k
SET opted_out_at = s.created_at, opted_out_text = left(s.content_text, 200)
FROM (
  SELECT DISTINCT ON (c.contact_id) c.contact_id, m.created_at, m.content_text
  FROM public.messages m
  JOIN public.conversations c ON c.id = m.conversation_id
  WHERE m.sender_type = 'customer'
    AND m.content_text ~* '^\W*((vi|ti) ho (gi[aà] )?detto )?stop\W*$'
  ORDER BY c.contact_id, m.created_at
) s
WHERE k.id = s.contact_id AND k.opted_out_at IS NULL;
