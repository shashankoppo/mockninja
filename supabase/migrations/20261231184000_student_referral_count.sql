-- Students can read only their own profile, so a client count of
-- profiles.referred_by always returns 0. This RPC returns the signed-in
-- student's referral total without exposing other students' rows.

CREATE OR REPLACE FUNCTION public.student_referral_count()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profiles integer := 0;
  v_redemptions integer := 0;
  v_times integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;

  SELECT count(*)::integer INTO v_profiles
  FROM public.profiles
  WHERE referred_by = v_uid;

  IF to_regclass('public.referral_redemptions') IS NOT NULL THEN
    SELECT count(*)::integer INTO v_redemptions
    FROM public.referral_redemptions
    WHERE referrer_id = v_uid;
  END IF;

  IF COALESCE(v_profiles, 0) > 0 OR COALESCE(v_redemptions, 0) > 0 THEN
    RETURN GREATEST(COALESCE(v_profiles, 0), COALESCE(v_redemptions, 0));
  END IF;

  SELECT COALESCE(times_used, 0) INTO v_times
  FROM public.referral_codes
  WHERE user_id = v_uid;

  RETURN COALESCE(v_times, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.student_referral_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_referral_count() TO authenticated;

NOTIFY pgrst, 'reload schema';
