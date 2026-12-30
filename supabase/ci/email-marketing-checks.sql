-- Email campaigns: consent, global STOP, no double sends, automatic pause.
BEGIN;
DO $$
DECLARE
  u UUID := gen_random_uuid(); a UUID; a2 UUID := gen_random_uuid(); k UUID; k2 UUID; n INT; s TEXT; r RECORD;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (u, 'email-ci@example.com');
  SELECT id INTO a FROM accounts WHERE owner_user_id = u LIMIT 1;
  IF a IS NULL THEN
    INSERT INTO accounts (name, owner_user_id) VALUES ('ci', u) RETURNING id INTO a;
  END IF;

  PERFORM email_import(a, '[{"email":" Out@x.it ","unsubscribed":true},{"email":"stop@x.it","phone":"39333"},{"email":"a@x.it"},{"email":"b@x.it"},{"email":"A@x.it","name":"Ada"}]', ARRAY['t']);
  PERFORM email_import(a, '[{"email":"out@x.it","unsubscribed":false}]', ARRAY['t2']);
  SELECT status INTO s FROM email_contacts WHERE account_id = a AND email = 'out@x.it';
  ASSERT s = 'unsubscribed', 'an import re-subscribed somebody';
  SELECT count(*) INTO n FROM email_contacts WHERE account_id = a;
  ASSERT n = 4, 'duplicates were imported';

  INSERT INTO contacts (user_id, account_id, phone, opted_out_at) VALUES (u, a, '+39333', now());
  ASSERT email_audience_count(a, ARRAY['t', 't2']) = 2, 'a STOP on WhatsApp must exclude the email';

  INSERT INTO email_campaigns (account_id, name, subject, html, tags) VALUES (a, 'c', 's', 'h', ARRAY['t']) RETURNING id INTO k;
  ASSERT email_campaign_start(k, gen_random_uuid()) IS NULL, 'another account started the campaign';
  ASSERT email_campaign_start(k, a) = 2, 'wrong queue';
  ASSERT email_campaign_start(k, a) IS NULL, 'a running campaign started twice';
  UPDATE email_contacts SET status = 'unsubscribed' WHERE account_id = a AND email = 'b@x.it';
  SELECT count(*) INTO n FROM email_claim_sends(k, 10);
  ASSERT n = 1, 'a late unsubscribe was still handed out';
  SELECT count(*) INTO n FROM email_claim_sends(k, 10);
  ASSERT n = 0, 'a recipient was handed out twice';
  UPDATE email_campaigns SET status = 'paused' WHERE id = k;
  ASSERT email_campaign_start(k, a) = 0, 'an uncertain send was queued again';

  PERFORM email_import(a, (SELECT jsonb_agg(jsonb_build_object('email', 'n' || g || '@x.it')) FROM generate_series(1, 20) g), ARRAY['big']);
  INSERT INTO email_campaigns (account_id, name, subject, html, tags) VALUES (a, 'c2', 's', 'h', ARRAY['big']) RETURNING id INTO k2;
  PERFORM email_campaign_start(k2, a);
  PERFORM email_claim_sends(k2, 10);
  UPDATE email_sends SET status = 'sent', ses_message_id = 'm' || id WHERE campaign_id = k2 AND status = 'sending';
  FOR r IN SELECT ses_message_id FROM email_sends WHERE campaign_id = k2 AND status = 'sent' LIMIT 5 LOOP
    PERFORM email_apply_event(r.ses_message_id, 'bounced');
  END LOOP;
  SELECT status INTO s FROM email_campaigns WHERE id = k2;
  ASSERT s = 'paused', 'too many bounces must pause the campaign';
  SELECT count(*) INTO n FROM email_claim_sends(k2, 10);
  ASSERT n = 0, 'a paused campaign kept sending';
  SELECT count(*) INTO n FROM email_contacts WHERE account_id = a AND status = 'bounced';
  ASSERT n = 5, 'bounced addresses must be closed';
END $$;

DO $$ BEGIN
  ASSERT NOT has_table_privilege('authenticated', 'public.email_contacts', 'INSERT'), 'members can write email_contacts';
  ASSERT NOT has_table_privilege('anon', 'public.email_contacts', 'SELECT'), 'anon can read email_contacts';
  ASSERT NOT has_function_privilege('authenticated', 'public.email_import(uuid,jsonb,text[])', 'EXECUTE'), 'members can import';
END $$;
ROLLBACK;
