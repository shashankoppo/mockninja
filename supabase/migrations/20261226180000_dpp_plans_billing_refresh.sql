-- Daily DPP always refreshes, paid plans keep privileges until expiry,
-- and billing notifications cover failures. Bank DPP caps are applied later.

ALTER TABLE public.user_subscriptions
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.notification_log'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%type%'
  LOOP
    EXECUTE format('ALTER TABLE public.notification_log DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_type_check
  CHECK (type IN (
    'INACTIVE_2D','INACTIVE_3D','GUARDIAN_CONSENT','UNSUBSCRIBE',
    'SUPPORT_INQUIRY','SUPPORT_REPLY','PAYMENT_SUCCESS','PAYMENT_FAILED',
    'PLAN_RENEWED','PLAN_UPGRADED','PLAN_EXPIRING','PLAN_EXPIRED',
    'REFUND_APPROVED','DAILY_PRACTICE'
  )) NOT VALID;

UPDATE public.subscription_plans
SET features_json = '["Daily practice set","5 question-bank DPPs each month","Chapter practice within the monthly DPP allowance","Free mock tests","2 AI DPPs each month"]'::jsonb,
    description = 'Daily practice, 5 question-bank DPPs each month, and free mocks.'
WHERE slug = 'free' OR price_inr = 0;

UPDATE public.subscription_plans
SET features_json = '["Everything in Free","30 question-bank DPPs each month","Premium mock tests","Full performance analytics","Rank predictor and revision vault","Previous-year paper downloads","15 AI DPPs each month"]'::jsonb
WHERE slug = 'pro';

UPDATE public.subscription_plans
SET features_json = '["Everything in Pro","Unlimited question-bank DPPs","40 AI DPPs each month","Personalised study plan","Priority support","Early access to new features"]'::jsonb
WHERE slug = 'elite';

CREATE OR REPLACE FUNCTION public.build_daily_target_mock(
  p_user uuid,
  p_count integer DEFAULT 15,
  p_hard_ratio numeric DEFAULT 0.7,
  p_for_date date DEFAULT CURRENT_DATE,
  p_difficulty text DEFAULT 'ANY'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mock_id uuid;
  v_existing uuid;
  v_focus_chapters int[];
  v_weak_chapters int[];
  v_focus_count int;
  v_weak_count int;
  v_position int := 0;
  v_inserted int;
  v_needed int;
BEGIN
  IF p_difficulty IS NULL OR p_difficulty NOT IN ('ANY', 'EASY', 'MEDIUM', 'HARD') THEN
    RAISE EXCEPTION 'Invalid difficulty';
  END IF;

  IF p_count IS NULL OR p_count < 1 THEN
    p_count := 15;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_user::text || p_for_date::text));

  SELECT mock_test_id INTO v_existing
  FROM public.user_daily_mocks
  WHERE user_id = p_user AND for_date = p_for_date;

  IF v_existing IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  SELECT array_agg(chapter_id ORDER BY position) INTO v_focus_chapters
  FROM public.student_focus_topics
  WHERE user_id = p_user;

  SELECT array_agg(chapter_id ORDER BY score ASC) INTO v_weak_chapters
  FROM public.mastery_scores
  WHERE user_id = p_user AND evidence_count >= 5;

  INSERT INTO public.mock_tests (title, category, mode, duration_min, total_marks, access, status, kind, owner_user_id, visibility, meta_json)
  VALUES (
    'Daily Target Mock — ' || p_for_date,
    'daily target',
    'EXAM',
    30,
    p_count * 4,
    'FREE',
    'PUBLISHED',
    'DAILY_TARGET',
    p_user,
    'PRIVATE',
    jsonb_build_object('requested', p_count, 'delivered', 0, 'for_date', p_for_date, 'difficulty', p_difficulty)
  )
  RETURNING id INTO v_mock_id;

  IF v_focus_chapters IS NULL THEN
    v_focus_count := 0;
  ELSIF v_weak_chapters IS NULL THEN
    v_focus_count := p_count;
  ELSE
    v_focus_count := CEIL(p_count * 0.7);
  END IF;
  v_weak_count := p_count - v_focus_count;

  IF v_focus_chapters IS NOT NULL AND v_focus_count > 0 THEN
    WITH picked AS (
      SELECT q.id,
             row_number() OVER (ORDER BY array_position(v_focus_chapters, q.chapter_id), random()) AS rn
      FROM public.questions q
      WHERE q.chapter_id = ANY (v_focus_chapters)
        AND q.review_status = 'PUBLISHED'
        AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty)
        AND q.id NOT IN (
          SELECT r.question_id FROM public.responses r
          JOIN public.attempts a ON a.id = r.attempt_id
          WHERE a.user_id = p_user
            AND (r.is_correct = true OR a.started_at > now() - interval '14 days')
        )
    )
    INSERT INTO public.mock_test_questions (mock_test_id, question_id, position, section)
    SELECT v_mock_id, picked.id, picked.rn - 1, 'Daily Target'
    FROM picked
    WHERE picked.rn <= v_focus_count;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    v_position := v_position + v_inserted;
  END IF;

  IF v_weak_chapters IS NOT NULL AND v_weak_count > 0 THEN
    WITH picked AS (
      SELECT q.id,
             row_number() OVER (ORDER BY array_position(v_weak_chapters, q.chapter_id), random()) AS rn
      FROM public.questions q
      WHERE q.chapter_id = ANY (v_weak_chapters)
        AND q.review_status = 'PUBLISHED'
        AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty)
        AND q.id NOT IN (
          SELECT r.question_id FROM public.responses r
          JOIN public.attempts a ON a.id = r.attempt_id
          WHERE a.user_id = p_user
            AND (r.is_correct = true OR a.started_at > now() - interval '14 days')
        )
        AND q.id NOT IN (SELECT mtq.question_id FROM public.mock_test_questions mtq WHERE mtq.mock_test_id = v_mock_id)
    )
    INSERT INTO public.mock_test_questions (mock_test_id, question_id, position, section)
    SELECT v_mock_id, picked.id, v_position + picked.rn - 1, 'Daily Target'
    FROM picked
    WHERE picked.rn <= v_weak_count;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    v_position := v_position + v_inserted;
  END IF;

  v_needed := p_count - v_position;
  IF v_needed > 0 THEN
    WITH picked AS (
      SELECT q.id,
             row_number() OVER (ORDER BY random()) AS rn
      FROM public.questions q
      WHERE q.review_status = 'PUBLISHED'
        AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty)
        AND q.id NOT IN (SELECT mtq.question_id FROM public.mock_test_questions mtq WHERE mtq.mock_test_id = v_mock_id)
        AND q.id NOT IN (
          SELECT r.question_id FROM public.responses r
          JOIN public.attempts a ON a.id = r.attempt_id
          WHERE a.user_id = p_user
            AND a.started_at > now() - interval '7 days'
        )
    )
    INSERT INTO public.mock_test_questions (mock_test_id, question_id, position, section)
    SELECT v_mock_id, picked.id, v_position + picked.rn - 1, 'Daily Target'
    FROM picked
    WHERE picked.rn <= v_needed;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    v_position := v_position + v_inserted;
  END IF;

  v_needed := p_count - v_position;
  IF v_needed > 0 THEN
    WITH picked AS (
      SELECT q.id,
             row_number() OVER (ORDER BY random()) AS rn
      FROM public.questions q
      WHERE q.review_status = 'PUBLISHED'
        AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty)
        AND q.id NOT IN (SELECT mtq.question_id FROM public.mock_test_questions mtq WHERE mtq.mock_test_id = v_mock_id)
    )
    INSERT INTO public.mock_test_questions (mock_test_id, question_id, position, section)
    SELECT v_mock_id, picked.id, v_position + picked.rn - 1, 'Daily Target'
    FROM picked
    WHERE picked.rn <= v_needed;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    v_position := v_position + v_inserted;
  END IF;

  IF v_position = 0 THEN
    DELETE FROM public.mock_tests WHERE id = v_mock_id;
    RETURN NULL;
  END IF;

  UPDATE public.mock_tests
  SET meta_json = jsonb_build_object('requested', p_count, 'delivered', v_position, 'for_date', p_for_date, 'difficulty', p_difficulty),
      total_marks = v_position * 4,
      duration_min = GREATEST(v_position * 2, 1)
  WHERE id = v_mock_id;

  INSERT INTO public.user_daily_mocks (user_id, mock_test_id, for_date)
  VALUES (p_user, v_mock_id, p_for_date);

  RETURN v_mock_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.build_daily_target_mock(uuid, integer, numeric, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.build_daily_target_mock(uuid, integer, numeric, date, text) TO service_role;

CREATE OR REPLACE FUNCTION public.auto_generate_daily_mocks()
RETURNS TABLE(created int, skipped int, failed int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student RECORD;
  v_for_date date;
  v_mock_id uuid;
  v_created int := 0;
  v_skipped int := 0;
  v_failed int := 0;
BEGIN
  v_for_date := (now() AT TIME ZONE 'Asia/Kolkata')::date;

  FOR v_student IN
    SELECT id, daily_mock_size
    FROM profiles
    WHERE role = 'STUDENT'
  LOOP
    BEGIN
      PERFORM 1
      FROM user_daily_mocks
      WHERE user_id = v_student.id
        AND for_date = v_for_date;

      IF FOUND THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;

      v_mock_id := build_daily_target_mock(
        p_user := v_student.id,
        p_count := coalesce(v_student.daily_mock_size, 15),
        p_hard_ratio := 0.25,
        p_for_date := v_for_date
      );

      IF v_mock_id IS NULL THEN
        v_failed := v_failed + 1;
      ELSE
        v_created := v_created + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      RAISE NOTICE 'Failed to generate daily mock for student %: %', v_student.id, SQLERRM;
    END;
  END LOOP;

  RETURN QUERY SELECT v_created, v_skipped, v_failed;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.auto_generate_daily_mocks() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.switch_to_free_plan(p_plan_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_price integer;
  v_existing uuid;
  v_paid uuid;
  v_paid_expiry timestamptz;
  v_new_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT price_inr INTO v_price
  FROM subscription_plans
  WHERE id = p_plan_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan is not available' USING ERRCODE = 'P0002';
  END IF;

  IF v_price <> 0 THEN
    RAISE EXCEPTION 'Only free plans can be activated directly' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_existing
  FROM user_subscriptions
  WHERE user_id = v_user AND status = 'ACTIVE' AND plan_id = p_plan_id
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  SELECT us.id, us.expires_at INTO v_paid, v_paid_expiry
  FROM user_subscriptions us
  JOIN subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_user
    AND us.status = 'ACTIVE'
    AND sp.price_inr > 0
    AND (us.expires_at IS NULL OR us.expires_at > now())
  ORDER BY us.created_at DESC
  LIMIT 1;

  IF v_paid IS NOT NULL AND v_paid_expiry IS NOT NULL THEN
    UPDATE user_subscriptions
    SET cancel_at_period_end = true
    WHERE id = v_paid;
    RETURN v_paid;
  END IF;

  UPDATE user_subscriptions
  SET status = 'CANCELLED'
  WHERE user_id = v_user AND status = 'ACTIVE';

  INSERT INTO user_subscriptions (user_id, plan_id, status, started_at)
  VALUES (v_user, p_plan_id, 'ACTIVE', now())
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.switch_to_free_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.switch_to_free_plan(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.student_refresh_plan()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_sub record;
  v_free uuid;
  v_days integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT id INTO v_free FROM subscription_plans WHERE slug = 'free' LIMIT 1;

  FOR v_sub IN
    SELECT us.id, us.expires_at, us.plan_id, sp.price_inr, sp.name
    FROM user_subscriptions us
    JOIN subscription_plans sp ON sp.id = us.plan_id
    WHERE us.user_id = v_user
      AND us.status = 'ACTIVE'
      AND us.expires_at IS NOT NULL
      AND us.expires_at <= now()
  LOOP
    UPDATE user_subscriptions SET status = 'EXPIRED' WHERE id = v_sub.id;
    IF v_sub.price_inr > 0 THEN
      INSERT INTO notification_log (user_id, type, title, body)
      VALUES (
        v_user,
        'PLAN_EXPIRED',
        'Paid plan ended',
        v_sub.name || ' has ended. Free features stay available. Renew to restore paid privileges.'
      );
    END IF;
  END LOOP;

  IF v_free IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM user_subscriptions WHERE user_id = v_user AND status = 'ACTIVE'
  ) THEN
    INSERT INTO user_subscriptions (user_id, plan_id, status, started_at)
    VALUES (v_user, v_free, 'ACTIVE', now());
  END IF;

  SELECT us.id, us.expires_at, us.cancel_at_period_end, sp.name, sp.slug, sp.price_inr
    INTO v_sub
  FROM user_subscriptions us
  JOIN subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_user AND us.status = 'ACTIVE'
  ORDER BY us.created_at DESC
  LIMIT 1;

  IF v_sub.expires_at IS NOT NULL AND v_sub.price_inr > 0 THEN
    v_days := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_sub.expires_at - now())) / 86400.0)::int);
    IF v_days <= 7 AND NOT EXISTS (
      SELECT 1 FROM notification_log
      WHERE user_id = v_user
        AND type = 'PLAN_EXPIRING'
        AND sent_at > now() - interval '3 days'
    ) THEN
      INSERT INTO notification_log (user_id, type, title, body)
      VALUES (
        v_user,
        'PLAN_EXPIRING',
        'Paid plan ending soon',
        v_sub.name || ' ends in ' || v_days || ' day(s). Renew to keep paid privileges. Charges are not automatic.'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'plan_name', coalesce(v_sub.name, 'Free'),
    'slug', coalesce(v_sub.slug, 'free'),
    'price_inr', coalesce(v_sub.price_inr, 0),
    'expires_at', v_sub.expires_at,
    'cancel_at_period_end', coalesce(v_sub.cancel_at_period_end, false)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_refresh_plan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_refresh_plan() TO authenticated;
