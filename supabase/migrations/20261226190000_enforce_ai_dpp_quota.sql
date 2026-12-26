-- Count student AI DPPs from created sets as well as the usage ledger,
-- and cap question-bank DPP creation by plan. Daily DPP stays available
-- on every plan. A blank bank quota means unlimited (Elite).

ALTER TABLE public.ai_usage_ledger DROP CONSTRAINT IF EXISTS ai_usage_ledger_purpose_check;
ALTER TABLE public.ai_usage_ledger
  ADD CONSTRAINT ai_usage_ledger_purpose_check
  CHECK (purpose IN ('STUDIO', 'DAILY_TOPUP', 'STUDENT_DPP'));

DO $$
DECLARE
  v_added boolean := false;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'subscription_plans'
      AND column_name = 'bank_dpp_monthly_quota'
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD COLUMN bank_dpp_monthly_quota integer
        CHECK (bank_dpp_monthly_quota IS NULL OR bank_dpp_monthly_quota >= 0);
    v_added := true;
  END IF;

  UPDATE public.subscription_plans
  SET bank_dpp_monthly_quota = CASE
      WHEN price_inr = 0 OR slug = 'free' THEN 5
      WHEN slug = 'pro' THEN 30
      ELSE 20
    END
  WHERE bank_dpp_monthly_quota IS NULL
    AND slug IS DISTINCT FROM 'elite';

  IF v_added THEN
    UPDATE public.subscription_plans
    SET bank_dpp_monthly_quota = NULL
    WHERE slug = 'elite';
  END IF;
END $$;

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

