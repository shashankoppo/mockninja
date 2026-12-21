-- Catalog mocks: published rows are public or owned by the viewer.
-- Publish gate: public mocks need published, licensed questions.

DROP POLICY IF EXISTS "select_published_mocks" ON public.mock_tests;
CREATE POLICY "select_published_mocks" ON public.mock_tests
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR (
      status = 'PUBLISHED'
      AND (
        visibility = 'PUBLIC'
        OR owner_user_id = auth.uid()
      )
    )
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
          OR (
            mt.status = 'PUBLISHED'
            AND (
              mt.visibility = 'PUBLIC'
              OR mt.owner_user_id = auth.uid()
            )
          )
        )
    )
  );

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

  IF coalesce(v_mock.visibility, 'PUBLIC') = 'PUBLIC' THEN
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
