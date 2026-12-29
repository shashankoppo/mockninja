-- Finish remaining mail, invoice, and notification workflows.
-- Idempotent: safe to re-run.

CREATE INDEX IF NOT EXISTS idx_mail_outbox_resend_id
  ON public.mail_outbox (resend_id)
  WHERE resend_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.leaderboard_rank_snapshots (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_start date NOT NULL,
  rank integer NOT NULL,
  score numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, week_start)
);

ALTER TABLE public.leaderboard_rank_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leaderboard_rank_snapshots FROM PUBLIC, anon, authenticated;

ALTER TABLE public.notification_log DROP CONSTRAINT IF EXISTS notification_log_type_check;
ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_type_check
  CHECK (type IN (
    'INACTIVE_2D','INACTIVE_3D','GUARDIAN_CONSENT','GUARDIAN_DECLINED','UNSUBSCRIBE',
    'SUPPORT_INQUIRY','SUPPORT_REPLY','PAYMENT_SUCCESS','PAYMENT_FAILED',
    'PLAN_RENEWED','PLAN_UPGRADED','PLAN_EXPIRING','PLAN_EXPIRED',
    'REFUND_APPROVED','REFUND_REJECTED','DAILY_PRACTICE','AMOUNT_MISMATCH','QUESTION_REPORT',
    'WEEKLY_REPORT','NEW_TEST','NEW_MOCK','LEADERBOARD_RANK','LEADERBOARD_OVERTAKE'
  )) NOT VALID;

CREATE OR REPLACE FUNCTION public.enqueue_notification_mail()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_nudges boolean;
  v_role text;
  v_kind text;
  v_token text;
  v_site text := 'https://mockninja.in';
  v_subject text;
  v_body text;
  v_pref boolean := true;
  v_cta text;
