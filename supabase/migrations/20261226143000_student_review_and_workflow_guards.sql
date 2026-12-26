-- Students cannot SELECT the question bank, so bookmarks, the mistake
-- notebook, and analytics could not load question text. This RPC returns
-- only questions the signed-in student has bookmarked or already submitted.
-- Answers and solutions stay hidden until a submitted attempt exists.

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
    AND (
      public.is_staff()
      OR submitted.found
      OR EXISTS (
        SELECT 1
        FROM public.question_bookmarks b
        WHERE b.question_id = q.id
          AND b.user_id = v_uid
      )
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_student_review_questions(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_review_questions(uuid[]) TO authenticated;

-- Checkout preview must not consume a referral use. Order creation still
-- calls apply_referral_discount, which increments times_used once.
CREATE OR REPLACE FUNCTION public.preview_referral_discount(p_code text, p_amount int)
RETURNS TABLE(valid boolean, discount_inr int, referrer_user_id uuid)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_referral record;
  v_discount int;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;

  SELECT * INTO v_referral FROM referral_codes WHERE code = upper(p_code);
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;

  IF v_referral.user_id = auth.uid() THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;

  v_discount := LEAST(p_amount, ROUND(p_amount * 0.20));
  RETURN QUERY SELECT true, v_discount, v_referral.user_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.preview_referral_discount(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_referral_discount(text, int) TO authenticated;

-- Account deletion is service-role only. A previous restore granted
-- EXECUTE to every signed-in user.
REVOKE EXECUTE ON FUNCTION public.delete_user_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_data(uuid) TO service_role;

-- Every published mock, including unlisted and private papers, must use
-- published questions with a known licence.
CREATE OR REPLACE FUNCTION public.admin_publish_mock_test(p_mock_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_mock public.mock_tests%ROWTYPE;
  v_total integer := 0;
  v_ready integer := 0;
  v_blocked integer := 0;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_mock FROM public.mock_tests WHERE id = p_mock_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mock test not found';
  END IF;

  SELECT count(*)::integer INTO v_total
  FROM public.mock_test_questions
  WHERE mock_test_id = p_mock_id;

  IF v_total < 1 THEN
    RAISE EXCEPTION 'Add at least one question before publishing';
  END IF;

  SELECT count(*)::integer INTO v_ready
  FROM public.mock_test_questions mtq
  JOIN public.questions q ON q.id = mtq.question_id
  WHERE mtq.mock_test_id = p_mock_id
    AND q.review_status = 'PUBLISHED'
    AND coalesce(q.licence, 'UNKNOWN') <> 'UNKNOWN';

  SELECT count(*)::integer INTO v_blocked
  FROM public.mock_test_questions mtq
  JOIN public.questions q ON q.id = mtq.question_id
  WHERE mtq.mock_test_id = p_mock_id
    AND (
      q.review_status IS DISTINCT FROM 'PUBLISHED'
      OR coalesce(q.licence, 'UNKNOWN') = 'UNKNOWN'
    );

  IF v_blocked > 0 THEN
    RAISE EXCEPTION 'Publish the % linked question(s) still in review or without a clear licence first', v_blocked;
  END IF;
  IF v_ready < 1 THEN
    RAISE EXCEPTION 'No publishable questions are linked to this test';
  END IF;

  UPDATE public.mock_tests
  SET status = 'PUBLISHED'
  WHERE id = p_mock_id;

  INSERT INTO public.audit_log (actor_id, action, target, before_value, after_value)
  VALUES (
    auth.uid(),
    'MOCK_PUBLISHED',
    p_mock_id::text,
    jsonb_build_object('status', v_mock.status),
    jsonb_build_object('status', 'PUBLISHED', 'question_count', v_total)
  );

  RETURN jsonb_build_object(
    'id', p_mock_id,
    'status', 'PUBLISHED',
    'question_count', v_total
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_publish_mock_test(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_publish_mock_test(uuid) TO authenticated;
