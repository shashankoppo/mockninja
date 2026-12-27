-- Reliable product mail, event sync, and launch-blocking query fixes.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.mail_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notification_log_id uuid REFERENCES public.notification_log(id) ON DELETE SET NULL,
  to_email text NOT NULL,
  from_kind text NOT NULL DEFAULT 'product',
  subject text NOT NULL,
  html text NOT NULL,
  template_key text,
  kind text NOT NULL DEFAULT 'transactional',
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  resend_id text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CONSTRAINT mail_outbox_status_check CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped', 'bounced')),
  CONSTRAINT mail_outbox_kind_check CHECK (kind IN ('transactional', 'engagement')),
  CONSTRAINT mail_outbox_idempotency_key_key UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_mail_outbox_dispatch
  ON public.mail_outbox (status, next_attempt_at, created_at);
CREATE INDEX IF NOT EXISTS idx_mail_outbox_user
  ON public.mail_outbox (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.mail_unsubscribe_tokens (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mail_rate_limits (
  bucket text NOT NULL,
  rate_key text NOT NULL,
  window_start timestamptz NOT NULL,
  hit_count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, rate_key, window_start)
);

ALTER TABLE public.mail_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mail_outbox FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_unsubscribe_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mail_outbox TO authenticated;

DROP POLICY IF EXISTS staff_select_mail_outbox ON public.mail_outbox;
CREATE POLICY staff_select_mail_outbox
  ON public.mail_outbox FOR SELECT TO authenticated
  USING (public.is_staff());

CREATE OR REPLACE FUNCTION public.ensure_mail_unsubscribe_token(p_user uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token text;
BEGIN
  SELECT token INTO v_token FROM public.mail_unsubscribe_tokens WHERE user_id = p_user;
  IF v_token IS NOT NULL THEN
    RETURN v_token;
  END IF;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.mail_unsubscribe_tokens (user_id, token)
  VALUES (p_user, v_token)
  ON CONFLICT (user_id) DO UPDATE SET token = public.mail_unsubscribe_tokens.token
  RETURNING token INTO v_token;
  RETURN v_token;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_mail_unsubscribe_token(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_mail_unsubscribe_token(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.consume_mail_unsubscribe(p_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN false;
  END IF;
  SELECT user_id INTO v_user
  FROM public.mail_unsubscribe_tokens
  WHERE token = trim(p_token);
  IF v_user IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.profiles
  SET email_nudges = false
  WHERE id = v_user;
  INSERT INTO public.notification_log (user_id, type, title, body)
  VALUES (v_user, 'UNSUBSCRIBE', 'Engagement emails stopped', 'You will still receive billing, guardian, and support mail.');
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_mail_unsubscribe(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_mail_unsubscribe(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.touch_last_active()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.profiles
  SET last_active_at = now()
  WHERE id = auth.uid()
    AND (last_active_at IS NULL OR last_active_at < now() - interval '10 minutes');
END;
$$;

REVOKE ALL ON FUNCTION public.touch_last_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_last_active() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mail_rate_allow(p_bucket text, p_key text, p_limit integer, p_window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_window timestamptz;
  v_count integer;
BEGIN
  v_window := to_timestamp(floor(extract(epoch FROM now()) / GREATEST(p_window_seconds, 1)) * GREATEST(p_window_seconds, 1));
  INSERT INTO public.mail_rate_limits (bucket, rate_key, window_start, hit_count)
  VALUES (p_bucket, left(coalesce(p_key, ''), 200), v_window, 1)
  ON CONFLICT (bucket, rate_key, window_start)
  DO UPDATE SET hit_count = public.mail_rate_limits.hit_count + 1
  RETURNING hit_count INTO v_count;
  RETURN v_count <= GREATEST(p_limit, 1);
END;
$$;

REVOKE ALL ON FUNCTION public.mail_rate_allow(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_rate_allow(text, text, integer, integer) TO service_role;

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
BEGIN
  SELECT email, email_nudges, role INTO v_email, v_nudges, v_role
  FROM public.profiles
  WHERE id = NEW.user_id;
  IF v_email IS NULL OR length(trim(v_email)) = 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.type = 'SUPPORT_INQUIRY' AND v_role = 'ADMIN' THEN
    RETURN NEW;
  END IF;

  v_kind := CASE
    WHEN NEW.type IN ('INACTIVE_2D', 'INACTIVE_3D', 'DAILY_PRACTICE') THEN 'engagement'
    ELSE 'transactional'
  END;
  IF v_kind = 'engagement' AND coalesce(v_nudges, false) = false THEN
    RETURN NEW;
  END IF;

  v_token := public.ensure_mail_unsubscribe_token(NEW.user_id);
  v_subject := coalesce(nullif(NEW.title, ''), replace(NEW.type, '_', ' '));
  v_body := coalesce(nullif(NEW.body, ''), nullif(NEW.message, ''), v_subject);

  INSERT INTO public.mail_outbox (
    idempotency_key, user_id, notification_log_id, to_email, from_kind,
    subject, html, template_key, kind, status
  ) VALUES (
    'notif:' || NEW.id::text,
    NEW.user_id,
    NEW.id,
    trim(v_email),
    CASE WHEN NEW.type LIKE 'SUPPORT%' THEN 'support' ELSE 'product' END,
    v_subject,
    '<div style="font-family:sans-serif;max-width:600px;margin:0 auto">'
      || '<h2 style="color:#1e3a5f;">' || replace(replace(replace(v_subject, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</h2>'
      || '<p style="white-space:pre-wrap;">' || replace(replace(replace(v_body, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</p>'
      || '<p><a href="' || v_site || '/notifications">Open notifications</a></p>'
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

DROP TRIGGER IF EXISTS trg_enqueue_notification_mail ON public.notification_log;
CREATE TRIGGER trg_enqueue_notification_mail
  AFTER INSERT ON public.notification_log
  FOR EACH ROW
  EXECUTE FUNCTION public.enqueue_notification_mail();

CREATE OR REPLACE FUNCTION public.sweep_mail_events()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expiring int := 0;
  v_expired int := 0;
  v_inactive2 int := 0;
  v_inactive3 int := 0;
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT s.user_id, s.id AS sub_id
    FROM public.user_subscriptions s
    WHERE s.status = 'ACTIVE'
      AND s.expires_at IS NOT NULL
      AND s.expires_at > now()
      AND s.expires_at <= now() + interval '7 days'
      AND NOT EXISTS (
        SELECT 1 FROM public.notification_log n
        WHERE n.user_id = s.user_id
          AND n.type = 'PLAN_EXPIRING'
          AND n.created_at > now() - interval '3 days'
      )
  LOOP
    INSERT INTO public.notification_log (user_id, type, title, body)
    VALUES (r.user_id, 'PLAN_EXPIRING', 'Your plan is ending soon', 'Renew from Billing to keep paid mocks, analytics, and downloads.');
    v_expiring := v_expiring + 1;
  END LOOP;

  FOR r IN
    SELECT DISTINCT s.user_id
    FROM public.user_subscriptions s
    WHERE s.status = 'ACTIVE'
      AND s.expires_at IS NOT NULL
      AND s.expires_at <= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.notification_log n
        WHERE n.user_id = s.user_id
          AND n.type = 'PLAN_EXPIRED'
          AND n.created_at > now() - interval '2 days'
      )
  LOOP
    INSERT INTO public.notification_log (user_id, type, title, body)
    VALUES (r.user_id, 'PLAN_EXPIRED', 'Your paid plan has ended', 'You are back on the free plan. Renew any time from Billing.');
    v_expired := v_expired + 1;
  END LOOP;

  FOR r IN
    SELECT p.id
    FROM public.profiles p
    WHERE p.role = 'STUDENT'
      AND p.email_nudges = true
      AND p.last_active_at IS NOT NULL
      AND p.last_active_at < now() - interval '3 days'
      AND p.last_active_at > now() - interval '6 days'
      AND NOT EXISTS (
        SELECT 1 FROM public.notification_log n
        WHERE n.user_id = p.id AND n.type = 'INACTIVE_3D' AND n.created_at > now() - interval '5 days'
      )
  LOOP
    INSERT INTO public.notification_log (user_id, type, title, body)
    VALUES (r.id, 'INACTIVE_3D', 'Your practice streak is waiting', 'Open Mock Ninja and finish today’s practice set.');
    v_inactive3 := v_inactive3 + 1;
  END LOOP;

  FOR r IN
    SELECT p.id
    FROM public.profiles p
    WHERE p.role = 'STUDENT'
      AND p.email_nudges = true
      AND p.last_active_at IS NOT NULL
      AND p.last_active_at < now() - interval '2 days'
      AND p.last_active_at >= now() - interval '3 days'
      AND NOT EXISTS (
        SELECT 1 FROM public.notification_log n
        WHERE n.user_id = p.id AND n.type IN ('INACTIVE_2D', 'INACTIVE_3D') AND n.created_at > now() - interval '4 days'
      )
  LOOP
    INSERT INTO public.notification_log (user_id, type, title, body)
    VALUES (r.id, 'INACTIVE_2D', 'Two days since your last practice', 'A short DPP today keeps the habit going.');
    v_inactive2 := v_inactive2 + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'plan_expiring', v_expiring,
    'plan_expired', v_expired,
    'inactive_2d', v_inactive2,
    'inactive_3d', v_inactive3
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sweep_mail_events() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_mail_events() TO service_role;

CREATE OR REPLACE FUNCTION public.bind_support_inquiry_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    NEW.user_id := NULL;
  ELSE
    NEW.user_id := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bind_support_inquiry_owner ON public.support_inquiries;
CREATE TRIGGER trg_bind_support_inquiry_owner
  BEFORE INSERT ON public.support_inquiries
  FOR EACH ROW
  EXECUTE FUNCTION public.bind_support_inquiry_owner();

CREATE OR REPLACE FUNCTION public.get_leaderboard(p_subject_id integer, p_limit integer DEFAULT 50)
RETURNS TABLE(handle text, user_id uuid, subject_score numeric, question_count bigint, belt text, rank integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v jsonb := COALESCE((SELECT value FROM public.platform_settings WHERE key = 'LEADERBOARD_SETTINGS'), '{}'::jsonb);
  v_min_cohort int := COALESCE((v->>'min_cohort')::int, 30);
  v_min_per_chapter int := COALESCE((v->>'min_questions_per_chapter')::int, 8);
  v_min_total bigint := COALESCE((v->>'min_total')::bigint, 50);
  v_list_size int := LEAST(p_limit, COALESCE((v->>'list_size')::int, 50));
  v_subjects jsonb := COALESCE(v->'subjects_shown', '[]'::jsonb);
  v_cohort int;
  v_all boolean := p_subject_id IS NULL OR p_subject_id = 0;
BEGIN
  IF NOT COALESCE((v->>'enabled')::boolean, false) THEN
    RETURN;
  END IF;
  IF NOT v_all AND jsonb_array_length(v_subjects) > 0 AND NOT (v_subjects @> to_jsonb(p_subject_id)) THEN
    RETURN;
  END IF;

  SELECT count(*)::int INTO v_cohort
  FROM public.public_profiles pp
  WHERE pp.opt_in_leaderboard = true
    AND pp.hidden_by_admin = false
    AND NOT EXISTS (SELECT 1 FROM public.leaderboard_handle_blocklist hb WHERE hb.handle = lower(pp.handle));

  IF v_cohort < v_min_cohort THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    pp.handle,
    ms.user_id,
    COALESCE(sum(ms.score), 0)::numeric,
    COALESCE(sum(ms.evidence_count), 0)::bigint,
    MAX(ms.belt)::text,
    ROW_NUMBER() OVER (ORDER BY sum(ms.score) DESC)::int
  FROM public.public_profiles pp
  JOIN public.mastery_scores ms ON ms.user_id = pp.user_id
  JOIN public.chapters c ON c.id = ms.chapter_id
  WHERE pp.opt_in_leaderboard = true
    AND pp.hidden_by_admin = false
    AND NOT EXISTS (SELECT 1 FROM public.leaderboard_handle_blocklist hb WHERE hb.handle = lower(pp.handle))
    AND (v_all OR c.subject_id = p_subject_id)
    AND ms.evidence_count >= v_min_per_chapter
  GROUP BY pp.handle, ms.user_id
  HAVING sum(ms.evidence_count) >= v_min_total
  ORDER BY sum(ms.score) DESC
  LIMIT v_list_size;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_leaderboard(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_leaderboard(integer, integer) TO authenticated;

REVOKE UPDATE ON public.notification_log FROM authenticated;
GRANT UPDATE (read_at) ON public.notification_log TO authenticated;

UPDATE public.mock_tests
SET visibility = 'PRIVATE',
    kind = CASE
      WHEN kind = 'STANDARD' AND title ILIKE '%mistake re-attempt%' THEN 'MISTAKE_REATTEMPT'
      ELSE kind
    END
WHERE owner_user_id IS NOT NULL
   OR kind IN ('MISTAKE_REATTEMPT', 'CUSTOM_TOPICS', 'DAILY_TARGET', 'AI_STUDIO')
   OR title ILIKE '%mistake re-attempt%';

DROP POLICY IF EXISTS "select_published_mocks" ON public.mock_tests;
CREATE POLICY "select_published_mocks" ON public.mock_tests
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR owner_user_id = auth.uid()
    OR (
      status = 'PUBLISHED'
      AND visibility = 'PUBLIC'
      AND owner_user_id IS NULL
      AND kind = 'STANDARD'
    )
  );

DROP POLICY IF EXISTS "select_published_mocks_anon" ON public.mock_tests;
CREATE POLICY "select_published_mocks_anon" ON public.mock_tests
  FOR SELECT TO anon
  USING (
    status = 'PUBLISHED'
    AND visibility = 'PUBLIC'
    AND owner_user_id IS NULL
    AND kind = 'STANDARD'
  );

DROP POLICY IF EXISTS "select_mtq" ON public.mock_test_questions;
CREATE POLICY "select_mtq" ON public.mock_test_questions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.mock_tests mt
      WHERE mt.id = mock_test_questions.mock_test_id
        AND (
          public.is_staff()
          OR mt.owner_user_id = auth.uid()
          OR (
            mt.status = 'PUBLISHED'
            AND mt.visibility = 'PUBLIC'
            AND mt.owner_user_id IS NULL
            AND mt.kind = 'STANDARD'
          )
        )
    )
  );

DROP POLICY IF EXISTS "select_mtq_anon" ON public.mock_test_questions;
CREATE POLICY "select_mtq_anon" ON public.mock_test_questions
  FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.mock_tests mt
      WHERE mt.id = mock_test_questions.mock_test_id
        AND mt.status = 'PUBLISHED'
        AND mt.visibility = 'PUBLIC'
        AND mt.owner_user_id IS NULL
        AND mt.kind = 'STANDARD'
    )
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'mail-event-sweep';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule(
      'mail-event-sweep',
      '15 1 * * *',
      $cron$SELECT public.sweep_mail_events();$cron$
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'mail-event-sweep cron not scheduled: %', SQLERRM;
END $$;
