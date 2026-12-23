-- Admin screens write through the signed-in staff session. Several tables
-- were created with SELECT-only client access and no staff write policy,
-- so inserts fail with "new row violates row-level security policy".

GRANT SELECT, INSERT, UPDATE, DELETE ON public.test_series TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.test_series_mocks TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.homepage_content TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.testimonials TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.faqs TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.subjects TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.chapters TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.questions TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.mock_tests TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.mock_test_questions TO authenticated;
GRANT INSERT, UPDATE ON public.platform_settings TO authenticated;

DROP POLICY IF EXISTS "staff_insert_test_series" ON public.test_series;
CREATE POLICY "staff_insert_test_series"
  ON public.test_series FOR INSERT TO authenticated
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "staff_update_test_series" ON public.test_series;
CREATE POLICY "staff_update_test_series"
  ON public.test_series FOR UPDATE TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "staff_delete_test_series" ON public.test_series;
CREATE POLICY "staff_delete_test_series"
  ON public.test_series FOR DELETE TO authenticated
  USING (public.is_staff());

DROP POLICY IF EXISTS "select_test_series_mocks" ON public.test_series_mocks;
CREATE POLICY "select_test_series_mocks"
  ON public.test_series_mocks FOR SELECT TO anon, authenticated
  USING (
    public.is_staff()
    OR EXISTS (
      SELECT 1
      FROM public.test_series s
      WHERE s.id = test_series_id
        AND s.status = 'PUBLISHED'
    )
  );

DROP POLICY IF EXISTS "staff_insert_test_series_mocks" ON public.test_series_mocks;
CREATE POLICY "staff_insert_test_series_mocks"
  ON public.test_series_mocks FOR INSERT TO authenticated
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "staff_update_test_series_mocks" ON public.test_series_mocks;
CREATE POLICY "staff_update_test_series_mocks"
  ON public.test_series_mocks FOR UPDATE TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "staff_delete_test_series_mocks" ON public.test_series_mocks;
CREATE POLICY "staff_delete_test_series_mocks"
  ON public.test_series_mocks FOR DELETE TO authenticated
  USING (public.is_staff());
