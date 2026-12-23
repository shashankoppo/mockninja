-- Public and student pages need honest catalog counts, payment status, and plan copy
-- without opening the question bank or payment secrets.

CREATE OR REPLACE FUNCTION public.public_platform_stats()
RETURNS TABLE (
  registered_students bigint,
  mock_attempts bigint,
  published_questions bigint,
  available_series bigint,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    (SELECT count(*) FROM public.profiles) AS registered_students,
    (SELECT count(*) FROM public.attempts WHERE status = 'SUBMITTED') AS mock_attempts,
    (SELECT count(*) FROM public.questions WHERE review_status = 'PUBLISHED') AS published_questions,
    (SELECT count(*) FROM public.mock_tests
       WHERE status = 'PUBLISHED' AND visibility = 'PUBLIC') AS available_series,
    now() AS updated_at;
$$;

REVOKE EXECUTE ON FUNCTION public.public_platform_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_platform_stats() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.public_chapter_practice_stats()
RETURNS TABLE (
  chapter_id integer,
  question_count integer,
  easy_count integer,
  medium_count integer,
  hard_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    q.chapter_id,
    count(*)::integer AS question_count,
    count(*) FILTER (WHERE q.difficulty = 'EASY')::integer AS easy_count,
    count(*) FILTER (WHERE q.difficulty = 'MEDIUM')::integer AS medium_count,
    count(*) FILTER (WHERE q.difficulty = 'HARD')::integer AS hard_count
  FROM public.questions q
  WHERE q.review_status = 'PUBLISHED'
  GROUP BY q.chapter_id;
$$;

REVOKE EXECUTE ON FUNCTION public.public_chapter_practice_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_chapter_practice_stats() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.public_mock_question_types(p_mock_id uuid)
RETURNS TABLE (
  mcq integer,
  numerical integer,
  total integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    count(*) FILTER (WHERE q.type = 'MCQ')::integer AS mcq,
    count(*) FILTER (WHERE q.type = 'NUMERICAL')::integer AS numerical,
    count(*)::integer AS total
  FROM public.mock_test_questions mtq
  JOIN public.questions q ON q.id = mtq.question_id
  JOIN public.mock_tests mt ON mt.id = mtq.mock_test_id
  WHERE mtq.mock_test_id = p_mock_id
    AND (
      public.is_staff()
      OR (
        mt.status = 'PUBLISHED'
        AND (
          mt.visibility = 'PUBLIC'
          OR mt.owner_user_id = auth.uid()
        )
      )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.public_mock_question_types(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_mock_question_types(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_settings()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
  v_support text;
BEGIN
  SELECT COALESCE(
    (
      SELECT value
      FROM platform_settings
      WHERE key = 'SITE_GLOBAL_PUBLISHED'
    ),
    '{}'::jsonb
  ) INTO v_result;

  IF coalesce(v_result->>'support_email', '') = '' THEN
    SELECT value->>'value' INTO v_support
    FROM platform_settings
    WHERE key = 'support_email';
    IF v_support IS NOT NULL AND btrim(v_support) <> '' THEN
      v_result := v_result || jsonb_build_object('support_email', v_support);
    END IF;
  END IF;

  RETURN v_result;
END;
$$;

UPDATE public.platform_settings
SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{value}', '"support@mockninja.in"', true)
WHERE key = 'support_email'
  AND coalesce(value->>'value', '') IN ('', 'support@mockninja.com');

UPDATE public.platform_settings
SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{support_email}', '"support@mockninja.in"', true)
WHERE key IN ('SITE_GLOBAL_PUBLISHED', 'SITE_GLOBAL_DRAFT')
  AND coalesce(value->>'support_email', '') IN ('', 'support@mockninja.com');

UPDATE public.subscription_plans
SET features_json = '["Access to free mock tests","Chapter-wise practice","Basic performance tracking","2 AI DPPs each month"]'::jsonb
WHERE slug = 'free';

UPDATE public.subscription_plans
SET features_json = '["All mock tests included","Full performance analytics","Mastery belt tracking","Daily target mock","15 AI DPPs each month"]'::jsonb
WHERE slug = 'pro';

UPDATE public.subscription_plans
SET features_json = '["Everything in Pro","40 AI DPPs each month","Personalised study plan","Priority support","Early access to new features"]'::jsonb
WHERE slug = 'elite';

-- Onboarding writes birth year, entry source, referral code, and guardian email.
GRANT UPDATE (birth_year, entry_source, referral_code_used, guardian_email) ON public.profiles TO authenticated;
