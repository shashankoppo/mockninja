-- Close remaining security, mail-sync, and catalog leaks. Idempotent.

-- ─── first admin is owner-only ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assigned_role text := 'STUDENT';
  v_code text;
  v_referrer uuid;
  v_free uuid;
  v_handle text;
BEGIN
  PERFORM pg_advisory_xact_lock(814201);
  IF lower(COALESCE(NEW.email, '')) IN (SELECT lower(email) FROM public.platform_owners) THEN
    assigned_role := 'ADMIN';
  END IF;

  v_code := upper(NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'referral_code', '')), ''));
  IF v_code IS NOT NULL THEN
    SELECT user_id INTO v_referrer FROM public.referral_codes WHERE code = v_code LIMIT 1;
    IF v_referrer = NEW.id THEN
      v_referrer := NULL;
    END IF;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, referred_by, referral_code_used)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    assigned_role,
    v_referrer,
    v_code
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      role = CASE
        WHEN public.profiles.role = 'ADMIN' THEN 'ADMIN'
        WHEN lower(COALESCE(EXCLUDED.email, '')) IN (SELECT lower(email) FROM public.platform_owners) THEN 'ADMIN'
        ELSE public.profiles.role
      END,
      referred_by = COALESCE(public.profiles.referred_by, EXCLUDED.referred_by),
      referral_code_used = COALESCE(public.profiles.referral_code_used, EXCLUDED.referral_code_used);

  SELECT id INTO v_free FROM public.subscription_plans WHERE slug = 'free' LIMIT 1;
  IF v_free IS NOT NULL AND assigned_role <> 'ADMIN' AND NOT EXISTS (
    SELECT 1 FROM public.user_subscriptions WHERE user_id = NEW.id AND status = 'ACTIVE'
  ) THEN
    INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at)
    VALUES (NEW.id, v_free, 'ACTIVE', now());
  END IF;

  v_handle := 'ninja_' || substr(replace(NEW.id::text, '-', ''), 1, 12);
  INSERT INTO public.public_profiles (user_id, handle, opt_in_leaderboard, opt_in_share)
  VALUES (NEW.id, v_handle, false, false)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

INSERT INTO public.public_profiles (user_id, handle, opt_in_leaderboard, opt_in_share)
SELECT p.id, 'ninja_' || substr(replace(p.id::text, '-', ''), 1, 12), false, false
FROM public.profiles p
WHERE NOT EXISTS (SELECT 1 FROM public.public_profiles pp WHERE pp.user_id = p.id)
ON CONFLICT DO NOTHING;

-- ─── promo codes are RPC-only for students ─────────────────────────────
REVOKE ALL ON public.promo_codes FROM anon;
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.promo_codes FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.promo_codes TO authenticated;

DROP POLICY IF EXISTS "student_select_active_promo_codes" ON public.promo_codes;
DROP POLICY IF EXISTS "anon_select_active_promo_codes" ON public.promo_codes;

-- ─── referral codes stay owner/staff scoped ────────────────────────────
DROP POLICY IF EXISTS "select_own_referral_code" ON public.referral_codes;
CREATE POLICY "select_own_referral_code"
  ON public.referral_codes FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_staff());

-- ─── public profiles: own row, staff, or opted-in handles ──────────────
GRANT SELECT, INSERT, UPDATE ON public.public_profiles TO authenticated;
DROP POLICY IF EXISTS "select_public_profiles" ON public.public_profiles;
CREATE POLICY "select_public_profiles" ON public.public_profiles
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR public.is_staff()
    OR (opt_in_leaderboard = true AND COALESCE(hidden_by_admin, false) = false)
  );

-- ─── guardian email is written only by the consent function ────────────
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (
  full_name, avatar_url, phone, daily_mock_size, email_nudges,
  exam_timer_mode, exam_timer_minutes,
  notif_mock_reminders, notif_streak_alerts, notif_weekly_report,
  notif_leaderboard_updates, notif_new_tests,
  birth_year, entry_source, referral_code_used, weekly_goal
) ON public.profiles TO authenticated;

-- ─── students cannot insert payment ledger rows ────────────────────────
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.transactions FROM anon, authenticated;
GRANT SELECT ON public.transactions TO authenticated;

REVOKE EXECUTE ON FUNCTION public.generate_invoice_number() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_invoice_number() TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.transactions
    WHERE razorpay_order_id IS NOT NULL
    GROUP BY razorpay_order_id
    HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_razorpay_order_id_unique
      ON public.transactions (razorpay_order_id)
      WHERE razorpay_order_id IS NOT NULL;
  END IF;
