-- Security hardening: suspended staff lose privileges, product gates stay
-- self-scoped, secret tables stay server-only, and support tickets hide
-- staff-only columns from students. Idempotent.

-- ─── staff means an active administrator ───────────────────────────────
CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
SELECT EXISTS (
  SELECT 1 FROM public.profiles
  WHERE id = auth.uid()
    AND role = 'ADMIN'
    AND COALESCE(status, 'ACTIVE') <> 'SUSPENDED'
);
$function$;

REVOKE EXECUTE ON FUNCTION public.is_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_staff() TO anon, authenticated, service_role;

-- ─── product gate: suspended accounts fail first; callers stay self-scoped ─
CREATE OR REPLACE FUNCTION public.student_product_gate(p_user uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_age int;
BEGIN
  IF auth.uid() IS NOT NULL AND p_user IS DISTINCT FROM auth.uid() AND NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user;
  IF NOT FOUND THEN
    RETURN 'Your profile could not be found.';
  END IF;
  IF v_profile.status = 'SUSPENDED' THEN
    RETURN 'Your account is suspended.';
  END IF;
  IF v_profile.role = 'ADMIN' THEN
    RETURN NULL;
  END IF;
  IF v_profile.birth_year IS NULL THEN
    RETURN 'Finish onboarding before using this feature.';
  END IF;
  IF v_profile.birth_year > EXTRACT(YEAR FROM now())::int
     OR v_profile.birth_year < EXTRACT(YEAR FROM now())::int - 90 THEN
    RETURN 'Enter a valid birth year before using this feature.';
  END IF;
  v_age := EXTRACT(YEAR FROM now())::int - v_profile.birth_year;
  IF v_age < 18 AND v_profile.guardian_consent_at IS NULL THEN
    RETURN 'A parent or guardian must approve this account first.';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_product_gate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_product_gate(uuid) TO authenticated, service_role;

-- ─── profiles: students read only themselves; staff can read all ────────
DROP POLICY IF EXISTS "select_own_profile" ON public.profiles;
CREATE POLICY "select_own_profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_staff());

DROP POLICY IF EXISTS "update_own_profile" ON public.profiles;
CREATE POLICY "update_own_profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id OR public.is_staff())
  WITH CHECK (auth.uid() = id OR public.is_staff());

-- ─── attempts / responses stay owner-or-staff ──────────────────────────
DROP POLICY IF EXISTS "select_own_attempts" ON public.attempts;
CREATE POLICY "select_own_attempts" ON public.attempts
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_staff());

DROP POLICY IF EXISTS "select_own_responses" ON public.responses;
CREATE POLICY "select_own_responses" ON public.responses
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.attempts
      WHERE attempts.id = responses.attempt_id
        AND (attempts.user_id = auth.uid() OR public.is_staff())
    )
  );

-- ─── custom practice and private AI DPPs stay owner-or-staff ────────────
DROP POLICY IF EXISTS "select_own_custom_practice_sets" ON public.custom_practice_sets;
CREATE POLICY "select_own_custom_practice_sets" ON public.custom_practice_sets
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_staff());

DROP POLICY IF EXISTS "select_published_mocks" ON public.mock_tests;
CREATE POLICY "select_published_mocks" ON public.mock_tests
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR owner_user_id = auth.uid()
    OR (
      status = 'PUBLISHED'
      AND visibility = 'PUBLIC'
      AND owner_user_id IS NULL
      AND kind = 'STANDARD'
    )
  );

-- ─── support tickets: owner or staff; hide staff-only columns ───────────
DROP POLICY IF EXISTS "select_own_support_inquiries" ON public.support_inquiries;
CREATE POLICY "select_own_support_inquiries"
  ON public.support_inquiries FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_staff());

REVOKE SELECT ON public.support_inquiries FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, user_id, name, email, subject, message, status,
  public_reply, replied_at, follow_up, follow_up_at, priority,
  created_at, updated_at, resolved_at
) ON public.support_inquiries TO authenticated;

CREATE OR REPLACE VIEW public.staff_support_inquiries
WITH (security_barrier = true) AS
SELECT
  id, user_id, name, email, subject, message, status,
  internal_notes, public_reply, replied_at, handled_by,
  follow_up, follow_up_at, priority,
  created_at, updated_at, resolved_at
FROM public.support_inquiries
WHERE public.is_staff();

REVOKE ALL ON public.staff_support_inquiries FROM PUBLIC, anon;
GRANT SELECT ON public.staff_support_inquiries TO authenticated, service_role;

-- ─── guardian, mail, and integration secrets stay server-only ──────────
ALTER TABLE public.guardian_consent_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_secrets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.guardian_consent_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_unsubscribe_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.integration_secrets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mail_outbox TO authenticated;

DROP POLICY IF EXISTS staff_select_mail_outbox ON public.mail_outbox;
CREATE POLICY staff_select_mail_outbox
  ON public.mail_outbox FOR SELECT TO authenticated
  USING (public.is_staff());

GRANT ALL ON public.guardian_consent_tokens TO service_role;
GRANT ALL ON public.mail_unsubscribe_tokens TO service_role;
GRANT ALL ON public.mail_rate_limits TO service_role;
GRANT ALL ON public.integration_secrets TO service_role;
GRANT ALL ON public.mail_outbox TO service_role;

NOTIFY pgrst, 'reload schema';
