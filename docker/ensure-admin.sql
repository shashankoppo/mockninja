-- Runs on every database boot. The one-time migration can finish before
-- anyone has signed up, so the account created later stays a student.
SELECT to_regclass('public.profiles') IS NOT NULL AS profiles_ready \gset
\if :profiles_ready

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
WHERE NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'ADMIN')
  AND id = (
    SELECT id FROM public.profiles ORDER BY created_at ASC LIMIT 1
  );

\endif