END $$;

-- ─── question ids stay catalog-visible; question bodies stay staff-only ─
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
        AND mt.access = 'FREE'
    )
  );

-- ─── bookmarks only after the student has submitted that question ──────
DROP POLICY IF EXISTS "insert_own_bookmarks" ON public.question_bookmarks;
CREATE POLICY "insert_own_bookmarks"
  ON public.question_bookmarks FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.responses r
      JOIN public.attempts a ON a.id = r.attempt_id
      WHERE r.question_id = question_bookmarks.question_id
        AND a.user_id = auth.uid()
        AND a.status = 'SUBMITTED'
    )
  );

CREATE OR REPLACE FUNCTION public.get_student_review_questions(p_question_ids uuid[])
RETURNS TABLE (
  id uuid,
  type text,
  difficulty text,
  statement_tex text,
  options_json jsonb,
  answer_json jsonb,
  solution_tex text,
  chapter_id integer,
  chapter_name text,
  subject_name text,
  reveal_answers boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_question_ids IS NULL OR coalesce(array_length(p_question_ids, 1), 0) = 0 THEN
    RETURN;
  END IF;

  IF array_length(p_question_ids, 1) > 200 THEN
    RAISE EXCEPTION 'Too many questions requested';
  END IF;

  RETURN QUERY
  SELECT
    q.id,
    q.type::text,
    q.difficulty::text,
    q.statement_tex,
    q.options_json,
    CASE WHEN submitted.found THEN q.answer_json ELSE NULL END,
    CASE WHEN submitted.found THEN q.solution_tex ELSE NULL END,
    q.chapter_id,
    c.name,
    s.name,
    submitted.found
  FROM public.questions q
  LEFT JOIN public.chapters c ON c.id = q.chapter_id
  LEFT JOIN public.subjects s ON s.id = c.subject_id
  LEFT JOIN LATERAL (
    SELECT true AS found
    FROM public.responses r
    JOIN public.attempts a ON a.id = r.attempt_id
    WHERE r.question_id = q.id
      AND a.user_id = v_uid
      AND a.status = 'SUBMITTED'
    LIMIT 1
  ) submitted ON true
  WHERE q.id = ANY (p_question_ids)
    AND q.review_status = 'PUBLISHED'
    AND (
      public.is_staff()
      OR submitted.found
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_student_review_questions(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_review_questions(uuid[]) TO authenticated;

-- ─── notification prefs gate in-app mail for matching types ────────────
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
BEGIN
  SELECT email, email_nudges, role,
         CASE
           WHEN NEW.type IN ('DAILY_PRACTICE') THEN COALESCE(notif_mock_reminders, true)
           WHEN NEW.type IN ('INACTIVE_2D', 'INACTIVE_3D') THEN COALESCE(notif_streak_alerts, true)
           WHEN NEW.type IN ('PLAN_EXPIRING', 'PLAN_EXPIRED', 'PLAN_RENEWED', 'PLAN_UPGRADED') THEN COALESCE(notif_weekly_report, true)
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

-- ─── leaderboard / handle checks keep operator precedence ──────────────
CREATE OR REPLACE FUNCTION public.can_go_public(p_user uuid)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user
      AND (
        (birth_year IS NOT NULL AND birth_year <= EXTRACT(year FROM now())::int - 18)
        OR guardian_consent_at IS NOT NULL
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.can_go_public(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_go_public(uuid) TO authenticated;

ALTER FUNCTION public.generate_referral_code() SET search_path = public;

CREATE OR REPLACE FUNCTION public.published_mocks_for_chapter(p_chapter_id integer)
RETURNS TABLE (mock_test_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT mt.id
  FROM public.mock_tests mt
  JOIN public.mock_test_questions mtq ON mtq.mock_test_id = mt.id
  JOIN public.questions q ON q.id = mtq.question_id
  WHERE q.chapter_id = p_chapter_id
    AND mt.status = 'PUBLISHED'
    AND mt.visibility = 'PUBLIC'
    AND mt.owner_user_id IS NULL
    AND mt.kind = 'STANDARD';
$$;

REVOKE EXECUTE ON FUNCTION public.published_mocks_for_chapter(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.published_mocks_for_chapter(integer) TO anon, authenticated;
