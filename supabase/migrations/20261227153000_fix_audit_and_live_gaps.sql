-- Close remaining live and audit gaps: personal catalog leaks, profile
-- lockdown, guardian RPCs, exam-adjacent gates, payments, deletion FKs,
-- honest plan/FAQ copy. Idempotent. Does not rewrite earlier files.

-- ─── columns that later queries depend on ──────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'subscription_plans'
      AND column_name = 'bank_dpp_monthly_quota'
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD COLUMN bank_dpp_monthly_quota integer
        CHECK (bank_dpp_monthly_quota IS NULL OR bank_dpp_monthly_quota >= 0);
  END IF;
END $$;

UPDATE public.subscription_plans
SET bank_dpp_monthly_quota = 5
WHERE (slug = 'free' OR price_inr = 0) AND bank_dpp_monthly_quota IS DISTINCT FROM 5;

UPDATE public.subscription_plans
SET bank_dpp_monthly_quota = 30
WHERE slug = 'pro' AND bank_dpp_monthly_quota IS DISTINCT FROM 30;

UPDATE public.subscription_plans
SET bank_dpp_monthly_quota = NULL
WHERE slug = 'elite';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS guardian_declined_at timestamptz,
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS weekly_goal integer;

ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS clock_started_at timestamptz;

CREATE TABLE IF NOT EXISTS public.guardian_consent_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  guardian_email text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  declined_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.guardian_consent_tokens ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.guardian_consent_tokens TO service_role;

ALTER TABLE public.user_subscriptions
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false;

-- Financial rows must survive account deletion
ALTER TABLE public.transactions ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.refund_requests ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.user_subscriptions ALTER COLUMN user_id DROP NOT NULL;

