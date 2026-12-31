-- Persist UID, timestamps, and referral records that were missing or only created later.
-- Also count published test series on the homepage, and keep AI prompt extras.

ALTER TABLE public.responses
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.responses r
SET user_id = a.user_id
FROM public.attempts a
WHERE r.attempt_id = a.id
  AND r.user_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_responses_user ON public.responses(user_id);

CREATE OR REPLACE FUNCTION public.responses_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.user_id IS NULL THEN
    SELECT user_id INTO NEW.user_id FROM public.attempts WHERE id = NEW.attempt_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_responses_touch_updated_at ON public.responses;
CREATE TRIGGER trg_responses_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.responses
  FOR EACH ROW EXECUTE FUNCTION public.responses_touch_updated_at();

CREATE TABLE IF NOT EXISTS public.referral_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referred_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  code text NOT NULL,
  transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (referred_id)
);

ALTER TABLE public.referral_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_select_referral_redemptions" ON public.referral_redemptions;
CREATE POLICY "staff_select_referral_redemptions"
  ON public.referral_redemptions FOR SELECT TO authenticated
  USING (public.is_staff() OR auth.uid() = referrer_id OR auth.uid() = referred_id);

REVOKE ALL ON public.referral_redemptions FROM PUBLIC, anon;
GRANT SELECT ON public.referral_redemptions TO authenticated;

INSERT INTO public.referral_codes (user_id, code)
SELECT p.id, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
FROM public.profiles p
WHERE NOT EXISTS (SELECT 1 FROM public.referral_codes r WHERE r.user_id = p.id)
ON CONFLICT DO NOTHING;

UPDATE public.profiles p
SET referral_code = r.code
FROM public.referral_codes r
WHERE r.user_id = p.id
  AND (p.referral_code IS NULL OR p.referral_code = '');

INSERT INTO public.referral_redemptions (referrer_id, referred_id, code)
SELECT p.referred_by, p.id, coalesce(p.referral_code_used, r.code, 'UNKNOWN')
FROM public.profiles p
LEFT JOIN public.referral_codes r ON r.user_id = p.referred_by
WHERE p.referred_by IS NOT NULL
ON CONFLICT (referred_id) DO NOTHING;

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
  v_handle text;
  v_own_code text;
BEGIN
  PERFORM pg_advisory_xact_lock(814201);
  IF lower(COALESCE(NEW.email, '')) IN (SELECT lower(email) FROM public.platform_owners) THEN
    assigned_role := 'ADMIN';
  END IF;

  v_code := upper(NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'referral_code', '')), ''));
  IF v_code IS NOT NULL THEN
    SELECT user_id INTO v_referrer FROM public.referral_codes WHERE code = v_code LIMIT 1;
    IF v_referrer = NEW.id THEN
      v_referrer := NULL;
    END IF;
  END IF;

  LOOP
    v_own_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.referral_codes WHERE code = v_own_code);
  END LOOP;

  INSERT INTO public.profiles (id, email, full_name, role, referred_by, referral_code_used, referral_code)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    assigned_role,
    v_referrer,
    v_code,
    v_own_code
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      role = CASE
        WHEN public.profiles.role = 'ADMIN' THEN 'ADMIN'
        WHEN lower(COALESCE(EXCLUDED.email, '')) IN (SELECT lower(email) FROM public.platform_owners) THEN 'ADMIN'
        ELSE public.profiles.role
      END,
      referred_by = COALESCE(public.profiles.referred_by, EXCLUDED.referred_by),
      referral_code_used = COALESCE(public.profiles.referral_code_used, EXCLUDED.referral_code_used),
      referral_code = COALESCE(public.profiles.referral_code, EXCLUDED.referral_code);

  INSERT INTO public.referral_codes (user_id, code)
  VALUES (NEW.id, v_own_code)
  ON CONFLICT (user_id) DO NOTHING;

  IF v_referrer IS NOT NULL THEN
    INSERT INTO public.referral_redemptions (referrer_id, referred_id, code)
    VALUES (v_referrer, NEW.id, v_code)
    ON CONFLICT (referred_id) DO NOTHING;
  END IF;

  SELECT id INTO v_free FROM public.subscription_plans WHERE slug = 'free' LIMIT 1;
  IF v_free IS NOT NULL AND assigned_role <> 'ADMIN' AND NOT EXISTS (
    SELECT 1 FROM public.user_subscriptions WHERE user_id = NEW.id AND status = 'ACTIVE'
  ) THEN
    INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at)
    VALUES (NEW.id, v_free, 'ACTIVE', now());
  END IF;

  v_handle := 'ninja_' || substr(replace(NEW.id::text, '-', ''), 1, 12);
  INSERT INTO public.public_profiles (user_id, handle, opt_in_leaderboard, opt_in_share)
  VALUES (NEW.id, v_handle, false, false)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.public_platform_stats()
RETURNS TABLE (
  registered_students bigint,
  mock_attempts bigint,
  published_questions bigint,
  available_series bigint,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    (SELECT count(*) FROM public.profiles) AS registered_students,
    (SELECT count(*) FROM public.attempts WHERE status = 'SUBMITTED') AS mock_attempts,
    (SELECT count(*) FROM public.questions WHERE review_status = 'PUBLISHED') AS published_questions,
    (SELECT count(*) FROM public.test_series WHERE status = 'PUBLISHED') AS available_series,
    now() AS updated_at;
$$;

CREATE OR REPLACE FUNCTION public.count_referral_on_success()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_referrer uuid;
BEGIN
  IF NEW.status = 'SUCCESS' AND OLD.status IS DISTINCT FROM 'SUCCESS'
     AND NEW.referral_code IS NOT NULL AND NEW.referral_counted IS NOT TRUE THEN
    UPDATE public.referral_codes
    SET times_used = times_used + 1
    WHERE code = upper(NEW.referral_code)
    RETURNING user_id INTO v_referrer;
    NEW.referral_counted := true;
    IF v_referrer IS NOT NULL THEN
      INSERT INTO public.referral_redemptions (referrer_id, referred_id, code, transaction_id)
      VALUES (v_referrer, NEW.user_id, upper(NEW.referral_code), NEW.id)
      ON CONFLICT (referred_id) DO UPDATE
      SET transaction_id = COALESCE(public.referral_redemptions.transaction_id, EXCLUDED.transaction_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

INSERT INTO public.platform_settings (key, value)
SELECT 'AI_PROMPT_SETTINGS', jsonb_build_object('student_instructions', '', 'admin_instructions', '')
WHERE NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'AI_PROMPT_SETTINGS');

NOTIFY pgrst, 'reload schema';
