-- Enterprise previous-year paper library.
-- Catalog metadata is public. File bytes stay in a private bucket and are
-- issued only through short-lived signed URLs. Viewing is open. Download
-- requires an active paid plan.

CREATE TABLE IF NOT EXISTS public.pyq_papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  exam_code text NOT NULL CHECK (exam_code IN ('IIT_JEE', 'AIEEE', 'JEE_MAIN', 'JEE_ADVANCED')),
  year integer NOT NULL CHECK (year BETWEEN 1978 AND 2100),
  session_label text,
  shift_label text,
  paper_code text,
  exam_date date,
  language text NOT NULL DEFAULT 'EN' CHECK (language IN ('EN', 'HI', 'EN_HI')),
  subject_scope text NOT NULL DEFAULT 'FULL' CHECK (subject_scope IN ('FULL', 'PHYSICS', 'CHEMISTRY', 'MATHEMATICS')),
  duration_min integer CHECK (duration_min IS NULL OR duration_min > 0),
  total_marks integer CHECK (total_marks IS NULL OR total_marks > 0),
  question_count integer CHECK (question_count IS NULL OR question_count > 0),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  storage_path text,
  file_name text,
  mime_type text,
  file_size_bytes bigint CHECK (file_size_bytes IS NULL OR file_size_bytes > 0),
  checksum_sha256 text,
  page_count integer CHECK (page_count IS NULL OR page_count > 0),
  answer_key_path text,
  answer_key_name text,
  solution_path text,
  solution_name text,
  mock_test_id uuid REFERENCES public.mock_tests(id) ON DELETE SET NULL,
  notes text,
  published_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pyq_papers_publish_requires_file CHECK (
    status <> 'PUBLISHED' OR (storage_path IS NOT NULL AND file_name IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS pyq_papers_identity_uidx
  ON public.pyq_papers (
    exam_code,
    year,
    coalesce(session_label, ''),
    coalesce(shift_label, ''),
    coalesce(paper_code, ''),
    language,
    subject_scope
  );

CREATE UNIQUE INDEX IF NOT EXISTS pyq_papers_checksum_uidx
  ON public.pyq_papers (checksum_sha256)
  WHERE checksum_sha256 IS NOT NULL;

CREATE INDEX IF NOT EXISTS pyq_papers_status_year_idx
  ON public.pyq_papers (status, year DESC, exam_code);

CREATE INDEX IF NOT EXISTS pyq_papers_published_idx
  ON public.pyq_papers (year DESC, exam_code)
  WHERE status = 'PUBLISHED';

CREATE TABLE IF NOT EXISTS public.pyq_download_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paper_id uuid NOT NULL REFERENCES public.pyq_papers(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  asset text NOT NULL CHECK (asset IN ('paper', 'answer_key', 'solution')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pyq_download_log_paper_idx
  ON public.pyq_download_log (paper_id, created_at DESC);

CREATE INDEX IF NOT EXISTS pyq_download_log_user_idx
  ON public.pyq_download_log (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.pyq_papers_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.status = 'PUBLISHED' THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'PUBLISHED' OR NEW.published_at IS NULL THEN
      NEW.published_at := coalesce(NEW.published_at, now());
    END IF;
  ELSE
    NEW.published_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pyq_papers_touch ON public.pyq_papers;
CREATE TRIGGER trg_pyq_papers_touch
  BEFORE INSERT OR UPDATE ON public.pyq_papers
  FOR EACH ROW
  EXECUTE FUNCTION public.pyq_papers_touch_updated_at();

ALTER TABLE public.pyq_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pyq_download_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pyq_papers FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.pyq_download_log FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pyq_papers TO authenticated;
GRANT SELECT ON public.pyq_download_log TO authenticated;
GRANT ALL ON public.pyq_papers TO service_role;
GRANT ALL ON public.pyq_download_log TO service_role;

DROP POLICY IF EXISTS "staff_all_pyq_papers" ON public.pyq_papers;
CREATE POLICY "staff_all_pyq_papers" ON public.pyq_papers
  FOR ALL TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "staff_read_pyq_download_log" ON public.pyq_download_log;
CREATE POLICY "staff_read_pyq_download_log" ON public.pyq_download_log
  FOR SELECT TO authenticated
  USING (public.is_staff());

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'pyq-papers',
  'pyq-papers',
  false,
  52428800,
  ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "staff_insert_pyq_papers" ON storage.objects;
CREATE POLICY "staff_insert_pyq_papers" ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'pyq-papers' AND public.is_staff());

DROP POLICY IF EXISTS "staff_select_pyq_papers" ON storage.objects;
CREATE POLICY "staff_select_pyq_papers" ON storage.objects FOR SELECT
  TO authenticated
  USING (bucket_id = 'pyq-papers' AND public.is_staff());

DROP POLICY IF EXISTS "staff_update_pyq_papers" ON storage.objects;
CREATE POLICY "staff_update_pyq_papers" ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'pyq-papers' AND public.is_staff())
  WITH CHECK (bucket_id = 'pyq-papers' AND public.is_staff());

DROP POLICY IF EXISTS "staff_delete_pyq_papers" ON storage.objects;
CREATE POLICY "staff_delete_pyq_papers" ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'pyq-papers' AND public.is_staff());

CREATE OR REPLACE FUNCTION public.pyq_archive_start_year()
RETURNS integer
LANGUAGE sql
STABLE
AS $$
  SELECT EXTRACT(YEAR FROM now())::integer - 41;
$$;

CREATE OR REPLACE FUNCTION public.public_pyq_catalog(
  p_year integer DEFAULT NULL,
  p_exam_code text DEFAULT NULL,
  p_query text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  slug text,
  title text,
  exam_code text,
  year integer,
  session_label text,
  shift_label text,
  paper_code text,
  exam_date date,
  language text,
  subject_scope text,
  duration_min integer,
  total_marks integer,
  question_count integer,
  page_count integer,
  file_size_bytes bigint,
  has_answer_key boolean,
  has_solution boolean,
  mock_test_id uuid,
  published_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.id,
    p.slug,
    p.title,
    p.exam_code,
    p.year,
    p.session_label,
    p.shift_label,
    p.paper_code,
    p.exam_date,
    p.language,
    p.subject_scope,
    p.duration_min,
    p.total_marks,
    p.question_count,
    p.page_count,
    p.file_size_bytes,
    p.answer_key_path IS NOT NULL,
    p.solution_path IS NOT NULL,
    p.mock_test_id,
    p.published_at,
    p.updated_at
  FROM public.pyq_papers p
  WHERE p.status = 'PUBLISHED'
    AND (p_year IS NULL OR p.year = p_year)
    AND (p_exam_code IS NULL OR p_exam_code = '' OR p.exam_code = p_exam_code)
    AND (
      p_query IS NULL OR btrim(p_query) = '' OR
      p.title ILIKE '%' || btrim(p_query) || '%' OR
      p.exam_code ILIKE '%' || btrim(p_query) || '%' OR
      coalesce(p.session_label, '') ILIKE '%' || btrim(p_query) || '%' OR
      coalesce(p.shift_label, '') ILIKE '%' || btrim(p_query) || '%' OR
      coalesce(p.paper_code, '') ILIKE '%' || btrim(p_query) || '%' OR
      p.year::text = btrim(p_query)
    )
  ORDER BY p.year DESC, p.exam_code, p.session_label NULLS LAST, p.shift_label NULLS LAST, p.paper_code NULLS LAST, p.title;
$$;

CREATE OR REPLACE FUNCTION public.public_pyq_paper(p_id uuid)
RETURNS TABLE (
  id uuid,
  slug text,
  title text,
  exam_code text,
  year integer,
  session_label text,
  shift_label text,
  paper_code text,
  exam_date date,
  language text,
  subject_scope text,
  duration_min integer,
  total_marks integer,
  question_count integer,
  page_count integer,
  file_size_bytes bigint,
  has_answer_key boolean,
  has_solution boolean,
  mock_test_id uuid,
  published_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    c.id, c.slug, c.title, c.exam_code, c.year, c.session_label, c.shift_label,
    c.paper_code, c.exam_date, c.language, c.subject_scope, c.duration_min,
    c.total_marks, c.question_count, c.page_count, c.file_size_bytes,
    c.has_answer_key, c.has_solution, c.mock_test_id, c.published_at, c.updated_at
  FROM public.public_pyq_catalog(NULL, NULL, NULL) c
  WHERE c.id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.public_pyq_year_stats()
RETURNS TABLE (
  year integer,
  paper_count bigint,
  exam_codes text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.year,
    count(*)::bigint AS paper_count,
    array_agg(DISTINCT p.exam_code ORDER BY p.exam_code) AS exam_codes
  FROM public.pyq_papers p
  WHERE p.status = 'PUBLISHED'
  GROUP BY p.year
  ORDER BY p.year DESC;
$$;

CREATE OR REPLACE FUNCTION public.public_pyq_library_stats()
RETURNS TABLE (
  published_papers bigint,
  covered_years bigint,
  archive_start_year integer,
  archive_end_year integer,
  latest_published_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    (SELECT count(*) FROM public.pyq_papers WHERE status = 'PUBLISHED') AS published_papers,
    (SELECT count(DISTINCT year) FROM public.pyq_papers WHERE status = 'PUBLISHED') AS covered_years,
    public.pyq_archive_start_year() AS archive_start_year,
    EXTRACT(YEAR FROM now())::integer AS archive_end_year,
    (SELECT max(published_at) FROM public.pyq_papers WHERE status = 'PUBLISHED') AS latest_published_at;
$$;

CREATE OR REPLACE FUNCTION public.admin_pyq_year_coverage()
RETURNS TABLE (
  year integer,
  draft_count bigint,
  published_count bigint,
  archived_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH years AS (
    SELECT generate_series(public.pyq_archive_start_year(), EXTRACT(YEAR FROM now())::integer) AS year
  )
  SELECT
    y.year,
    count(*) FILTER (WHERE p.status = 'DRAFT')::bigint,
    count(*) FILTER (WHERE p.status = 'PUBLISHED')::bigint,
    count(*) FILTER (WHERE p.status = 'ARCHIVED')::bigint
  FROM years y
  LEFT JOIN public.pyq_papers p ON p.year = y.year
  GROUP BY y.year
  ORDER BY y.year DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.pyq_archive_start_year() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_pyq_catalog(integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_pyq_paper(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_pyq_year_stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_pyq_library_stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_pyq_year_coverage() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.pyq_archive_start_year() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_pyq_catalog(integer, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_pyq_paper(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_pyq_year_stats() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_pyq_library_stats() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pyq_year_coverage() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_active_paid_plan(uuid) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.pyq_papers;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;

UPDATE public.subscription_plans
SET features_json = coalesce(features_json, '[]'::jsonb) || '["View previous-year papers on the site"]'::jsonb
WHERE slug = 'free'
  AND NOT coalesce(features_json, '[]'::jsonb) @> '["View previous-year papers on the site"]'::jsonb;

UPDATE public.subscription_plans
SET features_json = coalesce(features_json, '[]'::jsonb) || '["View previous-year papers on the site", "Download previous-year papers"]'::jsonb
WHERE slug IN ('pro', 'elite')
  AND NOT coalesce(features_json, '[]'::jsonb) @> '["Download previous-year papers"]'::jsonb;
