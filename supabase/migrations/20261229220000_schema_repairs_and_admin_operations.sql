-- Repair broken database functions and relationships found in the schema
-- audit, and add the admin operations the console needs. Idempotent.

-- ─── access hardening ──────────────────────────────────────────────────
ALTER TABLE public.platform_owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_owners FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.guardian_consent_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_inactive_for_nudge FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_inactive_for_nudge TO service_role;

-- Students can reorder their own focus topics.
DROP POLICY IF EXISTS "update_own_focus_topics" ON public.student_focus_topics;
CREATE POLICY "update_own_focus_topics" ON public.student_focus_topics
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
REVOKE UPDATE ON public.student_focus_topics FROM authenticated;
GRANT UPDATE (position) ON public.student_focus_topics TO authenticated;

-- ─── relationships used by admin screens ───────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['transactions', 'refund_requests', 'user_subscriptions'] LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_profile_fkey');
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL NOT VALID',
      t, t || '_profile_fkey');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['referral_codes', 'custom_practice_sets'] LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_profile_fkey');
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE NOT VALID',
      t, t || '_profile_fkey');
  END LOOP;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND contype = 'f'
      AND pg_get_constraintdef(oid) ILIKE 'FOREIGN KEY (referred_by)%'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_referred_by_fkey
  FOREIGN KEY (referred_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- ─── staff read access for operations screens ──────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['custom_practice_sets', 'student_focus_topics', 'study_plan_completions',
                           'question_bookmarks', 'mistake_archives', 'leaderboard_rank_snapshots'] LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'staff_read_' || t, t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_staff())', 'staff_read_' || t, t);
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_audit_log_created ON public.audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_log_created ON public.notification_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_referred_by ON public.profiles (referred_by) WHERE referred_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_custom_practice_sets_created ON public.custom_practice_sets (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_daily_mocks_date ON public.user_daily_mocks (for_date DESC);
CREATE INDEX IF NOT EXISTS idx_attempts_started ON public.attempts (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_created ON public.transactions (created_at DESC);

-- ─── admin notices ─────────────────────────────────────────────────────
ALTER TABLE public.notification_log DROP CONSTRAINT IF EXISTS notification_log_type_check;
ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_type_check
  CHECK (type IN (
    'INACTIVE_2D','INACTIVE_3D','GUARDIAN_CONSENT','GUARDIAN_DECLINED','UNSUBSCRIBE',
    'SUPPORT_INQUIRY','SUPPORT_REPLY','PAYMENT_SUCCESS','PAYMENT_FAILED',
    'PLAN_RENEWED','PLAN_UPGRADED','PLAN_EXPIRING','PLAN_EXPIRED',
    'REFUND_APPROVED','REFUND_REJECTED','DAILY_PRACTICE','AMOUNT_MISMATCH','QUESTION_REPORT',
    'WEEKLY_REPORT','NEW_TEST','NEW_MOCK','LEADERBOARD_RANK','LEADERBOARD_OVERTAKE',
    'ADMIN_NOTICE','ADMIN_BROADCAST','ADMIN_MESSAGE'
  )) NOT VALID;

-- ─── repaired functions ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.refresh_mastery(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  rec record;
  weighted_score numeric;
  hard_correct int;
  total_evidence int;
  new_belt text;
  half_life_days int := 45;
BEGIN
  FOR rec IN
    SELECT
      q.chapter_id,
      count(DISTINCT q.id) AS evidence_count,
      sum(
        CASE
          WHEN r.answer IS NULL THEN 0
          WHEN r.is_correct = true THEN
            CASE q.difficulty
              WHEN 'HARD' THEN 3.0
              WHEN 'MEDIUM' THEN 2.0
              WHEN 'EASY' THEN 1.0
            END
          ELSE 0
        END
      ) AS raw_score,
      sum(
        CASE
          WHEN r.answer IS NOT NULL THEN
            CASE q.difficulty
              WHEN 'HARD' THEN 3.0
              WHEN 'MEDIUM' THEN 2.0
              WHEN 'EASY' THEN 1.0
            END
          ELSE 0
        END
      ) AS max_possible,
      count(DISTINCT CASE WHEN r.is_correct = true AND q.difficulty = 'HARD' THEN q.id END) AS hard_correct,
      max(COALESCE(a.submitted_at, a.started_at)) AS latest_answer_at
    FROM public.responses r
    JOIN public.attempts a ON a.id = r.attempt_id
    JOIN public.questions q ON q.id = r.question_id
    WHERE a.user_id = p_user
      AND a.status IN ('SUBMITTED', 'EXPIRED', 'REATTEMPT')
      AND q.review_status = 'PUBLISHED'
    GROUP BY q.chapter_id
  LOOP
    -- Apply time decay
    weighted_score := CASE
      WHEN rec.max_possible > 0 THEN (rec.raw_score / rec.max_possible) * 100
      ELSE 0
    END;
    total_evidence := rec.evidence_count;
    hard_correct := COALESCE(rec.hard_correct, 0);

    -- Determine belt
    new_belt := 'UNRATED';
    IF total_evidence >= 8 THEN
      IF total_evidence >= 25 AND hard_correct >= 5 AND weighted_score >= 85 THEN
        new_belt := 'BLACK';
      ELSIF weighted_score >= 75 THEN
        new_belt := 'BROWN';
      ELSIF weighted_score >= 60 THEN
        new_belt := 'BLUE';
      ELSIF weighted_score >= 45 THEN
        new_belt := 'GREEN';
      ELSIF weighted_score >= 30 THEN
        new_belt := 'YELLOW';
      ELSE
        new_belt := 'WHITE';
      END IF;
    END IF;

    -- Upsert mastery_scores
    INSERT INTO public.mastery_scores (user_id, chapter_id, belt, score, evidence_count, latest_answer_at, updated_at)
    VALUES (p_user, rec.chapter_id, new_belt, weighted_score, total_evidence, rec.latest_answer_at, now())
    ON CONFLICT (user_id, chapter_id)
    DO UPDATE SET
      belt = EXCLUDED.belt,
      score = EXCLUDED.score,
      evidence_count = EXCLUDED.evidence_count,
      latest_answer_at = EXCLUDED.latest_answer_at,
      updated_at = now();
  END LOOP;

  -- Remove mastery rows for chapters with no evidence
  DELETE FROM public.mastery_scores
  WHERE user_id = p_user
  AND chapter_id NOT IN (
    SELECT DISTINCT q.chapter_id
    FROM public.responses r
    JOIN public.attempts a ON a.id = r.attempt_id
    JOIN public.questions q ON q.id = r.question_id
    WHERE a.user_id = p_user
      AND a.status IN ('SUBMITTED', 'EXPIRED', 'REATTEMPT')
      AND q.review_status = 'PUBLISHED'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.request_account_deletion()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_days integer := 7;
  v_request public.deletion_requests;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT GREATEST(0, LEAST(90, COALESCE((value->>'days')::integer, 7)))
  INTO v_days
  FROM public.platform_settings
  WHERE key = 'ACCOUNT_DELETION_GRACE_DAYS';

  v_days := COALESCE(v_days, 7);

  SELECT * INTO v_request
  FROM public.deletion_requests
  WHERE user_id = v_user_id
    AND status IN ('REQUESTED', 'SCHEDULED')
  ORDER BY requested_at DESC
  LIMIT 1;

  IF v_request.id IS NULL THEN
    INSERT INTO public.deletion_requests (
      user_id, requested_by_role, source, status, requested_at, scheduled_for
    )
    SELECT
      v_user_id,
      p.role,
      'SELF',
      'SCHEDULED',
      now(),
      now() + make_interval(days => v_days)
    FROM public.profiles p
    WHERE p.id = v_user_id
    RETURNING * INTO v_request;
  END IF;

  IF v_request.id IS NULL THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  RETURN jsonb_build_object(
    'request_id', v_request.id,
    'status', v_request.status,
    'scheduled_for', v_request.scheduled_for,
    'grace_days', v_days
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_referral_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text;
  v_user_id uuid := auth.uid();
  v_existing text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT code INTO v_existing FROM referral_codes WHERE user_id = v_user_id;
  IF v_existing IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  LOOP
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM referral_codes WHERE code = v_code);
  END LOOP;

  INSERT INTO referral_codes (user_id, code) VALUES (v_user_id, v_code);
  RETURN v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_user_data(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cleared jsonb := '{}'::jsonb;
  v_count int;
  v_subject_hash text;
BEGIN
  -- Manifest: every table that references the user, in dependency order.

  -- 1. responses (via attempts)
  DELETE FROM responses WHERE attempt_id IN (SELECT id FROM attempts WHERE user_id = p_user_id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('responses', v_count);

  -- 2. attempts
  DELETE FROM attempts WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('attempts', v_count);

  -- 3. responses (direct user references, if any exist)
  DELETE FROM responses r USING attempts a WHERE a.user_id = p_user_id AND r.attempt_id = a.id;

  -- 4. mastery_scores
  DELETE FROM mastery_scores WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('mastery_scores', v_count);

  -- 5. student_focus_topics
  DELETE FROM student_focus_topics WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('student_focus_topics', v_count);

  -- 6. user_daily_mocks
  DELETE FROM user_daily_mocks WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('user_daily_mocks', v_count);

  -- 7. notification_log
  DELETE FROM notification_log WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('notification_log', v_count);

  -- 8. push_subscriptions
  DELETE FROM push_subscriptions WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('push_subscriptions', v_count);

  -- 9. question_bookmarks (via attempts SET NULL, but clean explicitly)
  DELETE FROM question_bookmarks WHERE attempt_id IN (SELECT id FROM attempts WHERE user_id = p_user_id);

  -- 10. question_reports
  DELETE FROM question_reports WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('question_reports', v_count);

  -- 11. test_feedback
  DELETE FROM test_feedback WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('test_feedback', v_count);

  -- 12. integrity_events
  DELETE FROM integrity_events WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('integrity_events', v_count);

  -- 13. custom_practice_sets
  DELETE FROM custom_practice_sets WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('custom_practice_sets', v_count);

  -- 14. personal mocks (PRIVATE mocks owned by user)
  DELETE FROM mock_test_questions WHERE mock_test_id IN (
    SELECT id FROM mock_tests WHERE owner_user_id = p_user_id
  );
  DELETE FROM mock_tests WHERE owner_user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('personal_mocks', v_count);

  -- 15. public_profiles
  DELETE FROM public_profiles WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('public_profiles', v_count);

  -- 16. consent_events
  DELETE FROM consent_events WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('consent_events', v_count);

  -- 17. deletion_requests (keep the audit trail but mark completed — actually delete to avoid FK)
  -- We handle deletion_requests separately: the edge function creates the audit row.

  -- 18. support_inquiries (nullable user_id, no FK) — anonymise
  UPDATE support_inquiries SET user_id = NULL WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('support_inquiries_anonymised', v_count);

  -- 19. ai_usage_ledger — anonymise (set user_id NULL)
  UPDATE ai_usage_ledger SET created_by = NULL WHERE created_by = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('ai_usage_ledger_anonymised', v_count);

  -- 20. transactions — anonymise (set user_id NULL, keep amounts/invoice)
  UPDATE transactions SET user_id = NULL WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('transactions_anonymised', v_count);

  -- 21. refund_requests — anonymise (set user_id NULL)
  UPDATE refund_requests SET user_id = NULL WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('refund_requests_anonymised', v_count);

  -- 22. user_subscriptions — anonymise (set user_id NULL)
  UPDATE user_subscriptions SET user_id = NULL WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('user_subscriptions_anonymised', v_count);

  -- 23. profiles.referred_by — clear referrals pointing to this user
  UPDATE profiles SET referred_by = NULL WHERE referred_by = p_user_id;

  -- 24. referral_codes (if table exists) — delete
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'referral_codes') THEN
    DELETE FROM referral_codes WHERE user_id = p_user_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_cleared := v_cleared || jsonb_build_object('referral_codes', v_count);
  END IF;

  -- 25. promo_codes.created_by — anonymise
  UPDATE promo_codes SET created_by = NULL WHERE created_by = p_user_id;

  -- 26. questions.created_by / reviewed_by — anonymise
  UPDATE questions SET created_by = NULL WHERE created_by = p_user_id;
  UPDATE questions SET reviewed_by = NULL WHERE reviewed_by = p_user_id;

  -- 27. platform_settings.updated_by — anonymise
  UPDATE platform_settings SET updated_by = NULL WHERE updated_by = p_user_id;

  -- 28. test_feedback already handled above

  DELETE FROM public.mail_outbox WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('mail_outbox', v_count);

  -- 29. Finally delete the profile row
  DELETE FROM profiles WHERE id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_cleared := v_cleared || jsonb_build_object('profiles', v_count);

  -- 30. Write deletion_audit row (no personal data)
  v_subject_hash := encode(sha256(convert_to(p_user_id::text || now()::text, 'UTF8')), 'hex');
  INSERT INTO deletion_audit (subject_hash, actor_role, tables_cleared)
  VALUES (v_subject_hash, 'ADMIN', v_cleared);

  RETURN v_cleared;
END;
$$;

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
  IF NEW.type IN ('SUPPORT_REPLY', 'GUARDIAN_CONSENT', 'GUARDIAN_DECLINED', 'ADMIN_NOTICE') THEN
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
    WHEN NEW.type IN ('INACTIVE_2D', 'INACTIVE_3D', 'DAILY_PRACTICE', 'WEEKLY_REPORT', 'NEW_TEST', 'NEW_MOCK', 'ADMIN_BROADCAST')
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

REVOKE ALL ON FUNCTION public.refresh_mastery(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_mastery(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.delete_user_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_data(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.request_account_deletion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_account_deletion() TO authenticated;
REVOKE ALL ON FUNCTION public.generate_referral_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_referral_code() TO authenticated;
REVOKE ALL ON FUNCTION public.enqueue_notification_mail() FROM PUBLIC, anon, authenticated;

-- ─── audit trail for direct admin edits ────────────────────────────────
CREATE OR REPLACE FUNCTION public.audit_admin_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_new jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_row jsonb := COALESCE(v_new, v_old);
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  k text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff() THEN
    RETURN NULL;
  END IF;
  FOR k IN SELECT jsonb_object_keys(v_row) LOOP
    CONTINUE WHEN k IN ('updated_at', 'statement_tex', 'solution_tex', 'options_json', 'answer_json', 'body', 'ai_validation_json', 'statement_hash');
    IF TG_OP <> 'UPDATE' OR (v_old -> k) IS DISTINCT FROM (v_new -> k) THEN
      IF v_old IS NOT NULL THEN v_before := v_before || jsonb_build_object(k, v_old -> k); END IF;
      IF v_new IS NOT NULL THEN v_after := v_after || jsonb_build_object(k, v_new -> k); END IF;
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_after = '{}'::jsonb THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.audit_log (actor_id, action, target, before_value, after_value)
  VALUES (
    auth.uid(),
    upper(TG_TABLE_NAME) || '_' || CASE TG_OP WHEN 'INSERT' THEN 'CREATED' WHEN 'UPDATE' THEN 'UPDATED' ELSE 'DELETED' END,
    COALESCE(v_row ->> 'id', v_row ->> 'key', TG_TABLE_NAME),
    CASE WHEN v_old IS NULL THEN NULL ELSE v_before END,
    CASE WHEN v_new IS NULL THEN NULL ELSE v_after END
  );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_admin_change() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscription_plans', 'promo_codes', 'user_subscriptions', 'platform_settings',
                           'test_series', 'pyq_papers', 'chapters', 'subjects'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_admin_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_audit_admin_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_admin_change()', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_audit_admin_change ON public.mock_tests;
CREATE TRIGGER trg_audit_admin_change AFTER UPDATE OF status, access, visibility OR DELETE ON public.mock_tests
  FOR EACH ROW EXECUTE FUNCTION public.audit_admin_change();
DROP TRIGGER IF EXISTS trg_audit_admin_change ON public.questions;
CREATE TRIGGER trg_audit_admin_change AFTER UPDATE OF review_status OR DELETE ON public.questions
  FOR EACH ROW EXECUTE FUNCTION public.audit_admin_change();

-- ─── send a notice to students ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_send_notification(
  p_audience text,
  p_title text,
  p_body text,
  p_email boolean DEFAULT false,
  p_user_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_title text := btrim(COALESCE(p_title, ''));
  v_body text := btrim(COALESCE(p_body, ''));
  v_type text;
  v_count integer;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'Title must be 3 to 120 characters';
  END IF;
  IF char_length(v_body) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'Message must be 3 to 2000 characters';
  END IF;
  IF p_audience NOT IN ('ALL', 'PAID', 'FREE', 'ONE') THEN
    RAISE EXCEPTION 'Unknown audience';
  END IF;
  IF p_audience = 'ONE' AND p_user_id IS NULL THEN
    RAISE EXCEPTION 'Choose a student';
  END IF;
  v_type := CASE
    WHEN NOT COALESCE(p_email, false) THEN 'ADMIN_NOTICE'
    WHEN p_audience = 'ONE' THEN 'ADMIN_MESSAGE'
    ELSE 'ADMIN_BROADCAST'
  END;

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT p.id, v_type, v_title, v_body
  FROM public.profiles p
  WHERE CASE p_audience
    WHEN 'ONE' THEN p.id = p_user_id
    ELSE p.role = 'STUDENT' AND COALESCE(p.status, 'ACTIVE') <> 'SUSPENDED' AND (
      p_audience = 'ALL'
      OR (p_audience = 'PAID' AND public.has_active_paid_plan(p.id))
      OR (p_audience = 'FREE' AND NOT public.has_active_paid_plan(p.id))
    )
  END;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO public.audit_log (actor_id, action, target, after_value)
  VALUES (auth.uid(), 'NOTIFICATION_SENT', COALESCE(p_user_id::text, p_audience),
          jsonb_build_object('title', v_title, 'recipients', v_count, 'email', COALESCE(p_email, false)));
  RETURN v_count;
END;
$$;

-- ─── one student's full picture ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_student_overview(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student not found';
  END IF;
  RETURN jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'gate', public.student_product_gate(p_user_id),
    'handle', (SELECT to_jsonb(pp) FROM public.public_profiles pp WHERE pp.user_id = p_user_id),
    'referral', (SELECT jsonb_build_object('code', r.code, 'times_used', r.times_used) FROM public.referral_codes r WHERE r.user_id = p_user_id),
    'referrals_made', (SELECT count(*) FROM public.profiles x WHERE x.referred_by = p_user_id),
    'limits', (SELECT to_jsonb(l) FROM public.student_plan_dpp_limits(p_user_id) l LIMIT 1),
    'stats', jsonb_build_object(
      'attempts', (SELECT count(*) FROM public.attempts a WHERE a.user_id = p_user_id),
      'submitted', (SELECT count(*) FROM public.attempts a WHERE a.user_id = p_user_id AND a.status = 'SUBMITTED'),
      'avg_pct', (SELECT round(avg(COALESCE(a.score, 0) * 100.0 / NULLIF(m.total_marks, 0)), 1)
                  FROM public.attempts a JOIN public.mock_tests m ON m.id = a.mock_test_id
                  WHERE a.user_id = p_user_id AND a.status = 'SUBMITTED'),
      'paid_inr', (SELECT COALESCE(sum(t.amount_inr), 0) FROM public.transactions t WHERE t.user_id = p_user_id AND t.status = 'SUCCESS'),
      'bookmarks', (SELECT count(*) FROM public.question_bookmarks b WHERE b.user_id = p_user_id),
      'daily_mocks', (SELECT count(*) FROM public.user_daily_mocks d WHERE d.user_id = p_user_id),
      'custom_sets', (SELECT count(*) FROM public.custom_practice_sets c WHERE c.user_id = p_user_id),
      'integrity_events', (SELECT count(*) FROM public.integrity_events i WHERE i.user_id = p_user_id),
      'push_devices', (SELECT count(*) FROM public.push_subscriptions s WHERE s.user_id = p_user_id)
    ),
    'subscriptions', (SELECT COALESCE(jsonb_agg(x ORDER BY x.started_at DESC), '[]'::jsonb) FROM (
      SELECT us.id, us.status, us.started_at, us.expires_at, sp.name AS plan, sp.price_inr
      FROM public.user_subscriptions us LEFT JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = p_user_id ORDER BY us.started_at DESC LIMIT 20) x),
    'transactions', (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT t.id, t.invoice_number, t.amount_inr, t.status, t.created_at, sp.name AS plan
      FROM public.transactions t LEFT JOIN public.subscription_plans sp ON sp.id = t.plan_id
      WHERE t.user_id = p_user_id ORDER BY t.created_at DESC LIMIT 20) x),
    'attempts', (SELECT COALESCE(jsonb_agg(x ORDER BY x.started_at DESC), '[]'::jsonb) FROM (
      SELECT a.id, a.status, a.score, a.started_at, a.integrity_outcome, m.title, m.total_marks, m.kind
      FROM public.attempts a JOIN public.mock_tests m ON m.id = a.mock_test_id
      WHERE a.user_id = p_user_id ORDER BY a.started_at DESC LIMIT 20) x),
    'mastery', (SELECT COALESCE(jsonb_agg(x ORDER BY x.score DESC), '[]'::jsonb) FROM (
      SELECT c.name AS chapter, s.name AS subject, ms.belt, ms.score, ms.evidence_count
      FROM public.mastery_scores ms JOIN public.chapters c ON c.id = ms.chapter_id JOIN public.subjects s ON s.id = c.subject_id
      WHERE ms.user_id = p_user_id ORDER BY ms.score DESC LIMIT 30) x),
    'focus', (SELECT COALESCE(jsonb_agg(c.name ORDER BY f.position), '[]'::jsonb)
      FROM public.student_focus_topics f JOIN public.chapters c ON c.id = f.chapter_id WHERE f.user_id = p_user_id),
    'tickets', (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT i.id, i.subject, i.status, i.created_at FROM public.support_inquiries i
      WHERE i.user_id = p_user_id OR lower(i.email) = lower(v_profile.email) ORDER BY i.created_at DESC LIMIT 10) x),
    'notifications', (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT n.id, n.type, n.title, n.read_at, n.created_at FROM public.notification_log n
      WHERE n.user_id = p_user_id ORDER BY n.created_at DESC LIMIT 15) x),
    'mail', (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.id, o.subject, o.status, o.last_error, o.created_at FROM public.mail_outbox o
      WHERE o.user_id = p_user_id ORDER BY o.created_at DESC LIMIT 15) x),
    'consent', (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT e.id, e.type, e.created_at FROM public.consent_events e WHERE e.user_id = p_user_id ORDER BY e.created_at DESC LIMIT 10) x)
  );
END;
$$;

-- ─── practice and mastery overview ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_practice_overview(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_since timestamptz := now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 365));
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'daily_created', (SELECT count(*) FROM public.user_daily_mocks d WHERE d.created_at >= v_since),
    'daily_today', (SELECT count(*) FROM public.user_daily_mocks d WHERE d.for_date = (now() AT TIME ZONE 'Asia/Kolkata')::date),
    'custom_created', (SELECT count(*) FROM public.custom_practice_sets c WHERE c.created_at >= v_since),
    'study_plan_done', (SELECT count(*) FROM public.study_plan_completions s WHERE s.created_at >= v_since),
    'by_kind', (SELECT COALESCE(jsonb_agg(x ORDER BY x.started DESC), '[]'::jsonb) FROM (
      SELECT m.kind, count(*) AS started, count(*) FILTER (WHERE a.status = 'SUBMITTED') AS submitted,
             count(DISTINCT a.user_id) AS students
      FROM public.attempts a JOIN public.mock_tests m ON m.id = a.mock_test_id
      WHERE a.started_at >= v_since GROUP BY m.kind) x),
    'belts', (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (
      SELECT ms.belt, count(*) AS count FROM public.mastery_scores ms GROUP BY ms.belt) x),
    'weak_chapters', (SELECT COALESCE(jsonb_agg(x ORDER BY x.avg_score), '[]'::jsonb) FROM (
      SELECT c.name AS chapter, s.name AS subject, round(avg(ms.score), 1) AS avg_score, count(*) AS students
      FROM public.mastery_scores ms JOIN public.chapters c ON c.id = ms.chapter_id JOIN public.subjects s ON s.id = c.subject_id
      WHERE ms.evidence_count > 0 GROUP BY c.id, c.name, s.name ORDER BY avg(ms.score) LIMIT 10) x),
    'focus_topics', (SELECT COALESCE(jsonb_agg(x ORDER BY x.students DESC), '[]'::jsonb) FROM (
      SELECT c.name AS chapter, s.name AS subject, count(*) AS students
      FROM public.student_focus_topics f JOIN public.chapters c ON c.id = f.chapter_id JOIN public.subjects s ON s.id = c.subject_id
      GROUP BY c.id, c.name, s.name ORDER BY count(*) DESC LIMIT 10) x),
    'recent_sets', (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT c.id, c.user_id, p.email, m.title, c.difficulty, c.question_count, c.created_at
      FROM public.custom_practice_sets c LEFT JOIN public.profiles p ON p.id = c.user_id
      JOIN public.mock_tests m ON m.id = c.mock_test_id ORDER BY c.created_at DESC LIMIT 20) x)
  );
