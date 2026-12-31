-- Campaign totals: right counts, right account, null when nothing was counted.
BEGIN;
DO $$
DECLARE
  u UUID := gen_random_uuid(); a UUID; c UUID; c2 UUID; b UUID; e UUID; l TEXT; o TEXT; w TEXT; r JSONB;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (u, 'results-ci@example.com');
  SELECT id INTO a FROM accounts WHERE owner_user_id = u LIMIT 1;
  IF a IS NULL THEN
    INSERT INTO accounts (name, owner_user_id) VALUES ('ci', u) RETURNING id INTO a;
  END IF;
  INSERT INTO contacts (user_id, account_id, phone) VALUES (u, a, '+391') RETURNING id INTO c;
  INSERT INTO contacts (user_id, account_id, phone) VALUES (u, a, '+392') RETURNING id INTO c2;
  INSERT INTO broadcasts (user_id, account_id, name, template_name, status) VALUES (u, a, 'x', 'promo', 'sent') RETURNING id INTO b;
  INSERT INTO broadcast_recipients (broadcast_id, contact_id, status, sent_at, delivered_at, read_at)
    VALUES (b, c, 'read', now(), NULL, now()), (b, c2, 'failed', now(), NULL, NULL);
  PERFORM email_import(a, '[{"email":"a@x.it"},{"email":"b@x.it"}]', ARRAY['t']);
  INSERT INTO email_campaigns (account_id, name, subject, html, tags) VALUES (a, 'm', 's', 'h', ARRAY['t']) RETURNING id INTO e;
  PERFORM email_campaign_start(e, a);
  UPDATE email_sends SET status = 'delivered' WHERE campaign_id = e;

  r := campaign_results(a, now() - interval '1 day');
  ASSERT r #>> '{whatsapp,0,sent}' = '2' AND r #>> '{whatsapp,0,delivered}' = '1' AND r #>> '{whatsapp,0,read}' = '1' AND r #>> '{whatsapp,0,failed}' = '1', 'wrong WhatsApp totals';
  ASSERT r #>> '{email,0,delivered}' = '2', 'wrong email totals';
  ASSERT r #> '{email,0,opens}' = 'null' AND r #> '{whatsapp,0,clicks}' = 'null', 'uncounted must be null, not zero';

  INSERT INTO campaign_links (account_id, source, kind) VALUES (a, 'email:' || e, 'open') RETURNING id INTO o;
  INSERT INTO campaign_links (account_id, source, kind, url) VALUES (a, 'email:' || e, 'click', 'https://x.it') RETURNING id INTO l;
  INSERT INTO campaign_links (account_id, source, kind, url) VALUES (a, 'whatsapp:promo', 'click', 'https://x.it') RETURNING id INTO w;
  ASSERT l ~ '^[0-9a-f]{14}$', 'the address is not in the form the page accepts';
  PERFORM campaign_hit(o); PERFORM campaign_hit(o); PERFORM campaign_hit(l); PERFORM campaign_hit(w);
  ASSERT campaign_hit(l, false) = 'https://x.it', 'a program must still get the destination';
  ASSERT campaign_hit('ffffffffffffff') IS NULL, 'an unknown link was counted';
  r := campaign_results(a, now() - interval '1 day');
  ASSERT r #>> '{email,0,opens}' = '2' AND r #>> '{email,0,clicks}' = '1' AND r #>> '{whatsapp,0,clicks}' = '1', 'wrong visits';
  ASSERT r #>> '{email,0,links,0,clicks}' = '1', 'wrong link detail';
  ASSERT campaign_results(gen_random_uuid(), now() - interval '1 day') = '{"whatsapp":[],"email":[]}', 'another account sees them';
  ASSERT campaign_results(a, now() + interval '2 days') = '{"whatsapp":[],"email":[]}', 'the start date is ignored';
  UPDATE campaign_links SET created_at = now() + interval '1 hour' WHERE id = w;
  ASSERT campaign_results(a, now() - interval '1 day') #> '{whatsapp,0,clicks}' = 'null', 'counters newer than the send must not read as zero';
  ASSERT NOT has_table_privilege('authenticated', 'campaign_links', 'SELECT')
     AND NOT has_function_privilege('anon', 'campaign_results(uuid, timestamptz)', 'EXECUTE'), 'open to the public';
END $$;
ROLLBACK;