UPDATE public.transactions SET user_id = NULL
WHERE user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = transactions.user_id);
UPDATE public.refund_requests SET user_id = NULL
WHERE user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = refund_requests.user_id);
UPDATE public.user_subscriptions SET user_id = NULL
WHERE user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = user_subscriptions.user_id);

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'f'
      AND conrelid IN (
        'public.transactions'::regclass,
        'public.refund_requests'::regclass,
        'public.user_subscriptions'::regclass
      )
      AND pg_get_constraintdef(oid) ILIKE '%user_id%'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.refund_requests
  ADD CONSTRAINT refund_requests_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.user_subscriptions
  ADD CONSTRAINT user_subscriptions_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.deletion_requests ALTER COLUMN user_id DROP NOT NULL;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.deletion_requests'::regclass AND contype = 'f'
      AND pg_get_constraintdef(oid) ILIKE '%user_id%'
  LOOP
    EXECUTE format('ALTER TABLE public.deletion_requests DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.deletion_requests
  ADD CONSTRAINT deletion_requests_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- ─── hide personal papers from the public catalog ──────────────────────
UPDATE public.mock_tests
SET visibility = 'PRIVATE',
    kind = CASE
      WHEN kind = 'STANDARD' AND title ILIKE '%mistake re-attempt%' THEN 'MISTAKE_REATTEMPT'
      ELSE kind
    END
WHERE owner_user_id IS NOT NULL
   OR kind IN ('MISTAKE_REATTEMPT', 'CUSTOM_TOPICS', 'DAILY_TARGET', 'AI_STUDIO')
   OR title ILIKE '%mistake re-attempt%';

CREATE OR REPLACE FUNCTION public.guard_personal_mock_visibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_user_id IS NOT NULL
     OR NEW.kind IN ('MISTAKE_REATTEMPT', 'CUSTOM_TOPICS', 'DAILY_TARGET', 'AI_STUDIO')
     OR NEW.title ILIKE '%mistake re-attempt%' THEN
    NEW.visibility := 'PRIVATE';
    IF NEW.title ILIKE '%mistake re-attempt%' AND NEW.kind = 'STANDARD' THEN
      NEW.kind := 'MISTAKE_REATTEMPT';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mock_tests_guard_personal_visibility ON public.mock_tests;
CREATE TRIGGER mock_tests_guard_personal_visibility
  BEFORE INSERT OR UPDATE ON public.mock_tests
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_personal_mock_visibility();

CREATE OR REPLACE FUNCTION public.public_featured_tests(p_limit int DEFAULT 9)
RETURNS TABLE (
  id uuid,
  title text,
  category text,
  duration_min int,
  total_marks int,
  access text,
  mode text,
  kind text,
  question_count bigint,
  is_featured boolean,
  featured_order int
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    mt.id, mt.title, mt.category, mt.duration_min, mt.total_marks, mt.access,
    mt.mode, mt.kind,
    (SELECT count(*) FROM public.mock_test_questions mtq WHERE mtq.mock_test_id = mt.id) AS question_count,
    COALESCE((mt.meta_json->>'is_featured')::boolean, false) AS is_featured,
    COALESCE((mt.meta_json->>'featured_order')::int, 0) AS featured_order
  FROM public.mock_tests mt
  WHERE mt.status = 'PUBLISHED'
    AND mt.visibility = 'PUBLIC'
    AND mt.kind = 'STANDARD'
    AND mt.owner_user_id IS NULL
    AND mt.title NOT ILIKE '%mistake re-attempt%'
  ORDER BY is_featured DESC, featured_order ASC, mt.created_at DESC
  LIMIT p_limit;
$$;
GRANT EXECUTE ON FUNCTION public.public_featured_tests(int) TO anon, authenticated;

-- ─── profile column lockdown ───────────────────────────────────────────
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (
  full_name, avatar_url, phone, daily_mock_size, email_nudges,
  exam_timer_mode, exam_timer_minutes,
  notif_mock_reminders, notif_streak_alerts, notif_weekly_report,
  notif_leaderboard_updates, notif_new_tests,
  birth_year, entry_source, referral_code_used, guardian_email, weekly_goal
) ON public.profiles TO authenticated;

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
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Students cannot change account status';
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
  IF NEW.birth_year IS NOT NULL THEN
    IF NEW.birth_year > EXTRACT(YEAR FROM now())::int
       OR NEW.birth_year < EXTRACT(YEAR FROM now())::int - 90 THEN
      RAISE EXCEPTION 'Enter a valid birth year';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ─── product gates: caller must be self unless staff ───────────────────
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
  IF v_profile.role = 'ADMIN' THEN
    RETURN NULL;
  END IF;
  IF v_profile.status = 'SUSPENDED' THEN
    RETURN 'Your account is suspended.';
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

CREATE OR REPLACE FUNCTION public.has_active_paid_plan(p_user uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND p_user IS DISTINCT FROM auth.uid() AND NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (
    SELECT 1
    FROM public.user_subscriptions us
    JOIN public.subscription_plans sp ON sp.id = us.plan_id
    WHERE us.user_id = p_user
      AND us.status = 'ACTIVE'
      AND sp.price_inr > 0
      AND (us.expires_at IS NULL OR us.expires_at > now())
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.has_active_elite_plan(p_user uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND p_user IS DISTINCT FROM auth.uid() AND NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (
    SELECT 1
    FROM public.user_subscriptions us
    JOIN public.subscription_plans sp ON sp.id = us.plan_id
    WHERE us.user_id = p_user
      AND us.status = 'ACTIVE'
      AND (us.expires_at IS NULL OR us.expires_at > now())
      AND (sp.slug = 'elite' OR lower(sp.name) LIKE '%elite%')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.has_active_paid_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_paid_plan(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.has_active_elite_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_elite_plan(uuid) TO authenticated, service_role;

-- ─── guardian consent RPCs ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.preview_guardian_consent(p_token text)
RETURNS TABLE (
  student_name text,
  guardian_email text,
  status text,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hash text := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  v_row public.guardian_consent_tokens%ROWTYPE;
  v_name text;
BEGIN
  SELECT * INTO v_row FROM public.guardian_consent_tokens WHERE token_hash = v_hash;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This consent link is invalid.';
  END IF;
  SELECT COALESCE(NULLIF(full_name, ''), 'A student') INTO v_name FROM public.profiles WHERE id = v_row.user_id;
  RETURN QUERY SELECT
    v_name,
    v_row.guardian_email,
    CASE
      WHEN v_row.used_at IS NOT NULL THEN 'APPROVED'
      WHEN v_row.declined_at IS NOT NULL THEN 'DECLINED'
      WHEN v_row.expires_at < now() THEN 'EXPIRED'
      ELSE 'PENDING'
    END,
    v_row.expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_guardian_consent(p_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hash text := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  v_row public.guardian_consent_tokens%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.guardian_consent_tokens WHERE token_hash = v_hash FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This consent link is invalid.';
  END IF;
  IF v_row.used_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF v_row.declined_at IS NOT NULL THEN
    RAISE EXCEPTION 'This consent request was declined.';
  END IF;
  IF v_row.expires_at < now() THEN
    RAISE EXCEPTION 'This consent link has expired.';
  END IF;

  UPDATE public.profiles
  SET guardian_consent_at = now(),
      guardian_email = v_row.guardian_email,
      guardian_declined_at = NULL,
      consent_version = 'v1-2026'
  WHERE id = v_row.user_id;

  UPDATE public.guardian_consent_tokens SET used_at = now() WHERE id = v_row.id;

  INSERT INTO public.consent_events (user_id, type, meta)
  VALUES (v_row.user_id, 'GUARDIAN_GRANTED', jsonb_build_object('guardian_email', v_row.guardian_email));

  INSERT INTO public.notification_log (user_id, type, title, body)
  VALUES (v_row.user_id, 'GUARDIAN_CONSENT', 'Guardian consent approved', 'Your parent or guardian approved this account.');
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_guardian_consent(p_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hash text := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  v_row public.guardian_consent_tokens%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.guardian_consent_tokens WHERE token_hash = v_hash FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This consent link is invalid.';
  END IF;
  IF v_row.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'This consent request was already approved.';
  END IF;
  IF v_row.declined_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF v_row.expires_at < now() THEN
    RAISE EXCEPTION 'This consent link has expired.';
  END IF;
  UPDATE public.guardian_consent_tokens SET declined_at = now() WHERE id = v_row.id;
  UPDATE public.profiles SET guardian_declined_at = now() WHERE id = v_row.user_id;
  INSERT INTO public.consent_events (user_id, type, meta)
  VALUES (v_row.user_id, 'GUARDIAN_WITHDRAWN', jsonb_build_object('guardian_email', v_row.guardian_email));
  INSERT INTO public.notification_log (user_id, type, title, body)
  VALUES (
    v_row.user_id,
    'GUARDIAN_DECLINED',
    'Guardian declined this account',
    'A parent or guardian declined this Mock Ninja account. Ask them to approve, or contact support.'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.preview_guardian_consent(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_guardian_consent(text) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.approve_guardian_consent(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_guardian_consent(text) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.decline_guardian_consent(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.decline_guardian_consent(text) TO anon, authenticated;

-- ─── mock question admin RPCs ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.next_mock_question_position(p_mock_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT COALESCE(MAX(position), 0) + 1
    FROM public.mock_test_questions
    WHERE mock_test_id = p_mock_id
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.next_mock_question_position(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_mock_question_position(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reorder_mock_questions(p_mock_id uuid, p_question_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  i integer;
  v_count integer;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF p_question_ids IS NULL OR array_length(p_question_ids, 1) IS NULL THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_count
  FROM public.mock_test_questions
  WHERE mock_test_id = p_mock_id AND question_id = ANY (p_question_ids);
  IF v_count <> array_length(p_question_ids, 1) THEN
    RAISE EXCEPTION 'Every question id must belong to this mock.';
  END IF;
  FOR i IN 1..array_length(p_question_ids, 1) LOOP
    UPDATE public.mock_test_questions
    SET position = i
    WHERE mock_test_id = p_mock_id AND question_id = p_question_ids[i];
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_reorder_mock_questions(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reorder_mock_questions(uuid, uuid[]) TO authenticated;

-- ─── promo lock + used_count honesty ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.validate_promo_code(
  p_code text,
  p_plan_slug text,
  p_amount int
)
RETURNS TABLE(
  valid boolean,
  discount_inr int,
  final_amount int,
  message text,
  promo_code_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code record;
  v_discount int;
  v_count int;
  v_reserved int;
BEGIN
  SELECT * INTO v_code
  FROM promo_codes
  WHERE UPPER(code) = UPPER(p_code) AND is_active = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0, p_amount, 'Invalid or expired promo code', NULL::uuid;
    RETURN;
  END IF;
  IF now() < v_code.valid_from THEN
    RETURN QUERY SELECT false, 0, p_amount, 'This promo code is not active yet', NULL::uuid;
    RETURN;
  END IF;
  IF v_code.valid_until IS NOT NULL AND now() > v_code.valid_until THEN
    RETURN QUERY SELECT false, 0, p_amount, 'This promo code has expired', NULL::uuid;
    RETURN;
  END IF;

  SELECT count(*) INTO v_reserved
  FROM transactions
  WHERE promo_code_id = v_code.id
    AND status IN ('PENDING', 'SUCCESS', 'REFUND_PENDING', 'AMOUNT_MISMATCH');

  IF v_code.max_uses IS NOT NULL AND (GREATEST(v_code.used_count, 0) >= v_code.max_uses OR v_reserved >= v_code.max_uses) THEN
    RETURN QUERY SELECT false, 0, p_amount, 'This promo code has reached its usage limit', NULL::uuid;
    RETURN;
  END IF;

  IF v_code.plan_slugs IS NOT NULL AND jsonb_array_length(v_code.plan_slugs) > 0 THEN
    IF NOT v_code.plan_slugs ? p_plan_slug THEN
      RETURN QUERY SELECT false, 0, p_amount, 'This promo code is not valid for the selected plan', NULL::uuid;
      RETURN;
    END IF;
  END IF;

  IF v_code.discount_type = 'PERCENTAGE' THEN
    v_discount := LEAST((p_amount * v_code.discount_value) / 100, p_amount);
  ELSE
    v_discount := LEAST(v_code.discount_value, p_amount);
  END IF;

  SELECT count(*) INTO v_count FROM transactions
    WHERE promo_code_id = v_code.id AND user_id = auth.uid()
      AND status IN ('PENDING', 'SUCCESS', 'REFUND_PENDING', 'AMOUNT_MISMATCH');
  IF v_count >= v_code.max_uses_per_user THEN
    RETURN QUERY SELECT false, 0, p_amount, 'You have already used this promo code the maximum number of times', NULL::uuid;
    RETURN;
  END IF;

  RETURN QUERY SELECT true, v_discount, p_amount - v_discount, 'Promo code applied successfully', v_code.id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_promo_code(text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_promo_code(text, text, int) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_promo_used_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.promo_code_id IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'SUCCESS' AND OLD.status IS DISTINCT FROM 'SUCCESS' THEN
      UPDATE promo_codes SET used_count = used_count + 1, updated_at = now() WHERE id = NEW.promo_code_id;
    ELSIF OLD.status = 'SUCCESS' AND NEW.status IN ('REFUNDED', 'FAILED') THEN
      UPDATE promo_codes SET used_count = GREATEST(used_count - 1, 0), updated_at = now() WHERE id = NEW.promo_code_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_promo_used_count() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_promo_reservation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code record;
  v_reserved int;
BEGIN
  IF NEW.promo_code_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.status NOT IN ('PENDING', 'SUCCESS', 'REFUND_PENDING', 'AMOUNT_MISMATCH') THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_code FROM promo_codes WHERE id = NEW.promo_code_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Promo code is not available';
  END IF;
  SELECT count(*) INTO v_reserved
  FROM transactions
  WHERE promo_code_id = NEW.promo_code_id
    AND id IS DISTINCT FROM NEW.id
    AND status IN ('PENDING', 'SUCCESS', 'REFUND_PENDING', 'AMOUNT_MISMATCH');
  IF v_code.max_uses IS NOT NULL AND v_reserved >= v_code.max_uses THEN
    RAISE EXCEPTION 'This promo code has reached its usage limit';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transactions_enforce_promo_reservation ON public.transactions;
CREATE TRIGGER transactions_enforce_promo_reservation
  BEFORE INSERT OR UPDATE OF promo_code_id, status ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_promo_reservation();

REVOKE EXECUTE ON FUNCTION public.enforce_promo_reservation() FROM PUBLIC, anon, authenticated;

GRANT UPDATE (weekly_goal) ON public.profiles TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_active_paid_plan(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.has_active_elite_plan(uuid) TO service_role;

-- ─── referral: first paid checkout; bind referred_by once ──────────────
CREATE OR REPLACE FUNCTION public.preview_referral_discount(p_code text, p_amount int)
RETURNS TABLE(valid boolean, discount_inr int, referrer_user_id uuid)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_referral record;
  v_discount int;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;
  SELECT * INTO v_referral FROM referral_codes WHERE code = upper(p_code);
  IF NOT FOUND OR v_referral.user_id = auth.uid() THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM transactions
    WHERE user_id = auth.uid() AND status = 'SUCCESS' AND amount_inr > 0
  ) THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;
  v_discount := LEAST(p_amount, ROUND(p_amount * 0.20));
  RETURN QUERY SELECT true, v_discount, v_referral.user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_referral_discount(p_code text, p_amount int)
RETURNS TABLE(valid boolean, discount_inr int, referrer_user_id uuid)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_preview record;
BEGIN
  SELECT * INTO v_preview FROM public.preview_referral_discount(p_code, p_amount);
  IF v_preview.valid IS NOT TRUE THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;
  RETURN QUERY SELECT true, v_preview.discount_inr, v_preview.referrer_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.bind_referral_code(p_code text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_code text := upper(NULLIF(trim(COALESCE(p_code, '')), ''));
  v_referrer uuid;
  v_existing uuid;
BEGIN
  IF v_user IS NULL OR v_code IS NULL THEN
    RETURN false;
  END IF;
  SELECT referred_by INTO v_existing FROM public.profiles WHERE id = v_user;
  IF v_existing IS NOT NULL THEN
    RETURN true;
  END IF;
  SELECT user_id INTO v_referrer FROM public.referral_codes WHERE code = v_code LIMIT 1;
  IF v_referrer IS NULL OR v_referrer = v_user THEN
    RETURN false;
  END IF;
  UPDATE public.profiles
  SET referred_by = v_referrer,
      referral_code_used = v_code
  WHERE id = v_user AND referred_by IS NULL;
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.preview_referral_discount(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_referral_discount(text, int) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.apply_referral_discount(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_referral_discount(text, int) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.bind_referral_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bind_referral_code(text) TO authenticated;

-- ─── refund request must belong to a SUCCESS txn of the student ────────
DROP POLICY IF EXISTS "student_insert_own_refunds" ON public.refund_requests;
CREATE POLICY "student_insert_own_refunds" ON public.refund_requests FOR INSERT
  TO authenticated WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = transaction_id
        AND t.user_id = auth.uid()
        AND t.status = 'SUCCESS'
    )
  );

-- ─── plan delete must not null subscriber plan_id ──────────────────────
CREATE OR REPLACE FUNCTION public.guard_plan_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_subscriptions WHERE plan_id = OLD.id) THEN
    RAISE EXCEPTION 'This plan is still referenced by subscriptions. Move those students first.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.transactions WHERE plan_id = OLD.id) THEN
    RAISE EXCEPTION 'This plan is still referenced by payments. Deactivate it instead of deleting.';
  END IF;
  RETURN OLD;
END;
$$;

-- ─── lifetime / undated paid grants stay until confirmed switch ────────
CREATE OR REPLACE FUNCTION public.switch_to_free_plan(p_plan_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_price integer;
  v_existing uuid;
  v_paid uuid;
  v_paid_expiry timestamptz;
  v_new_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT price_inr INTO v_price FROM subscription_plans WHERE id = p_plan_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan is not available' USING ERRCODE = 'P0002';
  END IF;
  IF v_price <> 0 THEN
    RAISE EXCEPTION 'Only free plans can be activated directly' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_existing
  FROM user_subscriptions
  WHERE user_id = v_user AND status = 'ACTIVE' AND plan_id = p_plan_id
  ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  SELECT us.id, us.expires_at INTO v_paid, v_paid_expiry
  FROM user_subscriptions us
  JOIN subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_user
    AND us.status = 'ACTIVE'
    AND sp.price_inr > 0
    AND (us.expires_at IS NULL OR us.expires_at > now())
  ORDER BY us.created_at DESC
  LIMIT 1;

  IF v_paid IS NOT NULL THEN
    -- Dated monthly/quarterly grants stay until the paid period ends.
    IF v_paid_expiry IS NOT NULL THEN
      UPDATE user_subscriptions SET cancel_at_period_end = true WHERE id = v_paid;
      RETURN v_paid;
    END IF;
    -- Lifetime / undated grants stay until this confirmed switch.
    UPDATE user_subscriptions
    SET status = 'CANCELLED', cancel_at_period_end = true
    WHERE id = v_paid;
  END IF;

  UPDATE user_subscriptions SET status = 'CANCELLED' WHERE user_id = v_user AND status = 'ACTIVE';
  INSERT INTO user_subscriptions (user_id, plan_id, status, started_at)
  VALUES (v_user, p_plan_id, 'ACTIVE', now())
  RETURNING id INTO v_new_id;
  RETURN v_new_id;
END;
$$;

-- ─── custom DPP product gate ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.build_custom_practice_test(
  p_chapter_ids integer[],
  p_difficulty text,
  p_count integer,
  p_title text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_mock_id uuid;
  v_question record;
  v_position integer := 1;
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_quota integer;
  v_used integer := 0;
  v_month timestamptz := date_trunc('month', timezone('UTC', now()));
  v_gate text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  v_gate := public.student_product_gate(v_user);
  IF v_gate IS NOT NULL THEN
    RAISE EXCEPTION '%', v_gate;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('student-bank-dpp-' || v_user::text));

  SELECT limits.bank_quota INTO v_quota
  FROM public.student_plan_dpp_limits(v_user) AS limits;

  IF v_quota IS NOT NULL THEN
    SELECT count(*)::integer INTO v_used
    FROM public.custom_practice_sets cps
    JOIN public.mock_tests mt ON mt.id = cps.mock_test_id
    WHERE cps.user_id = v_user
      AND cps.created_at >= v_month
      AND mt.kind = 'CUSTOM_TOPICS';
    IF coalesce(v_used, 0) >= v_quota THEN
      RAISE EXCEPTION 'Your plan allows % question-bank DPPs this month. Upgrade for a higher allowance.', v_quota
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_chapter_ids IS NULL OR cardinality(p_chapter_ids) < 1 OR cardinality(p_chapter_ids) > 30 THEN
    RAISE EXCEPTION 'Select between 1 and 30 chapters';
  END IF;
  IF p_difficulty IS NULL OR p_difficulty NOT IN ('ANY', 'EASY', 'MEDIUM', 'HARD') THEN
    RAISE EXCEPTION 'Invalid difficulty';
  END IF;
  IF p_count IS NULL OR p_count < 5 OR p_count > 50 THEN
    RAISE EXCEPTION 'Question count must be between 5 and 50';
  END IF;
  IF v_title IS NULL THEN
    v_title := 'DPP — ' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'DD Mon');
  END IF;
  IF char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'Title is too long';
  END IF;

  INSERT INTO public.mock_tests (
    title, category, mode, duration_min, total_marks, access, status, kind,
    owner_user_id, visibility, meta_json
  )
  VALUES (
    v_title, 'DPP', 'EXAM', p_count * 2, p_count * 4, 'FREE', 'PUBLISHED',
    'CUSTOM_TOPICS', v_user, 'PRIVATE',
    jsonb_build_object('chapter_ids', to_jsonb(p_chapter_ids), 'difficulty', p_difficulty, 'requested', p_count)
  )
  RETURNING id INTO v_mock_id;

  FOR v_question IN
    SELECT q.id
    FROM public.questions q
    WHERE q.chapter_id = ANY (p_chapter_ids)
      AND q.review_status = 'PUBLISHED'
      AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty)
    ORDER BY
      EXISTS (
        SELECT 1 FROM public.responses r
        JOIN public.attempts a ON a.id = r.attempt_id
        WHERE a.user_id = v_user AND r.question_id = q.id
      ),
      random()
    LIMIT p_count
  LOOP
    INSERT INTO public.mock_test_questions (mock_test_id, question_id, position, section)
    VALUES (v_mock_id, v_question.id, v_position, 'Practice');
    v_position := v_position + 1;
  END LOOP;

  IF v_position = 1 THEN
    DELETE FROM public.mock_tests WHERE id = v_mock_id;
    RAISE EXCEPTION 'No published questions match these chapters';
  END IF;

  UPDATE public.mock_tests
  SET total_marks = (v_position - 1) * 4,
      duration_min = greatest(10, (v_position - 1) * 2),
      meta_json = jsonb_build_object(
        'chapter_ids', to_jsonb(p_chapter_ids),
        'difficulty', p_difficulty,
        'requested', p_count,
        'delivered', v_position - 1
      )
  WHERE id = v_mock_id;

  INSERT INTO public.custom_practice_sets (user_id, mock_test_id, chapter_ids, difficulty, question_count)
  VALUES (v_user, v_mock_id, p_chapter_ids, p_difficulty, v_position - 1);

  RETURN v_mock_id;
END;
$$;

-- ─── study plan is Elite; mastery/progress stay behind paid gate ───────
DROP POLICY IF EXISTS "select_own_study_plan_completions" ON public.study_plan_completions;
CREATE POLICY "select_own_study_plan_completions"
  ON public.study_plan_completions FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.has_active_elite_plan(auth.uid()));

DROP POLICY IF EXISTS "insert_own_study_plan_completions" ON public.study_plan_completions;
CREATE POLICY "insert_own_study_plan_completions"
  ON public.study_plan_completions FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.has_active_elite_plan(auth.uid()));

DROP POLICY IF EXISTS "delete_own_study_plan_completions" ON public.study_plan_completions;
CREATE POLICY "delete_own_study_plan_completions"
  ON public.study_plan_completions FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.has_active_elite_plan(auth.uid()));

DROP POLICY IF EXISTS "select_own_mastery" ON public.mastery_scores;
CREATE POLICY "select_own_mastery" ON public.mastery_scores
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR (
      auth.uid() = user_id
      AND public.student_product_gate(auth.uid()) IS NULL
      AND public.has_active_paid_plan(auth.uid())
    )
  );

-- ─── follow-up threads and staff alert ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.student_ticket_follow_up(p_inquiry_id uuid, p_message text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.support_inquiries%ROWTYPE;
  v_staff uuid;
  v_text text := trim(coalesce(p_message, ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO v_row FROM public.support_inquiries WHERE id = p_inquiry_id FOR UPDATE;
  IF NOT FOUND OR v_row.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Ticket not found';
  END IF;
  IF length(v_text) < 5 THEN
    RAISE EXCEPTION 'Write a follow-up of at least 5 characters';
  END IF;
  UPDATE public.support_inquiries
  SET follow_up = CASE
        WHEN follow_up IS NULL OR btrim(follow_up) = '' THEN v_text
        ELSE follow_up || E'\n\n' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') || E'\n' || v_text
      END,
      follow_up_at = now(),
      status = CASE WHEN status = 'RESOLVED' THEN 'IN_PROGRESS' ELSE status END,
      updated_at = now()
  WHERE id = p_inquiry_id;

  SELECT id INTO v_staff FROM public.profiles WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1;
  IF v_staff IS NOT NULL THEN
    INSERT INTO public.notification_log (user_id, type, title, body)
    VALUES (v_staff, 'SUPPORT_INQUIRY', 'Student follow-up on a ticket', left(v_text, 500));
  END IF;
END;
$$;

-- ─── honest plan and FAQ copy ──────────────────────────────────────────
UPDATE public.subscription_plans
SET features_json = '["Daily practice set","5 question-bank DPPs each month","Chapter practice within the monthly DPP allowance","Free mock tests","2 AI DPPs each month"]'::jsonb,
    description = 'Daily practice, 5 question-bank DPPs each month, and free mocks.',
    mock_quota = NULL
WHERE slug = 'free' OR price_inr = 0;

UPDATE public.subscription_plans
SET features_json = '["Everything in Free","30 question-bank DPPs each month","Premium mock tests","Full performance analytics","Rank predictor and revision vault","Previous-year paper downloads","15 AI DPPs each month"]'::jsonb,
    mock_quota = NULL
WHERE slug = 'pro';

UPDATE public.subscription_plans
SET features_json = '["Everything in Pro","Unlimited question-bank DPPs","40 AI DPPs each month","Personalised study plan","Priority support"]'::jsonb,
    mock_quota = NULL
WHERE slug = 'elite';

UPDATE public.faqs
SET answer = 'Published previous-year papers appear here after an admin publishes them. Viewing a published paper stays open. Downloading the PDF is available on paid plans.'
WHERE answer ILIKE '%42-year%' OR answer ILIKE '%42 years%';

UPDATE public.faqs
SET answer = replace(answer, 'unlimited mock tests', 'published mock tests')
WHERE answer ILIKE '%unlimited mock tests%';

UPDATE public.faqs
SET answer = replace(answer, '3 mock tests', 'published free mock tests')
WHERE answer ILIKE '%3 mock tests%';

UPDATE public.faqs
SET answer = replace(answer, '1 mock tests', 'published free mock tests')
WHERE answer ILIKE '%1 mock tests%';

UPDATE public.faqs
SET answer = replace(answer, '1 mock test', 'published free mock tests')
WHERE answer ILIKE '%1 mock test%';

GRANT EXECUTE ON FUNCTION public.switch_to_free_plan(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.student_ticket_follow_up(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.build_custom_practice_test(integer[], text, integer, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
