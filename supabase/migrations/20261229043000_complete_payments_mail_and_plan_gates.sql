-- Finish payment, mail, and plan-gate workflows that still fail after the last deploy.
-- Idempotent: safe to re-run.

-- ─── catch-up columns used by quotas and Elite support ─────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'subscription_plans' AND column_name = 'bank_dpp_monthly_quota'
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
WHERE slug = 'elite' AND bank_dpp_monthly_quota IS NOT NULL;

UPDATE public.subscription_plans
SET features_json = '["Daily practice set","5 question-bank DPPs each month","Chapter practice within the monthly DPP allowance","Free mock tests","2 AI DPPs each month","Chapter mastery tracking"]'::jsonb,
    description = 'Daily practice, 5 question-bank DPPs each month, and free mocks.',
    mock_quota = NULL
WHERE slug = 'free' OR price_inr = 0;

UPDATE public.subscription_plans
SET features_json = '["Everything in Free","30 question-bank DPPs each month","Premium mock tests","Full performance analytics","Full progress trends","Rank predictor and revision vault","Previous-year paper downloads","15 AI DPPs each month"]'::jsonb,
    mock_quota = NULL
WHERE slug = 'pro';

UPDATE public.subscription_plans
SET features_json = '["Everything in Pro","Unlimited question-bank DPPs","40 AI DPPs each month","Personalised study plan","Priority support"]'::jsonb,
    mock_quota = NULL
WHERE slug = 'elite';

ALTER TABLE public.support_inquiries
  ADD COLUMN IF NOT EXISTS priority boolean NOT NULL DEFAULT false;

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
DROP TRIGGER IF EXISTS trg_support_inquiries_elite_priority ON public.support_inquiries;
CREATE TRIGGER trg_support_inquiries_elite_priority
  BEFORE INSERT ON public.support_inquiries
  FOR EACH ROW
  EXECUTE FUNCTION public.mark_elite_ticket_priority();

-- ─── basic mastery stays readable by the student who owns it ───────────
DROP POLICY IF EXISTS "select_own_mastery" ON public.mastery_scores;
CREATE POLICY "select_own_mastery" ON public.mastery_scores
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR (
      auth.uid() = user_id
      AND public.student_product_gate(auth.uid()) IS NULL
    )
  );

-- ─── referral preview must see another student's code without exposing it ─
CREATE OR REPLACE FUNCTION public.preview_referral_discount(p_code text, p_amount int)
RETURNS TABLE(valid boolean, discount_inr int, referrer_user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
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
  SELECT * INTO v_referral FROM public.referral_codes WHERE code = upper(trim(p_code));
  IF NOT FOUND OR v_referral.user_id = auth.uid() THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.transactions
    WHERE user_id = auth.uid() AND status = 'SUCCESS' AND amount_inr > 0
  ) THEN
    RETURN QUERY SELECT false, 0, NULL::uuid;
    RETURN;
  END IF;
  v_discount := LEAST(GREATEST(p_amount, 0), ROUND(GREATEST(p_amount, 0) * 0.20));
  RETURN QUERY SELECT true, v_discount, v_referral.user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_referral_discount(p_code text, p_amount int)
