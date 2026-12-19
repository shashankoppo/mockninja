-- Admin-owned rules for AI mock generation and student AI DPPs.
-- The generator reads this row. Saving goes through a checked function and is audited.

INSERT INTO public.platform_settings (key, value)
SELECT 'AI_GENERATION_POLICY', jsonb_build_object(
  'admin_studio_enabled', true,
  'student_ai_dpp_enabled', true,
  'student_max_questions', 10,
  'student_min_questions', 5,
  'student_max_chapters', 3,
  'student_minutes_per_question', 2,
  'student_min_duration_min', 15,
  'admin_max_questions', 15,
  'admin_questions_only_max', 10,
  'admin_max_chapters', 4,
  'admin_max_duration_min', 300,
  'enabled_kinds', jsonb_build_array('DPP', 'Chapter Test', 'Subject Test', 'Full Syllabus', 'PYQ'),
  'enabled_types', jsonb_build_array('MCQ', 'NUMERICAL', 'MIXED'),
  'enabled_difficulties', jsonb_build_array('EASY', 'MEDIUM', 'HARD')
)
WHERE NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'AI_GENERATION_POLICY');

ALTER TABLE public.ai_generation_jobs DROP CONSTRAINT IF EXISTS ai_generation_jobs_requested_count_check;
ALTER TABLE public.ai_generation_jobs
  ADD CONSTRAINT ai_generation_jobs_requested_count_check
  CHECK (requested_count BETWEEN 1 AND 30);