CREATE OR REPLACE FUNCTION public.student_plan_dpp_limits(p_user uuid)
RETURNS TABLE (
  plan_name text,
  ai_quota integer,
  bank_quota integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_name text;
  v_ai integer;
  v_bank integer;
  v_expires timestamptz;
BEGIN
  SELECT sp.name, sp.ai_dpp_monthly_quota, sp.bank_dpp_monthly_quota, us.expires_at
    INTO v_name, v_ai, v_bank, v_expires
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = p_user
    AND us.status = 'ACTIVE'
  ORDER BY us.created_at DESC
  LIMIT 1;

  IF v_name IS NULL OR (v_expires IS NOT NULL AND v_expires <= now()) THEN
    SELECT sp.name, sp.ai_dpp_monthly_quota, sp.bank_dpp_monthly_quota
      INTO v_name, v_ai, v_bank
    FROM public.subscription_plans sp
    WHERE sp.slug = 'free'
    LIMIT 1;
  END IF;

  plan_name := coalesce(v_name, 'Free');
  ai_quota := coalesce(v_ai, 2);
  bank_quota := v_bank;
  IF plan_name = 'Free' AND bank_quota IS NULL THEN
    bank_quota := 5;
  END IF;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.student_plan_dpp_limits(uuid) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.student_plan_dpp_limits(uuid) TO service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.student_ai_dpp_quota()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_quota integer := 0;
  v_used integer := 0;
  v_ledger integer := 0;
  v_sets integer := 0;
  v_name text := 'Free';
  v_month timestamptz := date_trunc('month', timezone('UTC', now()));
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT limits.plan_name, limits.ai_quota
    INTO v_name, v_quota
  FROM public.student_plan_dpp_limits(v_user) AS limits;

  SELECT count(*)::integer INTO v_ledger
  FROM public.ai_usage_ledger
  WHERE created_by = v_user
    AND purpose = 'STUDENT_DPP'
    AND created_at >= v_month;

  SELECT count(*)::integer INTO v_sets
  FROM public.mock_tests
  WHERE owner_user_id = v_user
    AND kind = 'AI_STUDIO'
    AND created_at >= v_month;

  v_used := GREATEST(coalesce(v_ledger, 0), coalesce(v_sets, 0));

  RETURN jsonb_build_object(
    'quota', coalesce(v_quota, 0),
    'used', coalesce(v_used, 0),
    'remaining', greatest(0, coalesce(v_quota, 0) - coalesce(v_used, 0)),
    'plan_name', coalesce(v_name, 'Free')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_ai_dpp_quota() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_ai_dpp_quota() TO authenticated;

CREATE OR REPLACE FUNCTION public.student_bank_dpp_quota()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_quota integer;
  v_used integer := 0;
  v_name text := 'Free';
  v_month timestamptz := date_trunc('month', timezone('UTC', now()));
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT limits.plan_name, limits.bank_quota
    INTO v_name, v_quota
  FROM public.student_plan_dpp_limits(v_user) AS limits;

  SELECT count(*)::integer INTO v_used
  FROM public.custom_practice_sets cps
  JOIN public.mock_tests mt ON mt.id = cps.mock_test_id
  WHERE cps.user_id = v_user
    AND cps.created_at >= v_month
    AND mt.kind = 'CUSTOM_TOPICS';

  RETURN jsonb_build_object(
    'quota', v_quota,
    'used', coalesce(v_used, 0),
    'remaining', CASE WHEN v_quota IS NULL THEN NULL ELSE greatest(0, v_quota - coalesce(v_used, 0)) END,
    'unlimited', v_quota IS NULL,
    'plan_name', coalesce(v_name, 'Free')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_bank_dpp_quota() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_bank_dpp_quota() TO authenticated;

CREATE OR REPLACE FUNCTION public.reserve_student_ai_dpp(p_user uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_quota integer := 0;
  v_used integer := 0;
  v_ledger integer := 0;
  v_sets integer := 0;
  v_id uuid;
  v_month timestamptz := date_trunc('month', timezone('UTC', now()));
BEGIN
  IF p_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('student-ai-dpp-' || p_user::text));

  SELECT limits.ai_quota INTO v_quota
  FROM public.student_plan_dpp_limits(p_user) AS limits;

  SELECT count(*)::integer INTO v_ledger
  FROM public.ai_usage_ledger
  WHERE created_by = p_user
    AND purpose = 'STUDENT_DPP'
    AND created_at >= v_month;

  SELECT count(*)::integer INTO v_sets
  FROM public.mock_tests
  WHERE owner_user_id = p_user
    AND kind = 'AI_STUDIO'
    AND created_at >= v_month;

  v_used := GREATEST(coalesce(v_ledger, 0), coalesce(v_sets, 0));
  IF coalesce(v_quota, 0) <= 0 OR v_used >= v_quota THEN
    RAISE EXCEPTION 'You have used % of % AI DPPs this month.', v_used, coalesce(v_quota, 0)
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.ai_usage_ledger (purpose, created_by)
  VALUES ('STUDENT_DPP', p_user)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_student_ai_dpp(uuid) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.reserve_student_ai_dpp(uuid) TO service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.build_custom_practice_test(
  p_chapter_ids integer[],
  p_difficulty text,
  p_count integer,
  p_title text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_mock_id uuid;
  v_question record;
  v_position integer := 1;
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_quota integer;
  v_used integer := 0;
  v_month timestamptz := date_trunc('month', timezone('UTC', now()));
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('student-bank-dpp-' || v_user::text));

  SELECT limits.bank_quota INTO v_quota
  FROM public.student_plan_dpp_limits(v_user) AS limits;

  IF v_quota IS NOT NULL THEN
    SELECT count(*)::integer INTO v_used
    FROM public.custom_practice_sets cps
    JOIN public.mock_tests mt ON mt.id = cps.mock_test_id
    WHERE cps.user_id = v_user
      AND cps.created_at >= v_month
      AND mt.kind = 'CUSTOM_TOPICS';

    IF coalesce(v_used, 0) >= v_quota THEN
      RAISE EXCEPTION 'Your plan allows % question-bank DPPs this month. Upgrade for a higher allowance.', v_quota
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_chapter_ids IS NULL OR cardinality(p_chapter_ids) < 1 OR cardinality(p_chapter_ids) > 30 THEN
    RAISE EXCEPTION 'Select between 1 and 30 chapters';
  END IF;

  IF p_difficulty IS NULL OR p_difficulty NOT IN ('ANY', 'EASY', 'MEDIUM', 'HARD') THEN
    RAISE EXCEPTION 'Invalid difficulty';
  END IF;

  IF p_count IS NULL OR p_count < 5 OR p_count > 50 THEN
    RAISE EXCEPTION 'Question count must be between 5 and 50';
  END IF;

  IF v_title IS NULL THEN
    v_title := 'DPP — ' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'DD Mon');
  END IF;
  IF char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'Title is too long';
  END IF;

  INSERT INTO public.mock_tests (
    title, category, mode, duration_min, total_marks, access, status, kind,
    owner_user_id, visibility, meta_json
  )
  VALUES (
    v_title,
    'DPP',
    'EXAM',
    p_count * 2,
    p_count * 4,
    'FREE',
    'PUBLISHED',
    'CUSTOM_TOPICS',
    v_user,
    'PRIVATE',
    jsonb_build_object('chapter_ids', to_jsonb(p_chapter_ids), 'difficulty', p_difficulty, 'requested', p_count)
  )
  RETURNING id INTO v_mock_id;

  FOR v_question IN
    SELECT q.id
    FROM public.questions q
    WHERE q.chapter_id = ANY (p_chapter_ids)
      AND q.review_status = 'PUBLISHED'
      AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty)
    ORDER BY
      EXISTS (
        SELECT 1 FROM public.responses r
        JOIN public.attempts a ON a.id = r.attempt_id
        WHERE a.user_id = v_user AND r.question_id = q.id
      ),
      random()
    LIMIT p_count
  LOOP
    INSERT INTO public.mock_test_questions (mock_test_id, question_id, position, section)
    VALUES (v_mock_id, v_question.id, v_position, 'Practice');
    v_position := v_position + 1;
  END LOOP;

  IF v_position = 1 THEN
    DELETE FROM public.mock_tests WHERE id = v_mock_id;
    RAISE EXCEPTION 'No published questions match these chapters';
  END IF;

  UPDATE public.mock_tests
  SET total_marks = (v_position - 1) * 4,
      duration_min = greatest(10, (v_position - 1) * 2),
      meta_json = jsonb_build_object(
        'chapter_ids', to_jsonb(p_chapter_ids),
        'difficulty', p_difficulty,
        'requested', p_count,
        'delivered', v_position - 1
      )
  WHERE id = v_mock_id;

  INSERT INTO public.custom_practice_sets (user_id, mock_test_id, chapter_ids, difficulty, question_count)
  VALUES (v_user, v_mock_id, p_chapter_ids, p_difficulty, v_position - 1);

  RETURN v_mock_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.build_custom_practice_test(integer[], text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.build_custom_practice_test(integer[], text, integer, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
