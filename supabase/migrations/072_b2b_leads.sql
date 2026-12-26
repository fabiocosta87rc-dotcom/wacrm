-- 072_b2b_leads.sql — area B2B (macchinari, gestionale, franchising, ricerca agenti)
--
-- Deliberately NOT built on contacts/deals: those are the beauty-centre
-- customers, readable by every member and used by the inbox, broadcasts and
-- dashboard. B2B leads live in their own tables, readable and writable by
-- admins and the owner only, so they never enter an audience or a KPI.
--
-- Additive and idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS b2b_leads (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  track            TEXT NOT NULL,
  stage            TEXT NOT NULL DEFAULT 'nuovo',
  name             TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  company          TEXT NOT NULL DEFAULT '',
  city             TEXT NOT NULL DEFAULT '',
  phone            TEXT NOT NULL DEFAULT '',
  email            TEXT NOT NULL DEFAULT '',
  source           TEXT NOT NULL DEFAULT '',
  interest         TEXT NOT NULL DEFAULT '',
  value            NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  next_action      TEXT NOT NULL DEFAULT '',
  next_action_on   DATE,
  do_not_contact   BOOLEAN NOT NULL DEFAULT FALSE,
  stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, account_id),
  -- Keep in sync with B2B_STAGES in src/lib/b2b/leads.ts.
  CONSTRAINT b2b_leads_track_stage CHECK (
    (track IN ('macchinari', 'gestionale', 'franchising')
      AND stage IN ('nuovo', 'contattato', 'incontro', 'offerta', 'contratto', 'vinto', 'perso'))
    OR (track = 'agenti'
      AND stage IN ('nuovo', 'contattato', 'colloquio', 'contratto', 'attivo', 'perso'))
  )
);

CREATE INDEX IF NOT EXISTS idx_b2b_leads_account_track ON b2b_leads(account_id, track, stage);

CREATE TABLE IF NOT EXISTS b2b_activities (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     UUID NOT NULL,
  account_id  UUID NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('nota', 'chiamata', 'email', 'whatsapp', 'incontro', 'fase')),
  body        TEXT NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
  created_by  UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Composite: an activity cannot point at another account's lead.
  FOREIGN KEY (lead_id, account_id) REFERENCES b2b_leads(id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_b2b_activities_lead ON b2b_activities(lead_id, created_at DESC);

ALTER TABLE b2b_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE b2b_activities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS b2b_leads_admin ON b2b_leads;
CREATE POLICY b2b_leads_admin ON b2b_leads FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS b2b_activities_admin ON b2b_activities;
CREATE POLICY b2b_activities_admin ON b2b_activities FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Stamps the dates and writes the stage change into the history.
CREATE OR REPLACE FUNCTION b2b_leads_touch() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := NOW();
  IF NEW.stage IS DISTINCT FROM OLD.stage OR NEW.track IS DISTINCT FROM OLD.track THEN
    NEW.stage_changed_at := NOW();
    INSERT INTO b2b_activities (lead_id, account_id, kind, body)
    VALUES (NEW.id, NEW.account_id, 'fase', OLD.track || '/' || OLD.stage || ' > ' || NEW.track || '/' || NEW.stage);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS b2b_leads_touch ON b2b_leads;
CREATE TRIGGER b2b_leads_touch BEFORE UPDATE ON b2b_leads
  FOR EACH ROW EXECUTE FUNCTION b2b_leads_touch();

REVOKE ALL ON b2b_leads, b2b_activities FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON b2b_leads, b2b_activities TO authenticated;
GRANT ALL ON b2b_leads, b2b_activities TO service_role;

-- Same body as 047, plus b2b_leads: redeeming an invitation deletes the old
-- account, so an account holding B2B leads must count as "contains data".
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