CREATE OR REPLACE FUNCTION public.admin_save_ai_generation_policy(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_before jsonb;
  v_after jsonb;
  v_kinds jsonb := COALESCE(p_settings->'enabled_kinds', '[]'::jsonb);
  v_types jsonb := COALESCE(p_settings->'enabled_types', '[]'::jsonb);
  v_difficulties jsonb := COALESCE(p_settings->'enabled_difficulties', '[]'::jsonb);
  v_student_max int := (p_settings->>'student_max_questions')::int;
  v_student_min int := (p_settings->>'student_min_questions')::int;
  v_admin_max int := (p_settings->>'admin_max_questions')::int;
  v_admin_questions int := (p_settings->>'admin_questions_only_max')::int;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_settings->'admin_studio_enabled') <> 'boolean'
     OR jsonb_typeof(p_settings->'student_ai_dpp_enabled') <> 'boolean' THEN
    RAISE EXCEPTION 'Studio and student AI switches must be true or false';
  END IF;
  IF v_student_max IS NULL OR v_student_max NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Student question limit must be between 1 and 20';
  END IF;
  IF v_student_min IS NULL OR v_student_min NOT BETWEEN 1 AND v_student_max THEN
    RAISE EXCEPTION 'Student minimum must be between 1 and the student maximum';
  END IF;
  IF (p_settings->>'student_max_chapters')::int IS NULL
     OR (p_settings->>'student_max_chapters')::int NOT BETWEEN 1 AND 8 THEN
    RAISE EXCEPTION 'Student chapter limit must be between 1 and 8';
  END IF;
  IF (p_settings->>'student_minutes_per_question')::int IS NULL
     OR (p_settings->>'student_minutes_per_question')::int NOT BETWEEN 1 AND 15 THEN
    RAISE EXCEPTION 'Minutes per question must be between 1 and 15';
  END IF;
  IF (p_settings->>'student_min_duration_min')::int IS NULL
     OR (p_settings->>'student_min_duration_min')::int NOT BETWEEN 5 AND 180 THEN
    RAISE EXCEPTION 'Minimum duration must be between 5 and 180 minutes';
  END IF;
  IF v_admin_max IS NULL OR v_admin_max NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Admin question limit must be between 1 and 30';
  END IF;
  IF v_admin_questions IS NULL OR v_admin_questions NOT BETWEEN 1 AND v_admin_max THEN
    RAISE EXCEPTION 'Questions-only limit must be between 1 and the admin maximum';
  END IF;
  IF (p_settings->>'admin_max_chapters')::int IS NULL
     OR (p_settings->>'admin_max_chapters')::int NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'Admin chapter limit must be between 1 and 12';
  END IF;
  IF (p_settings->>'admin_max_duration_min')::int IS NULL
     OR (p_settings->>'admin_max_duration_min')::int NOT BETWEEN 15 AND 360 THEN
    RAISE EXCEPTION 'Maximum duration must be between 15 and 360 minutes';
  END IF;
  IF jsonb_typeof(v_kinds) <> 'array'
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(v_kinds) item
       WHERE item NOT IN ('DPP', 'Chapter Test', 'Subject Test', 'Full Syllabus', 'PYQ')
     )
     OR jsonb_array_length(v_kinds) < 1 THEN
    RAISE EXCEPTION 'Choose at least one test kind';
  END IF;
  IF jsonb_typeof(v_types) <> 'array'
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(v_types) item
       WHERE item NOT IN ('MCQ', 'NUMERICAL', 'MIXED')
     )
     OR jsonb_array_length(v_types) < 1 THEN
    RAISE EXCEPTION 'Choose at least one question type';
  END IF;
  IF jsonb_typeof(v_difficulties) <> 'array'
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(v_difficulties) item
       WHERE item NOT IN ('EASY', 'MEDIUM', 'HARD')
     )
     OR jsonb_array_length(v_difficulties) < 1 THEN
    RAISE EXCEPTION 'Choose at least one difficulty';
  END IF;

  SELECT value INTO v_before FROM public.platform_settings WHERE key = 'AI_GENERATION_POLICY';

  v_after := jsonb_build_object(
    'admin_studio_enabled', (p_settings->>'admin_studio_enabled')::boolean,
    'student_ai_dpp_enabled', (p_settings->>'student_ai_dpp_enabled')::boolean,
    'student_max_questions', v_student_max,
    'student_min_questions', v_student_min,
    'student_max_chapters', (p_settings->>'student_max_chapters')::int,
    'student_minutes_per_question', (p_settings->>'student_minutes_per_question')::int,
    'student_min_duration_min', (p_settings->>'student_min_duration_min')::int,
    'admin_max_questions', v_admin_max,
    'admin_questions_only_max', v_admin_questions,
    'admin_max_chapters', (p_settings->>'admin_max_chapters')::int,
    'admin_max_duration_min', (p_settings->>'admin_max_duration_min')::int,
    'enabled_kinds', v_kinds,
    'enabled_types', v_types,
    'enabled_difficulties', v_difficulties
  );

  INSERT INTO public.platform_settings (key, value, updated_at, updated_by)
  VALUES ('AI_GENERATION_POLICY', v_after, now(), auth.uid())
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();

  INSERT INTO public.audit_log (actor_id, action, target, before_value, after_value)
  VALUES (auth.uid(), 'AI_GENERATION_POLICY_SAVED', 'AI_GENERATION_POLICY', v_before, v_after);

  RETURN v_after;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_save_ai_generation_policy(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_ai_generation_policy(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.student_ai_generation_limits()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT value INTO v FROM public.platform_settings WHERE key = 'AI_GENERATION_POLICY';
  v := COALESCE(v, '{}'::jsonb);

  RETURN jsonb_build_object(
    'enabled', COALESCE((v->>'student_ai_dpp_enabled')::boolean, true),
    'max_questions', COALESCE((v->>'student_max_questions')::int, 10),
    'min_questions', COALESCE((v->>'student_min_questions')::int, 5),
    'max_chapters', COALESCE((v->>'student_max_chapters')::int, 3),
    'minutes_per_question', COALESCE((v->>'student_minutes_per_question')::int, 2),
    'min_duration_min', COALESCE((v->>'student_min_duration_min')::int, 15),
    'types', COALESCE(v->'enabled_types', '["MCQ","NUMERICAL","MIXED"]'::jsonb),
    'difficulties', COALESCE(v->'enabled_difficulties', '["EASY","MEDIUM","HARD"]'::jsonb)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_ai_generation_limits() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_ai_generation_limits() TO authenticated;