BEGIN
  IF NEW.type IN ('SUPPORT_REPLY', 'GUARDIAN_CONSENT', 'GUARDIAN_DECLINED') THEN
    RETURN NEW;
  END IF;

  SELECT email, email_nudges, role,
         CASE
           WHEN NEW.type IN ('DAILY_PRACTICE') THEN COALESCE(notif_mock_reminders, true)
           WHEN NEW.type IN ('INACTIVE_2D', 'INACTIVE_3D') THEN COALESCE(notif_streak_alerts, true)
           WHEN NEW.type = 'WEEKLY_REPORT' THEN COALESCE(notif_weekly_report, true)
           WHEN NEW.type LIKE 'LEADERBOARD%' THEN COALESCE(notif_leaderboard_updates, true)
           WHEN NEW.type IN ('NEW_TEST', 'NEW_MOCK') THEN COALESCE(notif_new_tests, true)
           ELSE true
         END
    INTO v_email, v_nudges, v_role, v_pref
  FROM public.profiles
  WHERE id = NEW.user_id;

  IF v_email IS NULL OR length(trim(v_email)) = 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.type = 'SUPPORT_INQUIRY' AND v_role = 'ADMIN' THEN
    RETURN NEW;
  END IF;
  IF v_pref = false THEN
    RETURN NEW;
  END IF;

  v_kind := CASE
    WHEN NEW.type IN ('INACTIVE_2D', 'INACTIVE_3D', 'DAILY_PRACTICE', 'WEEKLY_REPORT', 'NEW_TEST', 'NEW_MOCK')
      OR NEW.type LIKE 'LEADERBOARD%'
      THEN 'engagement'
    ELSE 'transactional'
  END;
  IF v_kind = 'engagement' AND coalesce(v_nudges, false) = false THEN
    RETURN NEW;
  END IF;

  v_token := public.ensure_mail_unsubscribe_token(NEW.user_id);
  v_subject := coalesce(nullif(NEW.title, ''), replace(NEW.type, '_', ' '));
  v_body := coalesce(nullif(NEW.body, ''), nullif(NEW.message, ''), v_subject);
  v_cta := CASE
    WHEN NEW.type LIKE 'PAYMENT%' OR NEW.type LIKE 'PLAN_%' OR NEW.type LIKE 'REFUND%' OR NEW.type = 'AMOUNT_MISMATCH'
      THEN v_site || '/billing'
    WHEN NEW.type IN ('NEW_TEST', 'NEW_MOCK') THEN v_site || '/mocks'
    WHEN NEW.type = 'WEEKLY_REPORT' THEN v_site || '/performance'
    ELSE v_site || '/notifications'
  END;

  INSERT INTO public.mail_outbox (
    idempotency_key, user_id, notification_log_id, to_email, from_kind,
    subject, html, template_key, kind, status
  ) VALUES (
    'notif:' || NEW.id::text,
    NEW.user_id,
    NEW.id,
    trim(v_email),
    CASE
      WHEN NEW.type LIKE 'SUPPORT%' THEN 'support'
      WHEN NEW.type LIKE 'PAYMENT%' OR NEW.type LIKE 'PLAN_%' OR NEW.type LIKE 'REFUND%' OR NEW.type = 'AMOUNT_MISMATCH' THEN 'billing'
      ELSE 'product'
    END,
    v_subject,
    '<div style="font-family:sans-serif;max-width:600px;margin:0 auto">'
      || '<h2 style="color:#1e3a5f;">' || replace(replace(replace(v_subject, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</h2>'
      || '<p style="white-space:pre-wrap;">' || replace(replace(replace(v_body, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</p>'
      || '<p><a href="' || v_cta || '">Open Mock Ninja</a></p>'
      || CASE WHEN v_kind = 'engagement' THEN
           '<p style="color:#666;font-size:12px;"><a href="' || v_site || '/unsubscribe?token=' || v_token || '">Stop engagement emails</a></p>'
         ELSE '' END
      || '</div>',
    NEW.type,
    v_kind,
    'pending'
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_published_mock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'PUBLISHED'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'PUBLISHED')
     AND coalesce(NEW.visibility, 'PUBLIC') = 'PUBLIC'
     AND coalesce(NEW.kind, 'STANDARD') = 'STANDARD'
     AND NEW.owner_user_id IS NULL THEN
    INSERT INTO public.notification_log (user_id, type, title, body)
    SELECT p.id,
           'NEW_MOCK',
           'A new mock is ready',
           coalesce(NEW.title, 'A new mock test') || ' is published. Open Mock tests to start. Paper id: ' || NEW.id::text
    FROM public.profiles p
    WHERE p.role = 'STUDENT'
      AND coalesce(p.notif_new_tests, true) = true
      AND NOT EXISTS (
        SELECT 1 FROM public.notification_log n
        WHERE n.user_id = p.id
          AND n.type = 'NEW_MOCK'
          AND n.body LIKE '%' || NEW.id::text || '%'
      );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_published_mock ON public.mock_tests;
CREATE TRIGGER trg_notify_published_mock
  AFTER INSERT OR UPDATE OF status ON public.mock_tests
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_published_mock();

CREATE OR REPLACE FUNCTION public.sweep_mail_events()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expired integer := 0;
  v_abandoned integer := 0;
  v_weekday integer;
  v_lb jsonb;
  v_min_cohort int;
  v_min_per_chapter int;
  v_min_total bigint;
  v_cohort int;
  v_week date;
BEGIN
  v_abandoned := public.expire_abandoned_checkouts();

  UPDATE public.user_subscriptions
  SET status = 'EXPIRED'
  WHERE status = 'ACTIVE'
    AND expires_at IS NOT NULL
    AND expires_at <= now();
  GET DIAGNOSTICS v_expired = ROW_COUNT;

  INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at)
  SELECT p.id, free_plan.id, 'ACTIVE', now()
  FROM public.profiles p
  CROSS JOIN LATERAL (
    SELECT id FROM public.subscription_plans WHERE slug = 'free' LIMIT 1
  ) free_plan
  WHERE p.role = 'STUDENT'
    AND NOT EXISTS (
      SELECT 1 FROM public.user_subscriptions us
      WHERE us.user_id = p.id AND us.status = 'ACTIVE'
    );

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT us.user_id,
         'PLAN_EXPIRING',
         'Your plan ends soon',
         'Your paid plan ends on ' || to_char(us.expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') || '. Renew from Billing to keep paid features.'
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.status = 'ACTIVE'
    AND sp.price_inr > 0
    AND us.expires_at IS NOT NULL
    AND us.expires_at > now()
    AND us.expires_at <= now() + interval '7 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = us.user_id
        AND n.type = 'PLAN_EXPIRING'
        AND n.created_at > now() - interval '2 days'
    );

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT us.user_id,
         'PLAN_EXPIRED',
         'Your paid plan has ended',
         'Paid features are paused. Renew from Billing whenever you want them back. Free practice stays available.'
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.status = 'EXPIRED'
    AND sp.price_inr > 0
    AND us.expires_at IS NOT NULL
    AND us.expires_at > now() - interval '2 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.user_subscriptions active
      JOIN public.subscription_plans paid ON paid.id = active.plan_id
      WHERE active.user_id = us.user_id
        AND active.status = 'ACTIVE'
        AND paid.price_inr > 0
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = us.user_id
        AND n.type = 'PLAN_EXPIRED'
        AND n.created_at > now() - interval '2 days'
    );

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT p.id,
         CASE WHEN p.last_active_at < now() - interval '3 days' THEN 'INACTIVE_3D' ELSE 'INACTIVE_2D' END,
         'Your practice streak is waiting',
         'A short daily practice set is ready when you are. Open Mock Ninja to continue.'
  FROM public.profiles p
  WHERE p.role = 'STUDENT'
    AND coalesce(p.email_nudges, false) = true
    AND p.last_active_at IS NOT NULL
    AND p.last_active_at < now() - interval '2 days'
    AND p.last_active_at > now() - interval '14 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = p.id
        AND n.type IN ('INACTIVE_2D', 'INACTIVE_3D')
        AND n.created_at > now() - interval '2 days'
    );

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT p.id,
         'DAILY_PRACTICE',
         'Today’s practice set is ready',
         'A short daily practice set is waiting. Open Mock Ninja and finish it before the day ends.'
  FROM public.profiles p
  WHERE p.role = 'STUDENT'
    AND coalesce(p.email_nudges, false) = true
    AND coalesce(p.notif_mock_reminders, true) = true
    AND p.last_active_at IS NOT NULL
    AND p.last_active_at > now() - interval '14 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.user_id = p.id
        AND a.status = 'SUBMITTED'
        AND a.submitted_at IS NOT NULL
        AND (a.submitted_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = p.id
        AND n.type = 'DAILY_PRACTICE'
        AND (n.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
    );

  v_weekday := EXTRACT(ISODOW FROM (now() AT TIME ZONE 'Asia/Kolkata'));
  IF v_weekday = 1 THEN
    INSERT INTO public.notification_log (user_id, type, title, body)
    SELECT p.id,
           'WEEKLY_REPORT',
           'Your weekly practice summary',
           'This week you submitted ' || stats.submitted_count::text
             || ' test' || CASE WHEN stats.submitted_count = 1 THEN '' ELSE 's' END
             || CASE
                  WHEN stats.avg_score IS NULL THEN '.'
                  ELSE ' with an average score of ' || trim(to_char(stats.avg_score, '999990.0')) || '.'
                END
             || ' Open Progress to review weak chapters and plan the next session.'
    FROM public.profiles p
    JOIN LATERAL (
      SELECT count(*)::int AS submitted_count,
             avg(a.score) AS avg_score
      FROM public.attempts a
      WHERE a.user_id = p.id
        AND a.status = 'SUBMITTED'
        AND a.submitted_at >= ((now() AT TIME ZONE 'Asia/Kolkata')::date - 7)
    ) stats ON true
    WHERE p.role = 'STUDENT'
      AND coalesce(p.notif_weekly_report, true) = true
      AND p.last_active_at IS NOT NULL
      AND p.last_active_at > now() - interval '30 days'
      AND NOT EXISTS (
        SELECT 1 FROM public.notification_log n
        WHERE n.user_id = p.id
          AND n.type = 'WEEKLY_REPORT'
          AND n.created_at > now() - interval '6 days'
      );
  END IF;

  v_lb := COALESCE((SELECT value FROM public.platform_settings WHERE key = 'LEADERBOARD_SETTINGS'), '{}'::jsonb);
  IF v_weekday = 1 AND COALESCE((v_lb->>'enabled')::boolean, false) THEN
    v_min_cohort := COALESCE((v_lb->>'min_cohort')::int, 30);
    v_min_per_chapter := COALESCE((v_lb->>'min_questions_per_chapter')::int, 8);
    v_min_total := COALESCE((v_lb->>'min_total')::bigint, 50);
    v_week := (date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata')))::date;

    SELECT count(*)::int INTO v_cohort
    FROM public.public_profiles pp
    WHERE pp.opt_in_leaderboard = true
      AND pp.hidden_by_admin = false
      AND NOT EXISTS (
        SELECT 1 FROM public.leaderboard_handle_blocklist hb WHERE hb.handle = lower(pp.handle)
      );

    IF v_cohort >= v_min_cohort THEN
      INSERT INTO public.leaderboard_rank_snapshots (user_id, week_start, rank, score)
      SELECT ranked.user_id, v_week, ranked.rank, ranked.score
      FROM (
        SELECT ms.user_id,
               COALESCE(sum(ms.score), 0)::numeric AS score,
               ROW_NUMBER() OVER (ORDER BY COALESCE(sum(ms.score), 0) DESC)::int AS rank
        FROM public.public_profiles pp
        JOIN public.mastery_scores ms ON ms.user_id = pp.user_id
        WHERE pp.opt_in_leaderboard = true
          AND pp.hidden_by_admin = false
          AND NOT EXISTS (
            SELECT 1 FROM public.leaderboard_handle_blocklist hb WHERE hb.handle = lower(pp.handle)
          )
          AND ms.evidence_count >= v_min_per_chapter
        GROUP BY ms.user_id
        HAVING sum(ms.evidence_count) >= v_min_total
      ) ranked
      ON CONFLICT (user_id, week_start) DO UPDATE
      SET rank = EXCLUDED.rank, score = EXCLUDED.score;

      INSERT INTO public.notification_log (user_id, type, title, body)
      SELECT cur.user_id,
             CASE
               WHEN prev.rank IS NOT NULL AND cur.rank > prev.rank THEN 'LEADERBOARD_OVERTAKE'
               ELSE 'LEADERBOARD_RANK'
             END,
             CASE
               WHEN prev.rank IS NULL THEN 'Your leaderboard rank is ready'
               WHEN cur.rank < prev.rank THEN 'You moved up the leaderboard'
               WHEN cur.rank > prev.rank THEN 'Your leaderboard rank changed'
               ELSE 'Your weekly leaderboard rank'
             END,
             CASE
               WHEN prev.rank IS NULL THEN 'You are currently rank ' || cur.rank::text || ' on the leaderboard.'
               WHEN cur.rank < prev.rank THEN 'You moved from rank ' || prev.rank::text || ' to rank ' || cur.rank::text || '.'
               WHEN cur.rank > prev.rank THEN 'Your rank moved from ' || prev.rank::text || ' to ' || cur.rank::text || '. Open the leaderboard to review this week.'
               ELSE 'You held rank ' || cur.rank::text || ' on the leaderboard this week.'
             END
      FROM public.leaderboard_rank_snapshots cur
      JOIN public.profiles p ON p.id = cur.user_id
      LEFT JOIN public.leaderboard_rank_snapshots prev
        ON prev.user_id = cur.user_id
       AND prev.week_start = (v_week - 7)
      WHERE cur.week_start = v_week
        AND p.role = 'STUDENT'
        AND coalesce(p.notif_leaderboard_updates, true) = true
        AND NOT EXISTS (
          SELECT 1 FROM public.notification_log n
          WHERE n.user_id = cur.user_id
            AND n.type IN ('LEADERBOARD_RANK', 'LEADERBOARD_OVERTAKE')
            AND n.created_at > now() - interval '6 days'
        );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'expired_plans', v_expired,
    'abandoned_checkouts', v_abandoned
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_mail_settings_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'resend_key_set', EXISTS (
      SELECT 1 FROM public.integration_secrets
      WHERE key = 'resend_api_key' AND length(value) > 0
    ),
    'from_email', COALESCE((
      SELECT value FROM public.integration_secrets WHERE key = 'resend_from_email'
    ), 'Mock Ninja <noreply@mockninja.in>'),
    'webhook_secret_set', EXISTS (
      SELECT 1 FROM public.integration_secrets
      WHERE key = 'resend_webhook_secret' AND length(value) > 0
    ),
    'dispatch_secret_set', EXISTS (
      SELECT 1 FROM public.integration_secrets
      WHERE key = 'mail_dispatch_secret' AND length(value) > 0
    ),
    'dispatch_url', COALESCE((
      SELECT value FROM public.integration_secrets WHERE key = 'mail_dispatch_url'
    ), 'https://supabase.mockninja.in/functions/v1/mail-dispatch'),
    'webhook_url', 'https://supabase.mockninja.in/functions/v1/resend-webhook'
  );
END;
$$;

DROP FUNCTION IF EXISTS public.admin_save_mail_settings(text, text);
CREATE OR REPLACE FUNCTION public.admin_save_mail_settings(
  p_resend_api_key text,
  p_from_email text DEFAULT NULL,
  p_resend_webhook_secret text DEFAULT NULL,
  p_dispatch_secret text DEFAULT NULL,
  p_dispatch_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text := btrim(COALESCE(p_resend_api_key, ''));
  v_from text := btrim(COALESCE(p_from_email, ''));
  v_webhook text := btrim(COALESCE(p_resend_webhook_secret, ''));
  v_dispatch text := btrim(COALESCE(p_dispatch_secret, ''));
  v_url text := btrim(COALESCE(p_dispatch_url, ''));
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF v_key <> '' AND (length(v_key) < 8 OR length(v_key) > 200 OR v_key ~ '\s') THEN
    RAISE EXCEPTION 'Resend API key is not valid';
  END IF;
  IF v_from <> '' AND (length(v_from) < 5 OR length(v_from) > 200) THEN
    RAISE EXCEPTION 'From address is not valid';
  END IF;
  IF v_webhook <> '' AND (length(v_webhook) < 8 OR length(v_webhook) > 200 OR v_webhook ~ '\s') THEN
    RAISE EXCEPTION 'Resend webhook secret is not valid';
  END IF;
  IF v_dispatch <> '' AND (length(v_dispatch) < 16 OR length(v_dispatch) > 200 OR v_dispatch ~ '\s') THEN
    RAISE EXCEPTION 'Mail dispatch secret is not valid';
  END IF;
  IF v_url <> '' AND (v_url !~ '^https://' OR length(v_url) > 300) THEN
    RAISE EXCEPTION 'Mail dispatch URL must be an https address';
  END IF;
  IF v_key <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('resend_api_key', v_key, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;
  IF v_from <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('resend_from_email', v_from, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;
  IF v_webhook <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('resend_webhook_secret', v_webhook, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;
  IF v_dispatch <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('mail_dispatch_secret', v_dispatch, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;
  IF v_url <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('mail_dispatch_url', v_url, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;
  RETURN public.admin_mail_settings_status();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_mail_settings_status() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_save_mail_settings(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mail_settings_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_mail_settings(text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.request_mail_dispatch()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_secret text;
  v_url text;
  v_request_id bigint;
BEGIN
  SELECT value INTO v_secret FROM public.integration_secrets WHERE key = 'mail_dispatch_secret';
  SELECT value INTO v_url FROM public.integration_secrets WHERE key = 'mail_dispatch_url';
  IF coalesce(v_url, '') = '' THEN
    v_url := 'https://supabase.mockninja.in/functions/v1/mail-dispatch';
  END IF;
  IF coalesce(v_secret, '') = '' THEN
    RETURN jsonb_build_object('queued', false, 'reason', 'dispatch secret missing');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RETURN jsonb_build_object('queued', false, 'reason', 'pg_net missing');
  END IF;
  SELECT net.http_post(
    url := v_url,
    body := jsonb_build_object('action', 'sweep'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-mail-dispatch-secret', v_secret
    )
  ) INTO v_request_id;
  RETURN jsonb_build_object('queued', true, 'request_id', v_request_id);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('queued', false, 'reason', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.request_mail_dispatch() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.request_mail_dispatch() TO service_role;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'mail-event-sweep';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    BEGIN
      PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'mail-dispatch-flush';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule(
      'mail-event-sweep',
      '15 1 * * *',
      $cron$SELECT public.sweep_mail_events();$cron$
    );
    PERFORM cron.schedule(
      'mail-dispatch-flush',
      '*/15 * * * *',
      $cron$SELECT public.request_mail_dispatch();$cron$
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'mail cron not scheduled: %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
