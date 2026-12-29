-- Complete remaining product workflows: recovery-safe onboarding gates,
-- referral/promo honesty, exam clock, mock positions, refunds, deletion
-- audit, and staff operations. Idempotent.

-- ─── columns ───────────────────────────────────────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS guardian_declined_at timestamptz,
  ADD COLUMN IF NOT EXISTS status text;

ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS clock_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS integrity_outcome text,
  ADD COLUMN IF NOT EXISTS integrity_note text;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS referral_code text,
  ADD COLUMN IF NOT EXISTS discrepancy_note text,
  ADD COLUMN IF NOT EXISTS referral_counted boolean NOT NULL DEFAULT false;

ALTER TABLE public.support_inquiries
  ADD COLUMN IF NOT EXISTS follow_up text,
  ADD COLUMN IF NOT EXISTS follow_up_at timestamptz,
  ADD COLUMN IF NOT EXISTS priority boolean NOT NULL DEFAULT false;

-- deletion_requests must keep COMPLETED rows after the user row is gone
ALTER TABLE public.deletion_requests ALTER COLUMN user_id DROP NOT NULL;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.deletion_requests'::regclass
      AND contype = 'f'
      AND pg_get_constraintdef(oid) ILIKE '%user_id%'
  LOOP
    EXECUTE format('ALTER TABLE public.deletion_requests DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.deletion_requests
  ADD CONSTRAINT deletion_requests_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Expand transaction statuses for amount mismatches
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.transactions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.transactions DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_status_check
  CHECK (status IN ('PENDING','SUCCESS','FAILED','REFUNDED','REFUND_PENDING','AMOUNT_MISMATCH'));

-- Notification types used by new workflows
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.notification_log'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%type%'
  LOOP
    EXECUTE format('ALTER TABLE public.notification_log DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.notification_log
  ADD CONSTRAINT notification_log_type_check
  CHECK (type IN (
    'INACTIVE_2D','INACTIVE_3D','GUARDIAN_CONSENT','GUARDIAN_DECLINED','UNSUBSCRIBE',
    'SUPPORT_INQUIRY','SUPPORT_REPLY','PAYMENT_SUCCESS','PAYMENT_FAILED',
    'PLAN_RENEWED','PLAN_UPGRADED','PLAN_EXPIRING','PLAN_EXPIRED',
    'REFUND_APPROVED','REFUND_REJECTED','DAILY_PRACTICE','AMOUNT_MISMATCH','QUESTION_REPORT'
  )) NOT VALID;

-- ─── profile guards ────────────────────────────────────────────────────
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

-- ─── new users: referred_by + free subscription ─────────────────────────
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

INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at)
SELECT p.id, sp.id, 'ACTIVE', now()
FROM public.profiles p
JOIN public.subscription_plans sp ON sp.slug = 'free'
WHERE p.role <> 'ADMIN'
  AND NOT EXISTS (
    SELECT 1 FROM public.user_subscriptions us
    WHERE us.user_id = p.id AND us.status = 'ACTIVE'
  );

-- ─── product gate for minors / incomplete onboarding ────────────────────
CREATE OR REPLACE FUNCTION public.student_product_gate(p_user uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
BEGIN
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
  IF (EXTRACT(YEAR FROM now())::int - v_profile.birth_year) < 18
     AND v_profile.guardian_consent_at IS NULL THEN
    RETURN 'A parent or guardian must approve this account first.';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_product_gate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_product_gate(uuid) TO authenticated, service_role;

-- ─── promo: count only SUCCESS ─────────────────────────────────────────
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
BEGIN
  SELECT * INTO v_code FROM promo_codes WHERE UPPER(code) = UPPER(p_code) AND is_active = true LIMIT 1;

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

  IF v_code.max_uses IS NOT NULL AND v_code.used_count >= v_code.max_uses THEN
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
    WHERE promo_code_id = v_code.id AND user_id = auth.uid() AND status = 'SUCCESS';
  IF v_count >= v_code.max_uses_per_user THEN
    RETURN QUERY SELECT false, 0, p_amount, 'You have already used this promo code the maximum number of times', NULL::uuid;
    RETURN;
  END IF;

  RETURN QUERY SELECT true, v_discount, p_amount - v_discount, 'Promo code applied successfully', v_code.id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_promo_code(text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_promo_code(text, text, int) TO authenticated;

-- ─── referral: first paid checkout only; count on SUCCESS ───────────────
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
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;

  IF v_referral.user_id = auth.uid() THEN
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

REVOKE EXECUTE ON FUNCTION public.preview_referral_discount(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_referral_discount(text, int) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.apply_referral_discount(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_referral_discount(text, int) TO authenticated;

CREATE OR REPLACE FUNCTION public.count_referral_on_success()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'SUCCESS' AND OLD.status IS DISTINCT FROM 'SUCCESS'
     AND NEW.referral_code IS NOT NULL AND NEW.referral_counted IS NOT TRUE THEN
    UPDATE public.referral_codes
    SET times_used = times_used + 1
    WHERE code = upper(NEW.referral_code);
    NEW.referral_counted := true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transactions_count_referral_on_success ON public.transactions;
CREATE TRIGGER transactions_count_referral_on_success
  BEFORE UPDATE ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.count_referral_on_success();

REVOKE EXECUTE ON FUNCTION public.count_referral_on_success() FROM PUBLIC, anon;

-- ─── mock question positions ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rewrite_mock_question_positions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mock uuid := COALESCE(OLD.mock_test_id, NEW.mock_test_id);
BEGIN
  WITH ordered AS (
    SELECT question_id, row_number() OVER (ORDER BY position, question_id) AS new_pos
    FROM public.mock_test_questions
    WHERE mock_test_id = v_mock
  )
  UPDATE public.mock_test_questions mtq
  SET position = ordered.new_pos
  FROM ordered
  WHERE mtq.mock_test_id = v_mock
    AND mtq.question_id = ordered.question_id
    AND mtq.position IS DISTINCT FROM ordered.new_pos;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS mock_test_questions_rewrite_positions ON public.mock_test_questions;
CREATE TRIGGER mock_test_questions_rewrite_positions
  AFTER DELETE ON public.mock_test_questions
  FOR EACH ROW
  EXECUTE FUNCTION public.rewrite_mock_question_positions();

CREATE OR REPLACE FUNCTION public.next_mock_question_position(p_mock_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(MAX(position), 0) + 1
  FROM public.mock_test_questions
  WHERE mock_test_id = p_mock_id;
$$;

REVOKE EXECUTE ON FUNCTION public.next_mock_question_position(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_mock_question_position(uuid) TO authenticated;

-- ─── refunds ───────────────────────────────────────────────────────────
UPDATE public.refund_requests r
SET status = 'REJECTED',
    admin_note = COALESCE(r.admin_note, 'Duplicate open refund request closed automatically')
WHERE r.status = 'OPEN'
  AND EXISTS (
    SELECT 1 FROM public.refund_requests o
    WHERE o.transaction_id = r.transaction_id AND o.status = 'OPEN'
      AND (o.created_at, o.id) < (r.created_at, r.id)
  );

CREATE UNIQUE INDEX IF NOT EXISTS refund_requests_one_open_per_txn
  ON public.refund_requests (transaction_id)
  WHERE status = 'OPEN';

CREATE OR REPLACE FUNCTION public.mark_refund_pending()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.transactions
  SET status = 'REFUND_PENDING'
  WHERE id = NEW.transaction_id
    AND status = 'SUCCESS';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS refund_requests_mark_pending ON public.refund_requests;
CREATE TRIGGER refund_requests_mark_pending
  AFTER INSERT ON public.refund_requests
  FOR EACH ROW
  WHEN (NEW.status = 'OPEN')
  EXECUTE FUNCTION public.mark_refund_pending();

CREATE OR REPLACE FUNCTION public.reject_refund_restores_success()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'REJECTED' AND OLD.status = 'OPEN' THEN
    UPDATE public.transactions
    SET status = 'SUCCESS'
    WHERE id = NEW.transaction_id
      AND status = 'REFUND_PENDING';
    IF NEW.user_id IS NOT NULL THEN
      INSERT INTO public.notification_log (user_id, type, title, body)
      VALUES (
        NEW.user_id,
        'REFUND_REJECTED',
        'Refund request declined',
        coalesce(NEW.admin_note, 'Your refund request was reviewed and declined. Paid access for this payment is unchanged.')
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS refund_requests_reject ON public.refund_requests;
CREATE TRIGGER refund_requests_reject
  AFTER UPDATE ON public.refund_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_refund_restores_success();

-- ─── plan delete guard ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_plan_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_subscriptions
    WHERE plan_id = OLD.id AND status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'This plan still has active subscribers. Move or expire those subscriptions first.';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS subscription_plans_guard_delete ON public.subscription_plans;
CREATE TRIGGER subscription_plans_guard_delete
  BEFORE DELETE ON public.subscription_plans
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_plan_delete();

-- ─── deletion completion stamp ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.preserve_deletion_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.deletion_requests
  SET status = CASE WHEN status IN ('REQUESTED', 'SCHEDULED') THEN 'COMPLETED' ELSE status END,
      completed_at = COALESCE(completed_at, now())
  WHERE user_id = OLD.id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS profiles_preserve_deletion_request ON public.profiles;
CREATE TRIGGER profiles_preserve_deletion_request
  BEFORE DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.preserve_deletion_request();

-- ─── guardian decline notifies the student ─────────────────────────────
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
  UPDATE public.guardian_consent_tokens
  SET declined_at = now()
  WHERE id = v_row.id;
  UPDATE public.profiles
  SET guardian_declined_at = now()
  WHERE id = v_row.user_id;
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

  UPDATE public.guardian_consent_tokens
  SET used_at = now()
  WHERE id = v_row.id;

  INSERT INTO public.consent_events (user_id, type, meta)
  VALUES (v_row.user_id, 'GUARDIAN_GRANTED', jsonb_build_object('guardian_email', v_row.guardian_email));

  INSERT INTO public.notification_log (user_id, type, title, body)
  VALUES (v_row.user_id, 'GUARDIAN_CONSENT', 'Guardian consent approved', 'Your parent or guardian approved this account.');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_override_guardian_consent(
  p_user_id uuid,
  p_approve boolean,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF p_approve THEN
    UPDATE public.profiles
    SET guardian_consent_at = now(),
        guardian_declined_at = NULL
    WHERE id = p_user_id;
    INSERT INTO public.notification_log (user_id, type, title, body)
    VALUES (
      p_user_id,
      'GUARDIAN_CONSENT',
      'Guardian approval recorded by staff',
      coalesce(p_note, 'Staff recorded guardian approval after the email could not be completed.')
    );
  ELSE
    UPDATE public.profiles
    SET guardian_consent_at = NULL,
        guardian_declined_at = now()
    WHERE id = p_user_id;
    INSERT INTO public.notification_log (user_id, type, title, body)
    VALUES (
      p_user_id,
      'GUARDIAN_DECLINED',
      'Guardian approval declined by staff',
      coalesce(p_note, 'Staff recorded that guardian approval was declined.')
    );
  END IF;
  INSERT INTO public.audit_log (actor_id, action, target, after_value)
  VALUES (
    auth.uid(),
    CASE WHEN p_approve THEN 'GUARDIAN_APPROVED_OVERRIDE' ELSE 'GUARDIAN_DECLINED_OVERRIDE' END,
    p_user_id::text,
    jsonb_build_object('note', p_note)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_override_guardian_consent(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_override_guardian_consent(uuid, boolean, text) TO authenticated;

-- ─── student ticket follow-up ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.student_ticket_follow_up(p_inquiry_id uuid, p_message text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.support_inquiries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO v_row FROM public.support_inquiries WHERE id = p_inquiry_id FOR UPDATE;
  IF NOT FOUND OR v_row.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Ticket not found';
  END IF;
  IF length(trim(coalesce(p_message, ''))) < 5 THEN
    RAISE EXCEPTION 'Write a follow-up of at least 5 characters';
  END IF;
  UPDATE public.support_inquiries
  SET follow_up = trim(p_message),
      follow_up_at = now(),
      status = CASE WHEN status = 'RESOLVED' THEN 'IN_PROGRESS' ELSE status END,
      updated_at = now()
  WHERE id = p_inquiry_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_ticket_follow_up(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_ticket_follow_up(uuid, text) TO authenticated;

GRANT UPDATE (follow_up, follow_up_at) ON public.support_inquiries TO authenticated;

-- ─── integrity outcome ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_set_integrity_outcome(
  p_attempt_id uuid,
  p_outcome text,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF p_outcome NOT IN ('NOTE', 'INVALIDATED', 'PENALTY') THEN
    RAISE EXCEPTION 'Unknown integrity outcome';
  END IF;
  UPDATE public.attempts
  SET integrity_outcome = p_outcome,
      integrity_note = p_note
  WHERE id = p_attempt_id;
  IF p_outcome = 'INVALIDATED' THEN
    UPDATE public.attempts
    SET score = 0
    WHERE id = p_attempt_id AND status = 'SUBMITTED';
  END IF;
  INSERT INTO public.audit_log (actor_id, action, target, after_value)
  VALUES (
    auth.uid(),
    'INTEGRITY_OUTCOME',
    p_attempt_id::text,
    jsonb_build_object('outcome', p_outcome, 'note', p_note)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_integrity_outcome(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_integrity_outcome(uuid, text, text) TO authenticated;

-- Reorder mock questions
CREATE OR REPLACE FUNCTION public.admin_reorder_mock_questions(p_mock_id uuid, p_question_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  i integer;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF p_question_ids IS NULL OR array_length(p_question_ids, 1) IS NULL THEN
    RETURN;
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

-- Elite helper
CREATE OR REPLACE FUNCTION public.has_active_elite_plan(p_user uuid)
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
      AND (us.expires_at IS NULL OR us.expires_at > now())
      AND (sp.slug = 'elite' OR lower(sp.name) LIKE '%elite%')
  );
$$;

REVOKE EXECUTE ON FUNCTION public.has_active_elite_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_elite_plan(uuid) TO authenticated;

-- Honest Elite copy: no unreleased early-access product
UPDATE public.subscription_plans
SET features_json = '["Everything in Pro","Unlimited question-bank DPPs","40 AI DPPs each month","Personalised study plan","Priority support"]'::jsonb
WHERE slug = 'elite';

CREATE OR REPLACE FUNCTION public.mark_elite_ticket_priority()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.user_id IS NOT NULL AND public.has_active_elite_plan(NEW.user_id) THEN
    NEW.priority := true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS support_inquiries_elite_priority ON public.support_inquiries;
CREATE TRIGGER support_inquiries_elite_priority
  BEFORE INSERT ON public.support_inquiries
  FOR EACH ROW
  EXECUTE FUNCTION public.mark_elite_ticket_priority();

GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT UPDATE (birth_year, entry_source, referral_code_used, guardian_email) ON public.profiles TO authenticated;

-- Featured tests on the public homepage are STANDARD public mocks only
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
    mt.id,
    mt.title,
    mt.category,
    mt.duration_min,
    mt.total_marks,
    mt.access,
    mt.mode,
    mt.kind,
    (SELECT count(*) FROM public.mock_test_questions mtq WHERE mtq.mock_test_id = mt.id) AS question_count,
    COALESCE((mt.meta_json->>'is_featured')::boolean, false) AS is_featured,
    COALESCE((mt.meta_json->>'featured_order')::int, 0) AS featured_order
  FROM public.mock_tests mt
  WHERE mt.status = 'PUBLISHED'
    AND mt.visibility = 'PUBLIC'
    AND mt.kind = 'STANDARD'
  ORDER BY is_featured DESC, featured_order ASC, mt.created_at DESC
  LIMIT p_limit;
$$;
GRANT EXECUTE ON FUNCTION public.public_featured_tests(int) TO anon, authenticated;

-- Close the question-report loop: persist the admin note and notify the student.
CREATE OR REPLACE FUNCTION public.update_question_report(
  p_report_id uuid,
  p_status text,
  p_admin_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_note text;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF p_status NOT IN ('OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;

  v_note := NULLIF(trim(coalesce(p_admin_note, '')), '');

  UPDATE public.question_reports
  SET
    status = p_status,
    admin_note = v_note,
    resolved_by = CASE WHEN p_status IN ('RESOLVED', 'DISMISSED') THEN auth.uid() ELSE NULL END,
    resolved_at = CASE WHEN p_status IN ('RESOLVED', 'DISMISSED') THEN now() ELSE NULL END,
    updated_at = now()
  WHERE id = p_report_id
  RETURNING user_id INTO v_user_id;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Report not found';
  END IF;

  INSERT INTO public.notification_log (user_id, type, title, body)
  VALUES (
    v_user_id,
    'QUESTION_REPORT',
    'Question report update',
    COALESCE(v_note, 'Your question report is now ' || replace(p_status, '_', ' ') || '.')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_question_report(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_question_report(uuid, text, text) TO authenticated;
