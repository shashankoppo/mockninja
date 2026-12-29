-- Fix admin analytics. The average-score report referenced m.total_marks
-- outside an aggregate, so every call failed with a GROUP BY error.
-- Idempotent: safe to re-run.

CREATE OR REPLACE FUNCTION public.admin_avg_score_by_type(p_days int DEFAULT 30)
RETURNS TABLE(category text, avg_pct numeric, attempt_count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()) IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  p_days := LEAST(GREATEST(COALESCE(p_days, 30), 1), 365);

  RETURN QUERY
  SELECT
    COALESCE(NULLIF(btrim(m.category::text), ''), 'Uncategorised')::text,
    COALESCE(round(avg((COALESCE(a.score, 0) * 100.0) / NULLIF(m.total_marks, 0)), 1), 0)::numeric,
    count(*)::bigint
  FROM public.attempts a
  JOIN public.mock_tests m ON m.id = a.mock_test_id
  WHERE a.status = 'SUBMITTED'
    AND a.submitted_at >= now() - make_interval(days => p_days)
  GROUP BY 1
  ORDER BY 2 DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_question_coverage()
RETURNS TABLE(subject text, difficulty text, count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()) IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  RETURN QUERY
  SELECT
    s.name::text,
    COALESCE(q.difficulty::text, 'UNKNOWN'),
    count(*)::bigint
  FROM public.questions q
  JOIN public.chapters c ON c.id = q.chapter_id
  JOIN public.subjects s ON s.id = c.subject_id
  WHERE q.review_status = 'PUBLISHED'
  GROUP BY 1, 2
  ORDER BY 1, 2;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_open_vs_resolved_reports()
RETURNS TABLE(report_status text, count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()) IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  RETURN QUERY
  SELECT qr.status::text, count(*)::bigint
  FROM public.question_reports qr
  GROUP BY 1
  ORDER BY 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_subject_accuracy()
RETURNS TABLE(subject text, responses bigint, correct bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()) IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  RETURN QUERY
  SELECT
    s.name::text,
    count(*)::bigint,
    count(*) FILTER (WHERE r.is_correct)::bigint
  FROM public.responses r
  JOIN public.attempts a ON a.id = r.attempt_id
  JOIN public.questions q ON q.id = r.question_id
  JOIN public.chapters c ON c.id = q.chapter_id
  JOIN public.subjects s ON s.id = c.subject_id
  WHERE r.is_correct IS NOT NULL
    AND a.status = 'SUBMITTED'
  GROUP BY 1
  ORDER BY 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_avg_score_by_type(int) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_question_coverage() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_open_vs_resolved_reports() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_subject_accuracy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_avg_score_by_type(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_question_coverage() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_open_vs_resolved_reports() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_subject_accuracy() TO authenticated;

NOTIFY pgrst, 'reload schema';