END;
$$;

-- ─── referrals ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_referral_overview()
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
    'codes', (SELECT count(*) FROM public.referral_codes),
    'referred_students', (SELECT count(*) FROM public.profiles WHERE referred_by IS NOT NULL),
    'paid_referrals', (SELECT count(*) FROM public.transactions WHERE referral_code IS NOT NULL AND status = 'SUCCESS'),
    'discount_inr', (SELECT COALESCE(sum(referral_discount_inr), 0) FROM public.transactions WHERE status = 'SUCCESS'),
    'revenue_inr', (SELECT COALESCE(sum(amount_inr), 0) FROM public.transactions WHERE referral_code IS NOT NULL AND status = 'SUCCESS'),
    'referrers', (SELECT COALESCE(jsonb_agg(x ORDER BY x.referred DESC, x.times_used DESC), '[]'::jsonb) FROM (
      SELECT r.user_id, r.code, r.times_used, r.created_at, p.email, p.full_name,
             (SELECT count(*) FROM public.profiles s WHERE s.referred_by = r.user_id) AS referred
      FROM public.referral_codes r LEFT JOIN public.profiles p ON p.id = r.user_id
      ORDER BY referred DESC, r.times_used DESC, r.created_at DESC LIMIT 100) x),
    'recent', (SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT s.id, s.email, s.created_at, s.referral_code_used, r.email AS referrer_email, r.id AS referrer_id,
             public.has_active_paid_plan(s.id) AS paid
      FROM public.profiles s JOIN public.profiles r ON r.id = s.referred_by
      ORDER BY s.created_at DESC LIMIT 50) x)
  );
