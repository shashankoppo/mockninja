-- Runs on every database boot.
-- A boot script is not an admin session, so the profile guard used to
-- reject the promotion and the owner stayed a student. Triggers are
-- skipped for this update. The owner email is promoted again even if a
-- later signup or a role edit demoted it.

SELECT to_regclass('public.profiles') IS NOT NULL AS profiles_ready \gset
\if :profiles_ready

CREATE TABLE IF NOT EXISTS public.platform_owners (
  email text PRIMARY KEY
);

INSERT INTO public.platform_owners (email)
VALUES ('admin@mockninja.in')
ON CONFLICT DO NOTHING;

REVOKE ALL ON public.platform_owners FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assigned_role text := 'STUDENT';
  v_code text;
  v_referrer uuid;
  v_free uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(814201);
  IF lower(COALESCE(NEW.email, '')) IN (SELECT lower(email) FROM public.platform_owners)
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'ADMIN') THEN
    assigned_role := 'ADMIN';
  END IF;

  v_code := upper(NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'referral_code', '')), ''));
  IF v_code IS NOT NULL THEN
    SELECT user_id INTO v_referrer FROM public.referral_codes WHERE code = v_code LIMIT 1;
    IF v_referrer = NEW.id THEN
      v_referrer := NULL;
    END IF;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, referred_by, referral_code_used)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    assigned_role,
    v_referrer,
    v_code
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      role = CASE
        WHEN public.profiles.role = 'ADMIN' THEN 'ADMIN'
        WHEN lower(COALESCE(EXCLUDED.email, '')) IN (SELECT lower(email) FROM public.platform_owners) THEN 'ADMIN'
        ELSE public.profiles.role
      END,
      referred_by = COALESCE(public.profiles.referred_by, EXCLUDED.referred_by),
      referral_code_used = COALESCE(public.profiles.referral_code_used, EXCLUDED.referral_code_used);

  SELECT id INTO v_free FROM public.subscription_plans WHERE slug = 'free' LIMIT 1;
  IF v_free IS NOT NULL AND assigned_role <> 'ADMIN' AND NOT EXISTS (
    SELECT 1 FROM public.user_subscriptions WHERE user_id = NEW.id AND status = 'ACTIVE'
  ) THEN
    INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at)
    VALUES (NEW.id, v_free, 'ACTIVE', now());
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin') OR public.is_staff() THEN
    IF OLD.role = 'ADMIN' AND NEW.role IS DISTINCT FROM 'ADMIN' THEN
      IF lower(COALESCE(OLD.email, '')) IN (SELECT lower(email) FROM public.platform_owners)
         OR NOT EXISTS (
           SELECT 1 FROM public.profiles
           WHERE role = 'ADMIN' AND id <> OLD.id
         ) THEN
        RAISE EXCEPTION 'This administrator account cannot be demoted';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Students cannot change their role';
  END IF;
  IF NEW.referral_code IS DISTINCT FROM OLD.referral_code THEN
    RAISE EXCEPTION 'Students cannot change their referral code';
  END IF;
  IF NEW.referred_by IS DISTINCT FROM OLD.referred_by THEN
    RAISE EXCEPTION 'Students cannot change their referrer';
  END IF;
  IF NEW.guardian_consent_at IS DISTINCT FROM OLD.guardian_consent_at THEN
    RAISE EXCEPTION 'Students cannot set their own guardian consent';
  END IF;
  IF NEW.guardian_declined_at IS DISTINCT FROM OLD.guardian_declined_at THEN
    RAISE EXCEPTION 'Students cannot set their own guardian decision';
  END IF;
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Students cannot change their email from this form';
  END IF;
  IF OLD.birth_year IS NOT NULL AND NEW.birth_year IS DISTINCT FROM OLD.birth_year THEN
    RAISE EXCEPTION 'Birth year cannot be changed after onboarding. Contact support if it is wrong.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_role(p_user_id uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_old text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'ADMIN') THEN
    RAISE EXCEPTION 'Only administrators can change roles';
  END IF;
  IF p_role NOT IN ('STUDENT', 'ADMIN') THEN
    RAISE EXCEPTION 'Unsupported role: %', p_role;
  END IF;
  SELECT email, role INTO v_email, v_old FROM profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;
  IF p_role <> 'ADMIN' AND (
    lower(COALESCE(v_email, '')) IN (SELECT lower(email) FROM public.platform_owners)
    OR (v_old = 'ADMIN' AND NOT EXISTS (
      SELECT 1 FROM profiles WHERE role = 'ADMIN' AND id <> p_user_id
    ))
  ) THEN
    RAISE EXCEPTION 'This administrator account cannot be demoted';
  END IF;
  UPDATE profiles SET role = p_role WHERE id = p_user_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_user_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(uuid, text) TO authenticated;

-- Admin screens call these as the signed-in administrator. Re-grant on
-- every boot so a previous revoke cannot leave Analytics and the other
-- admin tools returning permission denied.
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.admin_signups_per_day(integer)',
    'public.admin_active_students_per_day(integer)',
    'public.admin_attempts_per_day(integer)',
    'public.admin_avg_score_by_type(integer)',
    'public.admin_completion_rate(integer)',
    'public.admin_question_coverage()',
    'public.admin_open_vs_resolved_reports()',
    'public.admin_add_integrity_review(uuid, text, text)',
    'public.admin_save_integrity_retention(integer)',
    'public.admin_save_leaderboard_settings(jsonb)',
    'public.admin_save_watermark_policy(jsonb)',
    'public.admin_set_handle_blocklist(text, boolean)',
    'public.admin_set_profile_hidden(uuid, boolean)',
    'public.suspend_user(uuid, boolean)',
    'public.rollback_import_batch(uuid)',
    'public.update_question_report(uuid, text, text)'
  ]
  LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn);
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.delete_user_data(uuid)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.delete_user_data(uuid) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.delete_user_data(uuid) TO service_role;
  END IF;
END $$;

BEGIN;
SET LOCAL session_replication_role = replica;

UPDATE public.profiles
SET role = 'ADMIN'
WHERE lower(email) IN (SELECT lower(email) FROM public.platform_owners)
   OR (
     NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'ADMIN')
     AND id = (
       SELECT id FROM public.profiles
       ORDER BY created_at ASC NULLS LAST
       LIMIT 1
     )
   );

COMMIT;

\endif