RETURNS TABLE(valid boolean, discount_inr int, referrer_user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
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
REVOKE EXECUTE ON FUNCTION public.apply_referral_discount(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_referral_discount(text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_referral_discount(text, int) TO authenticated;

-- ─── staff can close abandoned checkouts after ledger writes were revoked ─
CREATE OR REPLACE FUNCTION public.admin_set_transaction_status(
  p_transaction_id uuid,
  p_status text,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text := upper(trim(COALESCE(p_status, '')));
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF v_status NOT IN ('FAILED', 'PENDING') THEN
    RAISE EXCEPTION 'Only FAILED or PENDING can be set from the ledger';
  END IF;
  UPDATE public.transactions
  SET status = v_status,
      failure_reason = CASE
        WHEN v_status = 'FAILED' THEN COALESCE(NULLIF(trim(p_reason), ''), 'Marked as failed by admin')
        ELSE NULL
      END
  WHERE id = p_transaction_id
    AND status IN ('PENDING', 'FAILED');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a pending or failed checkout can be updated this way';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_transaction_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_transaction_status(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.expire_abandoned_checkouts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  UPDATE public.transactions
  SET status = 'FAILED',
      failure_reason = COALESCE(failure_reason, 'Checkout expired before payment was captured')
  WHERE status = 'PENDING'
    AND razorpay_payment_id IS NULL
    AND created_at < now() - interval '45 minutes';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_abandoned_checkouts() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.expire_abandoned_checkouts() TO service_role;
  END IF;
END $$;

-- ─── mail settings stored beside Razorpay, never returned to the browser ─
CREATE OR REPLACE FUNCTION public.admin_mail_settings_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'resend_key_set', EXISTS (
      SELECT 1 FROM public.integration_secrets
      WHERE key = 'resend_api_key' AND length(value) > 0
    ),
    'from_email', COALESCE((
      SELECT value FROM public.integration_secrets WHERE key = 'resend_from_email'
    ), 'Mock Ninja <noreply@mockninja.in>')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_mail_settings(
  p_resend_api_key text,
  p_from_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text := btrim(COALESCE(p_resend_api_key, ''));
  v_from text := btrim(COALESCE(p_from_email, ''));
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF v_key <> '' AND (length(v_key) < 8 OR length(v_key) > 200 OR v_key ~ '\s') THEN
    RAISE EXCEPTION 'Resend API key is not valid';
  END IF;
  IF v_from <> '' AND (length(v_from) < 5 OR length(v_from) > 200) THEN
    RAISE EXCEPTION 'From address is not valid';
  END IF;
  IF v_key <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('resend_api_key', v_key, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;
  IF v_from <> '' THEN
    INSERT INTO public.integration_secrets (key, value, updated_at, updated_by)
    VALUES ('resend_from_email', v_from, now(), auth.uid())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  END IF;
  RETURN public.admin_mail_settings_status();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_mail_settings_status() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_save_mail_settings(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mail_settings_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_mail_settings(text, text) TO authenticated;

-- ─── billing mail is transactional; function templates can replace a pending row ─
CREATE OR REPLACE FUNCTION public.enqueue_notification_mail()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_nudges boolean;
  v_role text;
  v_kind text;
  v_token text;
  v_site text := 'https://mockninja.in';
  v_subject text;
  v_body text;
  v_pref boolean := true;
  v_cta text;
BEGIN
  IF NEW.type IN ('SUPPORT_REPLY', 'GUARDIAN_CONSENT', 'GUARDIAN_DECLINED') THEN
    RETURN NEW;
  END IF;

  SELECT email, email_nudges, role,
         CASE
           WHEN NEW.type IN ('DAILY_PRACTICE') THEN COALESCE(notif_mock_reminders, true)
           WHEN NEW.type IN ('INACTIVE_2D', 'INACTIVE_3D') THEN COALESCE(notif_streak_alerts, true)
           WHEN NEW.type LIKE 'LEADERBOARD%' THEN COALESCE(notif_leaderboard_updates, true)
           WHEN NEW.type IN ('NEW_TEST', 'NEW_MOCK') THEN COALESCE(notif_new_tests, true)
           ELSE true
         END
    INTO v_email, v_nudges, v_role, v_pref
  FROM public.profiles
  WHERE id = NEW.user_id;

  IF v_email IS NULL OR length(trim(v_email)) = 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.type = 'SUPPORT_INQUIRY' AND v_role = 'ADMIN' THEN
    RETURN NEW;
  END IF;
  IF v_pref = false THEN
    RETURN NEW;
  END IF;

  v_kind := CASE
    WHEN NEW.type IN ('INACTIVE_2D', 'INACTIVE_3D', 'DAILY_PRACTICE') THEN 'engagement'
    ELSE 'transactional'
  END;
  IF v_kind = 'engagement' AND coalesce(v_nudges, false) = false THEN
    RETURN NEW;
  END IF;

  v_token := public.ensure_mail_unsubscribe_token(NEW.user_id);
  v_subject := coalesce(nullif(NEW.title, ''), replace(NEW.type, '_', ' '));
  v_body := coalesce(nullif(NEW.body, ''), nullif(NEW.message, ''), v_subject);
  v_cta := CASE
    WHEN NEW.type LIKE 'PAYMENT%' OR NEW.type LIKE 'PLAN_%' OR NEW.type LIKE 'REFUND%' OR NEW.type = 'AMOUNT_MISMATCH'
      THEN v_site || '/billing'
    ELSE v_site || '/notifications'
  END;

  INSERT INTO public.mail_outbox (
    idempotency_key, user_id, notification_log_id, to_email, from_kind,
    subject, html, template_key, kind, status
  ) VALUES (
    'notif:' || NEW.id::text,
    NEW.user_id,
    NEW.id,
    trim(v_email),
    CASE
      WHEN NEW.type LIKE 'SUPPORT%' THEN 'support'
      WHEN NEW.type LIKE 'PAYMENT%' OR NEW.type LIKE 'PLAN_%' OR NEW.type LIKE 'REFUND%' THEN 'billing'
      ELSE 'product'
    END,
    v_subject,
    '<div style="font-family:sans-serif;max-width:600px;margin:0 auto">'
      || '<h2 style="color:#1e3a5f;">' || replace(replace(replace(v_subject, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</h2>'
      || '<p style="white-space:pre-wrap;">' || replace(replace(replace(v_body, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</p>'
      || '<p><a href="' || v_cta || '">Open Mock Ninja</a></p>'
      || CASE WHEN v_kind = 'engagement' THEN
           '<p style="color:#666;font-size:12px;"><a href="' || v_site || '/unsubscribe?token=' || v_token || '">Stop engagement emails</a></p>'
         ELSE '' END
      || '</div>',
    NEW.type,
    v_kind,
    'pending'
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sweep_mail_events()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expired integer := 0;
  v_abandoned integer := 0;
BEGIN
  v_abandoned := public.expire_abandoned_checkouts();

  UPDATE public.user_subscriptions
  SET status = 'EXPIRED'
  WHERE status = 'ACTIVE'
    AND expires_at IS NOT NULL
    AND expires_at <= now();
  GET DIAGNOSTICS v_expired = ROW_COUNT;

  INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at)
  SELECT p.id, free_plan.id, 'ACTIVE', now()
  FROM public.profiles p
  CROSS JOIN LATERAL (
    SELECT id FROM public.subscription_plans WHERE slug = 'free' LIMIT 1
  ) free_plan
  WHERE p.role = 'STUDENT'
    AND NOT EXISTS (
      SELECT 1 FROM public.user_subscriptions us
      WHERE us.user_id = p.id AND us.status = 'ACTIVE'
    );

  -- Keep the previous sweep body by calling the existing implementation if present.
  -- Recreate the notification inserts that the earlier sweep owned.
  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT us.user_id,
         'PLAN_EXPIRING',
         'Your plan ends soon',
         'Your paid plan ends on ' || to_char(us.expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') || '. Renew from Billing to keep paid features.'
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.status = 'ACTIVE'
    AND sp.price_inr > 0
    AND us.expires_at IS NOT NULL
    AND us.expires_at > now()
    AND us.expires_at <= now() + interval '7 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = us.user_id
        AND n.type = 'PLAN_EXPIRING'
        AND n.created_at > now() - interval '2 days'
    );

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT us.user_id,
         'PLAN_EXPIRED',
         'Your paid plan has ended',
         'Paid features are paused. Renew from Billing whenever you want them back. Free practice stays available.'
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.status = 'EXPIRED'
    AND sp.price_inr > 0
    AND us.expires_at IS NOT NULL
    AND us.expires_at > now() - interval '2 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.user_subscriptions active
      JOIN public.subscription_plans paid ON paid.id = active.plan_id
      WHERE active.user_id = us.user_id
        AND active.status = 'ACTIVE'
        AND paid.price_inr > 0
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = us.user_id
        AND n.type = 'PLAN_EXPIRED'
        AND n.created_at > now() - interval '2 days'
    );

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT p.id,
         CASE WHEN p.last_active_at < now() - interval '3 days' THEN 'INACTIVE_3D' ELSE 'INACTIVE_2D' END,
         'Your practice streak is waiting',
         'A short daily practice set is ready when you are. Open Mock Ninja to continue.'
  FROM public.profiles p
  WHERE p.role = 'STUDENT'
    AND coalesce(p.email_nudges, false) = true
    AND p.last_active_at IS NOT NULL
    AND p.last_active_at < now() - interval '2 days'
    AND p.last_active_at > now() - interval '14 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = p.id
        AND n.type IN ('INACTIVE_2D', 'INACTIVE_3D')
        AND n.created_at > now() - interval '2 days'
    );

  INSERT INTO public.notification_log (user_id, type, title, body)
  SELECT p.id,
         'DAILY_PRACTICE',
         'Today’s practice set is ready',
         'A short daily practice set is waiting. Open Mock Ninja and finish it before the day ends.'
  FROM public.profiles p
  WHERE p.role = 'STUDENT'
    AND coalesce(p.email_nudges, false) = true
    AND coalesce(p.notif_mock_reminders, true) = true
    AND p.last_active_at IS NOT NULL
    AND p.last_active_at > now() - interval '14 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.user_id = p.id
        AND a.status = 'SUBMITTED'
        AND a.submitted_at IS NOT NULL
        AND (a.submitted_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.notification_log n
      WHERE n.user_id = p.id
        AND n.type = 'DAILY_PRACTICE'
        AND (n.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
    );

  RETURN jsonb_build_object(
    'expired_plans', v_expired,
    'abandoned_checkouts', v_abandoned
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sweep_mail_events() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.sweep_mail_events() TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
