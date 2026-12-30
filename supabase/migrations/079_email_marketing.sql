-- Email campaigns sent through Amazon SES.
--
-- email_contacts is separate from contacts: those need a phone number and
-- feed the inbox and its KPIs, while a mailing list only has an address.
-- Additive only.

CREATE TABLE IF NOT EXISTS public.email_contacts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  email       TEXT NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%'),
  name        TEXT NOT NULL DEFAULT '',
  phone       TEXT CHECK (phone ~ '^[0-9]+$'),
  tags        TEXT[] NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'subscribed'
              CHECK (status IN ('subscribed', 'unsubscribed', 'bounced', 'complained')),
  status_at   TIMESTAMPTZ,
  token       UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, email),
  UNIQUE (id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_email_contacts_tags ON public.email_contacts USING GIN (tags);

CREATE TABLE IF NOT EXISTS public.email_campaigns (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by   UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  name         TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  subject      TEXT NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 300),
  html         TEXT NOT NULL CHECK (length(html) BETWEEN 1 AND 1000000),
  -- Never empty: writing to everyone has to be a tag somebody chose.
  tags         TEXT[] NOT NULL CHECK (cardinality(tags) > 0),
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft', 'sending', 'paused', 'sent')),
  pause_reason TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at   TIMESTAMPTZ,
  finished_at  TIMESTAMPTZ,
  UNIQUE (id, account_id)
);

