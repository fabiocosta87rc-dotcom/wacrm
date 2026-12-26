-- ============================================================
-- 073_owned_workspaces.sql — one owner, several workspaces
--
-- Each beauty centre gets its own account (own WhatsApp number,
-- contacts, templates and operators). One person can own several
-- accounts and move between them. Everyone else keeps exactly one
-- membership, as before.
--
-- `profiles` stays the single source of truth for RLS: switching
-- moves the owner's profile, so no policy changes are needed.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

DROP INDEX IF EXISTS idx_accounts_one_per_owner;
CREATE INDEX IF NOT EXISTS idx_accounts_owner ON accounts(owner_user_id);

-- The B2B area belongs to the marketing workspace only. Accounts that
-- exist when this runs keep it; accounts created later start without.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'b2b_enabled'
  ) THEN
    ALTER TABLE accounts ADD COLUMN b2b_enabled BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE accounts ALTER COLUMN b2b_enabled SET DEFAULT FALSE;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.list_my_workspaces()
RETURNS TABLE (id UUID, name TEXT, b2b_enabled BOOLEAN, is_current BOOLEAN, connected BOOLEAN, unread BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id, a.name, a.b2b_enabled,
         a.id = p.account_id,
         EXISTS (SELECT 1 FROM whatsapp_config w WHERE w.account_id = a.id),
         (SELECT count(*) FROM conversations c WHERE c.account_id = a.id AND c.unread_count > 0)
  FROM accounts a
  JOIN profiles p ON p.user_id = auth.uid()
  WHERE a.owner_user_id = auth.uid()
  ORDER BY a.created_at, a.name
$$;

ALTER FUNCTION public.list_my_workspaces() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_my_workspaces() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_workspaces() TO authenticated;

CREATE OR REPLACE FUNCTION public.switch_workspace(p_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_role INTO v_role
  FROM profiles
  WHERE user_id = auth.uid()
  FOR UPDATE;

  -- A guest in somebody else's account would lose that membership.
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can switch workspace' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM accounts a
    WHERE a.id = p_account_id AND a.owner_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Workspace not found' USING ERRCODE = '42501';
  END IF;

  UPDATE profiles
  SET account_id = p_account_id, account_role = 'owner'
  WHERE user_id = auth.uid();
END;
$$;

ALTER FUNCTION public.switch_workspace(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.switch_workspace(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.switch_workspace(UUID) TO authenticated;