END;
$$;

-- ─── run a background job on demand ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_run_job(p_job text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
  v_user uuid;
  v_count integer := 0;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  CASE p_job
    WHEN 'daily-mock-generation' THEN
      SELECT to_jsonb(r) INTO v_result FROM public.auto_generate_daily_mocks() r;
    WHEN 'mail-event-sweep' THEN
      v_result := public.sweep_mail_events();
    WHEN 'expire-checkouts' THEN
      v_result := jsonb_build_object('expired', public.expire_abandoned_checkouts());
    WHEN 'integrity-event-purge' THEN
      v_result := jsonb_build_object('purged', public.integrity_purge_expired());
    WHEN 'refresh-mastery' THEN
      FOR v_user IN SELECT DISTINCT a.user_id FROM public.attempts a WHERE a.status = 'SUBMITTED' LOOP
        PERFORM public.refresh_mastery(v_user);
        v_count := v_count + 1;
      END LOOP;
      v_result := jsonb_build_object('students', v_count);
    ELSE
      RAISE EXCEPTION 'Unknown job';
  END CASE;
  INSERT INTO public.audit_log (actor_id, action, target, after_value)
  VALUES (auth.uid(), 'JOB_RUN', p_job, v_result);
  RETURN COALESCE(v_result, '{}'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_send_notification(text, text, text, boolean, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_student_overview(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_practice_overview(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_referral_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_run_job(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_send_notification(text, text, text, boolean, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_student_overview(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_practice_overview(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_referral_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_run_job(text) TO authenticated;

-- Enable pg_net when the image ships it, so scheduled mail dispatch can run.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net')
     AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    CREATE EXTENSION pg_net;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_net could not be enabled: %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