CREATE TABLE IF NOT EXISTS public.email_sends (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL,
  campaign_id    UUID NOT NULL,
  contact_id     UUID NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'bounced',
                                   'complained', 'failed', 'skipped')),
  ses_message_id TEXT UNIQUE,
  error          TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, contact_id),
  FOREIGN KEY (campaign_id, account_id) REFERENCES public.email_campaigns(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (contact_id, account_id) REFERENCES public.email_contacts(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_email_sends_queue ON public.email_sends (campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_email_sends_contact ON public.email_sends (contact_id);

ALTER TABLE public.email_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_sends ENABLE ROW LEVEL SECURITY;

-- Admins read. Every write goes through the server, which holds the rules.
DROP POLICY IF EXISTS email_contacts_read ON public.email_contacts;
CREATE POLICY email_contacts_read ON public.email_contacts FOR SELECT
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS email_campaigns_read ON public.email_campaigns;
CREATE POLICY email_campaigns_read ON public.email_campaigns FOR SELECT
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS email_sends_read ON public.email_sends;
CREATE POLICY email_sends_read ON public.email_sends FOR SELECT
  USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON public.email_contacts, public.email_campaigns, public.email_sends FROM anon, authenticated;
GRANT SELECT ON public.email_contacts, public.email_campaigns, public.email_sends TO authenticated;
GRANT ALL ON public.email_contacts, public.email_campaigns, public.email_sends TO service_role;

-- A STOP is global: a phone that sent STOP (or was blocked) in any workspace
-- of the same owner gets no campaign email either.
CREATE OR REPLACE FUNCTION public.email_contact_mailable(c public.email_contacts)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT c.status = 'subscribed' AND NOT EXISTS (
    SELECT 1
    FROM contacts k
    JOIN accounts theirs ON theirs.id = k.account_id
    JOIN accounts ours ON ours.id = c.account_id
    WHERE theirs.owner_user_id = ours.owner_user_id
      AND (k.opted_out_at IS NOT NULL OR k.blocked_at IS NOT NULL)
      AND (k.phone_normalized = c.phone OR lower(btrim(k.email)) = c.email)
  );
$$;

CREATE OR REPLACE FUNCTION public.email_audience_count(p_account UUID, p_tags TEXT[])
RETURNS INTEGER LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT count(*)::int FROM email_contacts c
  WHERE c.account_id = p_account AND c.tags && p_tags AND email_contact_mailable(c);
$$;

CREATE OR REPLACE FUNCTION public.email_tag_counts(p_account UUID)
RETURNS TABLE (tag TEXT, total INTEGER, mailable INTEGER)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT t, count(*)::int, count(*) FILTER (WHERE c.status = 'subscribed')::int
  FROM email_contacts c CROSS JOIN LATERAL unnest(c.tags) t
  WHERE c.account_id = p_account GROUP BY t ORDER BY t;
$$;

-- Import never re-subscribes: once somebody is out, a later file with the
-- same address only adds tags or fills blanks.
CREATE OR REPLACE FUNCTION public.email_import(p_account UUID, p_rows JSONB, p_tags TEXT[])
RETURNS INTEGER LANGUAGE sql SET search_path = public, pg_temp AS $$
  WITH input AS (
    SELECT DISTINCT ON (lower(btrim(r.email)))
      lower(btrim(r.email)) AS email, coalesce(r.name, '') AS name,
      nullif(r.phone, '') AS phone, coalesce(r.unsubscribed, false) AS unsubscribed
    FROM jsonb_to_recordset(p_rows) AS r(email TEXT, name TEXT, phone TEXT, unsubscribed BOOLEAN)
    ORDER BY lower(btrim(r.email)), coalesce(r.unsubscribed, false) DESC
  ), done AS (
    INSERT INTO email_contacts AS e (account_id, email, name, phone, tags, status, status_at)
    SELECT p_account, email, name, phone, p_tags,
      CASE WHEN unsubscribed THEN 'unsubscribed' ELSE 'subscribed' END,
      CASE WHEN unsubscribed THEN now() END
    FROM input
    ON CONFLICT (account_id, email) DO UPDATE SET
      name = CASE WHEN e.name = '' THEN excluded.name ELSE e.name END,
      phone = coalesce(e.phone, excluded.phone),
      tags = ARRAY(SELECT DISTINCT unnest(e.tags || excluded.tags) ORDER BY 1),
      status = CASE WHEN e.status = 'subscribed' THEN excluded.status ELSE e.status END,
      status_at = CASE WHEN e.status = 'subscribed' THEN excluded.status_at ELSE e.status_at END
    RETURNING 1
  )
  SELECT count(*)::int FROM done;
$$;

-- Starts a draft or resumes a paused campaign. Rows left at 'sending' by a
-- crash may already have gone out, so they are closed, never sent twice.
CREATE OR REPLACE FUNCTION public.email_campaign_start(p_campaign UUID, p_account UUID)
RETURNS INTEGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_from TEXT;
  v_tags TEXT[];
  v_pending INTEGER;
BEGIN
  SELECT status, tags INTO v_from, v_tags FROM email_campaigns
  WHERE id = p_campaign AND account_id = p_account FOR UPDATE;
  IF v_from IS NULL OR v_from NOT IN ('draft', 'paused') THEN RETURN NULL; END IF;

  IF v_from = 'draft' THEN
    INSERT INTO email_sends (account_id, campaign_id, contact_id)
    SELECT c.account_id, p_campaign, c.id FROM email_contacts c
    WHERE c.account_id = p_account AND c.tags && v_tags AND email_contact_mailable(c);
  ELSE
    UPDATE email_sends SET status = 'failed', error = 'interrupted', updated_at = now()
    WHERE campaign_id = p_campaign AND status = 'sending';
  END IF;

  SELECT count(*) INTO v_pending FROM email_sends
  WHERE campaign_id = p_campaign AND status = 'pending';
  IF v_from = 'draft' AND v_pending = 0 THEN RETURN 0; END IF;

  UPDATE email_campaigns
  SET status = 'sending', pause_reason = NULL, started_at = coalesce(started_at, now())
  WHERE id = p_campaign;
  RETURN v_pending;
END;
$$;

-- Hands out the next recipients, re-checking everyone who opted out since
-- the campaign started. Empty when done or no longer 'sending'.
CREATE OR REPLACE FUNCTION public.email_claim_sends(p_campaign UUID, p_limit INTEGER)
RETURNS TABLE (id UUID, email TEXT, name TEXT, token UUID)
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE email_sends s SET status = 'skipped', updated_at = now()
  FROM email_contacts c
  WHERE s.campaign_id = p_campaign AND s.status = 'pending'
    AND c.id = s.contact_id AND NOT email_contact_mailable(c);

  RETURN QUERY
  WITH next AS (
    SELECT s.id FROM email_sends s JOIN email_campaigns k ON k.id = s.campaign_id
    WHERE s.campaign_id = p_campaign AND s.status = 'pending' AND k.status = 'sending'
    ORDER BY s.id LIMIT p_limit FOR UPDATE OF s SKIP LOCKED
  )
  UPDATE email_sends s SET status = 'sending', updated_at = now()
  FROM next, email_contacts c
  WHERE s.id = next.id AND c.id = s.contact_id
  RETURNING s.id, c.email, c.name, c.token;
END;
$$;

-- Applies one SES event, then pauses the campaign if bounces or complaints
-- approach the level at which Amazon reviews the whole account.
CREATE OR REPLACE FUNCTION public.email_apply_event(p_message_id TEXT, p_event TEXT)
RETURNS VOID LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_send email_sends;
  v_done INTEGER;
  v_bounced INTEGER;
  v_complained INTEGER;
BEGIN
  UPDATE email_sends s SET status = p_event, updated_at = now()
  WHERE s.ses_message_id = p_message_id
    AND (p_event = 'complained' OR s.status IN ('sent', 'delivered'))
    AND p_event IN ('delivered', 'bounced', 'complained')
  RETURNING s.* INTO v_send;
  IF v_send.id IS NULL OR p_event = 'delivered' THEN RETURN; END IF;

  UPDATE email_contacts SET status = p_event, status_at = now()
  WHERE id = v_send.contact_id AND status <> 'complained';

  SELECT count(*), count(*) FILTER (WHERE status = 'bounced'),
         count(*) FILTER (WHERE status = 'complained')
  INTO v_done, v_bounced, v_complained
  FROM email_sends
  WHERE campaign_id = v_send.campaign_id AND status IN ('sent', 'delivered', 'bounced', 'complained');

  IF (v_bounced >= 5 AND v_bounced > v_done * 0.04)
     OR (v_complained >= 2 AND v_complained > v_done * 0.001) THEN
    UPDATE email_campaigns SET status = 'paused',
      pause_reason = CASE WHEN v_complained >= 2 AND v_complained > v_done * 0.001
                          THEN 'complaints' ELSE 'bounces' END
    WHERE id = v_send.campaign_id AND status = 'sending';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.email_campaign_stats(p_account UUID)
RETURNS TABLE (campaign_id UUID, status TEXT, total INTEGER)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT s.campaign_id, s.status, count(*)::int FROM email_sends s
  WHERE s.account_id = p_account GROUP BY 1, 2;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'email_contact_mailable(public.email_contacts)',
    'email_audience_count(UUID, TEXT[])',
    'email_tag_counts(UUID)',
    'email_import(UUID, JSONB, TEXT[])',
    'email_campaign_start(UUID, UUID)',
    'email_claim_sends(UUID, INTEGER)',
    'email_apply_event(TEXT, TEXT)',
    'email_campaign_stats(UUID)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

-- Same function as 072, plus the two tables above: an account holding a
-- mailing list must not be deleted when its owner joins another one.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM b2b_leads WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_campaigns WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
