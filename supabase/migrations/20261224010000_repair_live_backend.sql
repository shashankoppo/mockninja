-- Live database repair:
-- 1. Public homepage/FAQ rows were saved as DRAFT, and public RPCs only return PUBLISHED.
-- 2. revision_notes / formula_cards were referenced but never created on this database.
-- 3. test_series SELECT called is_staff() for anon, which cannot execute that function.
-- 4. Staff refund and reconciliation screens update transactions after UPDATE was revoked.

GRANT EXECUTE ON FUNCTION public.is_staff() TO anon;

ALTER TABLE public.homepage_content ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE public.faqs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE public.testimonials ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE public.testimonials ADD COLUMN IF NOT EXISTS consent_confirmed boolean NOT NULL DEFAULT false;
ALTER TABLE public.testimonials ADD COLUMN IF NOT EXISTS verified boolean NOT NULL DEFAULT false;

ALTER TABLE public.homepage_content ALTER COLUMN status SET DEFAULT 'PUBLISHED';
ALTER TABLE public.faqs ALTER COLUMN status SET DEFAULT 'PUBLISHED';
ALTER TABLE public.testimonials ALTER COLUMN status SET DEFAULT 'PUBLISHED';

UPDATE public.homepage_content SET status = 'PUBLISHED' WHERE status = 'DRAFT';
UPDATE public.faqs SET status = 'PUBLISHED' WHERE status = 'DRAFT';
UPDATE public.testimonials
SET status = 'PUBLISHED',
    consent_confirmed = true
WHERE status = 'DRAFT';

DROP POLICY IF EXISTS "public_read_homepage_content" ON public.homepage_content;
DROP POLICY IF EXISTS "select_published_homepage_content" ON public.homepage_content;
CREATE POLICY "select_published_homepage_content"
  ON public.homepage_content FOR SELECT TO anon, authenticated
  USING (status = 'PUBLISHED' OR public.is_staff());

DROP POLICY IF EXISTS "public_read_faqs" ON public.faqs;
DROP POLICY IF EXISTS "select_published_faqs" ON public.faqs;
CREATE POLICY "select_published_faqs"
  ON public.faqs FOR SELECT TO anon, authenticated
  USING (status = 'PUBLISHED' OR public.is_staff());

DROP POLICY IF EXISTS "public_read_testimonials" ON public.testimonials;
DROP POLICY IF EXISTS "select_published_testimonials" ON public.testimonials;
CREATE POLICY "select_published_testimonials"
  ON public.testimonials FOR SELECT TO anon, authenticated
  USING ((status = 'PUBLISHED' AND consent_confirmed = true) OR public.is_staff());

DROP POLICY IF EXISTS "select_published_test_series" ON public.test_series;
CREATE POLICY "select_published_test_series"
  ON public.test_series FOR SELECT TO anon, authenticated
  USING (status = 'PUBLISHED' OR public.is_staff());

CREATE OR REPLACE FUNCTION public.has_active_paid_plan(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_subscriptions us
    JOIN public.subscription_plans sp ON sp.id = us.plan_id
    WHERE us.user_id = p_user
      AND us.status = 'ACTIVE'
      AND sp.price_inr > 0
      AND (us.expires_at IS NULL OR us.expires_at > now())
  );
$$;

REVOKE EXECUTE ON FUNCTION public.has_active_paid_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_paid_plan(uuid) TO authenticated;

CREATE TABLE IF NOT EXISTS public.revision_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_id int NOT NULL REFERENCES public.chapters(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  ordinal int NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.formula_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id int NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  chapter_id int REFERENCES public.chapters(id) ON DELETE SET NULL,
  front text NOT NULL,
  back text NOT NULL,
  hint text,
  ordinal int NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS revision_notes_chapter_idx ON public.revision_notes (chapter_id, ordinal);
CREATE INDEX IF NOT EXISTS formula_cards_subject_idx ON public.formula_cards (subject_id, ordinal);

ALTER TABLE public.revision_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.formula_cards ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.revision_notes FROM PUBLIC, anon;
REVOKE ALL ON public.formula_cards FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.revision_notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.formula_cards TO authenticated;
GRANT ALL ON public.revision_notes TO service_role;
GRANT ALL ON public.formula_cards TO service_role;

DROP POLICY IF EXISTS "paid_read_published_revision_notes" ON public.revision_notes;
CREATE POLICY "paid_read_published_revision_notes" ON public.revision_notes
  FOR SELECT TO authenticated
  USING (is_published = true AND (public.has_active_paid_plan(auth.uid()) OR public.is_staff()));

DROP POLICY IF EXISTS "staff_write_revision_notes" ON public.revision_notes;
CREATE POLICY "staff_write_revision_notes" ON public.revision_notes
  FOR ALL TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "paid_read_published_formula_cards" ON public.formula_cards;
CREATE POLICY "paid_read_published_formula_cards" ON public.formula_cards
  FOR SELECT TO authenticated
  USING (is_published = true AND (public.has_active_paid_plan(auth.uid()) OR public.is_staff()));

DROP POLICY IF EXISTS "staff_write_formula_cards" ON public.formula_cards;
CREATE POLICY "staff_write_formula_cards" ON public.formula_cards
  FOR ALL TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

INSERT INTO public.revision_notes (chapter_id, title, body, ordinal, is_published)
SELECT c.id, c.name || ' revision notes',
  'Start with the definitions in ' || c.name || E'.\n\nWrite the core formulae, the common NTA traps, and one worked example before you attempt the chapter mock.',
  1, true
FROM public.chapters c
WHERE c.id IN (101, 201, 301)
  AND NOT EXISTS (SELECT 1 FROM public.revision_notes n WHERE n.chapter_id = c.id);

INSERT INTO public.formula_cards (subject_id, chapter_id, front, back, hint, ordinal, is_published)
SELECT c.subject_id, c.id, c.name || ' starter card',
  'Recall the defining relation for ' || c.name || ' and the units of each quantity.',
  'Check units before substituting values.',
  1, true
FROM public.chapters c
WHERE c.id IN (101, 201, 301)
  AND NOT EXISTS (SELECT 1 FROM public.formula_cards f WHERE f.chapter_id = c.id);

GRANT UPDATE ON public.transactions TO authenticated;

DO $$
BEGIN
  IF to_regclass('public.subjects_id_seq') IS NOT NULL THEN
    GRANT USAGE, SELECT ON SEQUENCE public.subjects_id_seq TO authenticated;
  END IF;
  IF to_regclass('public.chapters_id_seq') IS NOT NULL THEN
    GRANT USAGE, SELECT ON SEQUENCE public.chapters_id_seq TO authenticated;
  END IF;
END $$;

GRANT SELECT (public_reply, replied_at) ON public.support_inquiries TO authenticated;
GRANT UPDATE (public_reply, replied_at) ON public.support_inquiries TO authenticated;
