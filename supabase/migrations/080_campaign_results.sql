-- Clicks and email opens, counted per campaign and per day.
--
-- Everybody in a campaign gets the same link and the same image, and nothing
-- about the visitor is stored (no contact, IP or user agent): these are totals,
-- they can never tell who opened or clicked. Additive only.

CREATE TABLE IF NOT EXISTS public.campaign_links (
  id          TEXT PRIMARY KEY DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 14),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- 'email:<campaign id>' or 'whatsapp:<template name>'
  source      TEXT NOT NULL CHECK (source ~ '^(email|whatsapp):.+'),
  kind        TEXT NOT NULL CHECK (kind IN ('open', 'click')),
  label       TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '' CHECK (kind = 'open' OR url ~* '^https?://'),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, source, kind, url)
);

CREATE TABLE IF NOT EXISTS public.campaign_hits (
  link_id TEXT NOT NULL REFERENCES public.campaign_links(id) ON DELETE CASCADE,
  day     DATE NOT NULL,
  n       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (link_id, day)
);

ALTER TABLE public.campaign_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_hits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.campaign_links, public.campaign_hits FROM anon, authenticated;
GRANT ALL ON public.campaign_links, public.campaign_hits TO service_role;

-- Counts one visit (unless told not to) and says where the link goes.
CREATE OR REPLACE FUNCTION public.campaign_hit(p_id TEXT, p_count BOOLEAN DEFAULT TRUE)
RETURNS TEXT LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_url TEXT;
BEGIN
  SELECT url INTO v_url FROM campaign_links WHERE id = p_id;
  IF v_url IS NULL OR NOT p_count THEN RETURN v_url; END IF;
  INSERT INTO campaign_hits AS h (link_id, day, n)
  VALUES (p_id, (now() AT TIME ZONE 'Europe/Rome')::date, 1)
  ON CONFLICT (link_id, day) DO UPDATE SET n = h.n + 1;
  RETURN v_url;
END;
$$;

-- One row per WhatsApp template and per email campaign sent since a date.
-- 'opens' and 'clicks' are null when nothing was there to count them.
CREATE OR REPLACE FUNCTION public.campaign_results(p_account UUID, p_since TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH hits AS (
    SELECT l.source, l.kind, l.label, l.url, l.created_at, coalesce(sum(h.n), 0)::int AS n
    FROM campaign_links l
    LEFT JOIN campaign_hits h ON h.link_id = l.id
      AND h.day >= (p_since AT TIME ZONE 'Europe/Rome')::date
    WHERE l.account_id = p_account GROUP BY l.id
  ), counted AS (
    SELECT source, min(created_at) FILTER (WHERE kind = 'click') AS since,
      sum(n) FILTER (WHERE kind = 'open') AS opens,
      sum(n) FILTER (WHERE kind = 'click') AS clicks,
      coalesce(jsonb_agg(jsonb_build_object('label', label, 'url', url, 'clicks', n)
        ORDER BY n DESC, url) FILTER (WHERE kind = 'click'), '[]') AS links
    FROM hits GROUP BY source
  ), wa AS (
    SELECT b.template_name AS name, min(r.sent_at) AS first_at, max(r.sent_at) AS last_at,
      count(*) FILTER (WHERE r.sent_at IS NOT NULL OR r.status <> 'failed')::int AS sent,
      -- By status reached, as the campaign page does: a read message was also
      -- delivered, even when Meta's delivery notice got lost.
      count(*) FILTER (WHERE r.status IN ('delivered', 'read', 'replied'))::int AS delivered,
      count(*) FILTER (WHERE r.status IN ('read', 'replied'))::int AS read,
      count(*) FILTER (WHERE r.status = 'replied')::int AS replied,
      count(*) FILTER (WHERE r.status = 'failed')::int AS failed
    FROM broadcasts b JOIN broadcast_recipients r ON r.broadcast_id = b.id
    WHERE b.account_id = p_account AND r.created_at >= p_since AND r.status <> 'pending'
    GROUP BY b.template_name
  ), mail AS (
    SELECT c.id, c.name, c.subject, c.started_at,
      count(*) FILTER (WHERE s.status IN ('sent', 'delivered', 'bounced', 'complained'))::int AS sent,
      count(*) FILTER (WHERE s.status IN ('delivered', 'complained'))::int AS delivered,
      count(*) FILTER (WHERE s.status IN ('bounced', 'failed'))::int AS failed,
      count(*) FILTER (WHERE s.status = 'complained')::int AS complained
    FROM email_campaigns c JOIN email_sends s ON s.campaign_id = c.id
    WHERE c.account_id = p_account AND c.started_at >= p_since
    GROUP BY c.id
  )
  SELECT jsonb_build_object(
    'whatsapp', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'name', wa.name, 'first_at', first_at, 'last_at', last_at, 'sent', sent,
        'delivered', delivered, 'read', read, 'replied', replied, 'failed', failed,
        'clicks', k.clicks, 'links', coalesce(k.links, '[]')) ORDER BY last_at DESC NULLS LAST), '[]')
      -- Counters added to a template after its last send counted nothing.
      FROM wa LEFT JOIN counted k ON k.source = 'whatsapp:' || wa.name AND k.since <= wa.last_at),
    'email', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'name', mail.name, 'subject', subject, 'first_at', started_at, 'last_at', started_at,
        'sent', sent, 'delivered', delivered, 'failed', failed, 'complained', complained,
        'opens', k.opens, 'clicks', k.clicks, 'links', coalesce(k.links, '[]')) ORDER BY started_at DESC), '[]')
      FROM mail LEFT JOIN counted k ON k.source = 'email:' || mail.id)
  );
$$;

REVOKE ALL ON FUNCTION public.campaign_hit(TEXT, BOOLEAN), public.campaign_results(UUID, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_hit(TEXT, BOOLEAN), public.campaign_results(UUID, TIMESTAMPTZ)
  TO service_role;
