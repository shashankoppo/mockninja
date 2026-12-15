/*
# Payments and the first admin live in the admin panel

- integration_secrets holds Razorpay keys. Students and anonymous users cannot read it.
- Admins save and check those keys through two functions. The secret values are never returned.
- The first account becomes ADMIN, including an account that already exists when this runs.
*/

CREATE TABLE IF NOT EXISTS public.integration_secrets (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.integration_secrets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.integration_secrets FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON public.integration_secrets TO service_role';
    EXECUTE 'DROP POLICY IF EXISTS service_read_secrets ON public.integration_secrets';
    EXECUTE 'CREATE POLICY service_read_secrets ON public.integration_secrets FOR ALL TO service_role USING (true) WITH CHECK (true)';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assigned_role text := 'STUDENT';
BEGIN
  PERFORM pg_advisory_xact_lock(814201);
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'ADMIN') THEN
    assigned_role := 'ADMIN';
  END IF;
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    assigned_role
  );
  RETURN NEW;
END;
$$;

UPDATE public.profiles
SET role = 'ADMIN'
WHERE id = (
  SELECT id FROM public.profiles ORDER BY created_at ASC LIMIT 1
)
AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'ADMIN');

CREATE OR REPLACE FUNCTION public.admin_payment_settings_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key_id text;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT value INTO v_key_id
  FROM public.integration_secrets
  WHERE key = 'razorpay_key_id';
  RETURN jsonb_build_object(
    'key_id', COALESCE(v_key_id, ''),
    'key_secret_set', EXISTS (
      SELECT 1 FROM public.integration_secrets
      WHERE key = 'razorpay_key_secret' AND length(value) > 0
    ),
    'webhook_secret_set', EXISTS (
      SELECT 1 FROM public.integration_secrets
      WHERE key = 'razorpay_webhook_secret' AND length(value) > 0
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_payment_settings(
  p_key_id text,
  p_key_secret text,
  p_webhook_secret text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key_id text := btrim(COALESCE(p_key_id, ''));
  v_key_secret text := btrim(COALESCE(p_key_secret, ''));
  v_webhook_secret text := btrim(COALESCE(p_webhook_secret, ''));
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF v_key_id !~ '^rzp_(test|live)_[A-Za-z0-9]+$' THEN
    RAISE EXCEPTION 'Key ID must look like rzp_test_... or rzp_live_...';
  END IF;
  IF v_key_secret <> '' AND (length(v_key_secret) < 8 OR length(v_key_secret) > 200 OR v_key_secret ~ '\s') THEN
    RAISE EXCEPTION 'Key secret is not a valid Razorpay secret';
  END IF;
  IF v_webhook_secret <> '' AND (length(v_webhook_secret) < 8 OR length(v_webhook_secret) > 200 OR v_webhook_secret ~ '\s') THEN
    RAISE EXCEPTION 'Webhook secret is not a valid Razorpay secret';
  END IF;

  INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
  VALUES ('razorpay_key_id', v_key_id, now(), auth.uid())
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();

  IF v_key_secret <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('razorpay_key_secret', v_key_secret, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;

  IF v_webhook_secret <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('razorpay_webhook_secret', v_webhook_secret, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;

  RETURN public.admin_payment_settings_status();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_payment_settings_status() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_save_payment_settings(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_payment_settings_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_payment_settings(text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
