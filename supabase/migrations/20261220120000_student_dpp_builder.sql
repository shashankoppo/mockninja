-- Student-built sets are DPPs: named by the student, owned privately,
-- and assembled only from published questions.

DROP FUNCTION IF EXISTS public.build_custom_practice_test(integer[], text, integer);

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
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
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
