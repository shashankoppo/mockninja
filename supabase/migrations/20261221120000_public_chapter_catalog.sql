-- Public chapter practice needs subjects + chapters readable without a login.
-- Published question counts come from a narrow RPC so question text stays staff-only.

GRANT SELECT ON public.subjects TO anon, authenticated;
GRANT SELECT ON public.chapters TO anon, authenticated;

DROP POLICY IF EXISTS "select_subjects_anon" ON public.subjects;
CREATE POLICY "select_subjects_anon" ON public.subjects
  FOR SELECT TO anon
  USING (true);

DROP POLICY IF EXISTS "select_chapters_anon" ON public.chapters;
CREATE POLICY "select_chapters_anon" ON public.chapters
  FOR SELECT TO anon
  USING (true);

CREATE OR REPLACE FUNCTION public.public_chapter_question_counts()
RETURNS TABLE(chapter_id integer, question_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT q.chapter_id, count(*)::integer AS question_count
  FROM public.questions q
  WHERE q.review_status = 'PUBLISHED'
  GROUP BY q.chapter_id;
$$;

REVOKE EXECUTE ON FUNCTION public.public_chapter_question_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_chapter_question_counts() TO anon, authenticated;
