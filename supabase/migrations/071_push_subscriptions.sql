-- 071_push_subscriptions.sql — Web Push subscriptions (installed app / phone)
--
-- One row per browser/device that turned on "Phone notifications" in
-- Settings. The webhook sends a Web Push to every subscription of the
-- account when a customer message arrives, so the phone rings even
-- when the app is closed (the older browser notifications only fire
-- while a dashboard tab is open).
--
-- Rows are written ONLY by the API route with the service role, after
-- it has resolved the caller's account from their own profile. The
-- client may read and delete its own rows.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The push service URL is the device's identity: unique, so a
  -- re-subscribe from the same browser updates instead of duplicating.
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_account
  ON push_subscriptions(account_id);

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_select ON push_subscriptions;
DROP POLICY IF EXISTS push_subscriptions_delete ON push_subscriptions;
CREATE POLICY push_subscriptions_select ON push_subscriptions FOR SELECT
  USING (auth.uid() = user_id);
CREATE POLICY push_subscriptions_delete ON push_subscriptions FOR DELETE
  USING (auth.uid() = user_id);
