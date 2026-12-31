-- Atomic payment activation, ledger timestamps, and one-time renewal reminders.
-- Does not store or invent Razorpay credentials.

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS taxable_inr integer,
  ADD COLUMN IF NOT EXISTS gst_inr integer;

UPDATE public.transactions
SET taxable_inr = GREATEST(0, COALESCE(original_amount_inr, 0) - COALESCE(discount_inr, 0) - COALESCE(referral_discount_inr, 0)),
    gst_inr = GREATEST(0, COALESCE(amount_inr, 0) - GREATEST(0, COALESCE(original_amount_inr, 0) - COALESCE(discount_inr, 0) - COALESCE(referral_discount_inr, 0)))
WHERE taxable_inr IS NULL OR gst_inr IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.transactions
    WHERE razorpay_order_id IS NOT NULL
    GROUP BY razorpay_order_id
    HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_razorpay_order_id_unique
      ON public.transactions (razorpay_order_id)
      WHERE razorpay_order_id IS NOT NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.transactions
    WHERE razorpay_payment_id IS NOT NULL
    GROUP BY razorpay_payment_id
    HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_razorpay_payment_id_unique
      ON public.transactions (razorpay_payment_id)
      WHERE razorpay_payment_id IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transactions_user_created
  ON public.transactions (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.transactions_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.user_id IS NULL AND TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Transaction user_id is required';
  END IF;
  IF TG_OP = 'INSERT' AND (NEW.invoice_number IS NULL OR length(trim(NEW.invoice_number)) = 0) THEN
    RAISE EXCEPTION 'Transaction invoice_number is required';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transactions_touch_updated_at ON public.transactions;
CREATE TRIGGER trg_transactions_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.transactions_touch_updated_at();

CREATE OR REPLACE FUNCTION public.activate_paid_transaction(
  p_transaction_id uuid,
  p_payment_id text,
  p_signature text DEFAULT '',
  p_method text DEFAULT 'RAZORPAY'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_txn public.transactions%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_current record;
  v_current_price integer := 0;
  v_now timestamptz := now();
  v_duration interval;
  v_expires timestamptz;
  v_same boolean := false;
  v_upgrading boolean := false;
  v_claimed boolean := false;
  v_event text := 'PAYMENT_SUCCESS';
  v_method text := upper(COALESCE(NULLIF(trim(p_method), ''), 'RAZORPAY'));
BEGIN
  IF p_transaction_id IS NULL OR NULLIF(trim(p_payment_id), '') IS NULL THEN
    RAISE EXCEPTION 'Transaction and payment id are required';
  END IF;

  SELECT * INTO v_txn
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;
  IF v_txn.user_id IS NULL THEN
    RAISE EXCEPTION 'Transaction is missing user_id';
  END IF;
  IF v_txn.status = 'AMOUNT_MISMATCH' THEN
    RETURN jsonb_build_object('activated', false, 'status', v_txn.status, 'reason', 'amount_mismatch');
  END IF;
  IF v_txn.status IN ('REFUNDED', 'REFUND_PENDING') THEN
    RETURN jsonb_build_object('activated', false, 'status', v_txn.status, 'reason', 'refunded');
  END IF;

  IF v_txn.status = 'SUCCESS' THEN
    IF EXISTS (
      SELECT 1 FROM public.user_subscriptions
      WHERE user_id = v_txn.user_id
        AND status = 'ACTIVE'
        AND razorpay_payment_id = p_payment_id
    ) THEN
      RETURN jsonb_build_object(
        'activated', true,
        'idempotent', true,
        'claimed_now', false,
        'status', 'SUCCESS',
        'event', 'PAYMENT_SUCCESS'
      );
    END IF;
  ELSIF v_txn.status NOT IN ('PENDING', 'FAILED') THEN
    RETURN jsonb_build_object('activated', false, 'status', v_txn.status, 'reason', 'not_activatable');
  END IF;

  IF v_txn.plan_id IS NULL THEN
    RAISE EXCEPTION 'Transaction is missing plan_id';
  END IF;

  SELECT * INTO v_plan FROM public.subscription_plans WHERE id = v_txn.plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found for this payment';
  END IF;

  SELECT us.id, us.plan_id, us.expires_at, sp.price_inr
    INTO v_current
  FROM public.user_subscriptions us
  LEFT JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_txn.user_id
    AND us.status = 'ACTIVE'
  ORDER BY us.created_at DESC
  LIMIT 1;

  v_current_price := COALESCE(v_current.price_inr, 0);
  v_same := v_current.plan_id IS NOT DISTINCT FROM v_plan.id
    AND v_current.expires_at IS NOT NULL
    AND v_current.expires_at > v_now;
  v_upgrading := v_current_price > 0
    AND v_plan.price_inr > v_current_price
    AND v_current.expires_at IS NOT NULL
    AND v_current.expires_at > v_now;

  IF v_plan.billing_period IN ('LIFETIME', 'ONE_TIME') THEN
    v_expires := NULL;
  ELSE
    v_duration := CASE
      WHEN v_plan.billing_period = 'YEARLY' THEN interval '365 days'
      WHEN v_plan.billing_period = 'QUARTERLY' THEN interval '90 days'
      ELSE interval '30 days'
    END;
    IF v_same THEN
      v_expires := v_current.expires_at + v_duration;
    ELSIF v_upgrading THEN
      v_expires := v_now + v_duration + (v_current.expires_at - v_now);
    ELSE
      v_expires := v_now + v_duration;
    END IF;
  END IF;

  IF v_txn.status <> 'SUCCESS' THEN
    UPDATE public.transactions
    SET status = 'SUCCESS',
        razorpay_payment_id = p_payment_id,
        razorpay_signature = COALESCE(NULLIF(p_signature, ''), razorpay_signature),
        payment_method = v_method,
        paid_at = COALESCE(paid_at, v_now),
        failure_reason = NULL,
        taxable_inr = COALESCE(taxable_inr, GREATEST(0, COALESCE(original_amount_inr, 0) - COALESCE(discount_inr, 0) - COALESCE(referral_discount_inr, 0))),
        gst_inr = COALESCE(gst_inr, GREATEST(0, COALESCE(amount_inr, 0) - GREATEST(0, COALESCE(original_amount_inr, 0) - COALESCE(discount_inr, 0) - COALESCE(referral_discount_inr, 0)))),
        updated_at = v_now
    WHERE id = v_txn.id
      AND status IN ('PENDING', 'FAILED');
    v_claimed := FOUND;
    IF NOT v_claimed THEN
      SELECT * INTO v_txn FROM public.transactions WHERE id = p_transaction_id;
      IF v_txn.status <> 'SUCCESS' THEN
        RETURN jsonb_build_object('activated', false, 'status', v_txn.status, 'reason', 'claim_failed');
      END IF;
    END IF;
  ELSE
    UPDATE public.transactions
    SET razorpay_payment_id = COALESCE(razorpay_payment_id, p_payment_id),
        paid_at = COALESCE(paid_at, v_now),
        updated_at = v_now
    WHERE id = v_txn.id;
  END IF;

  UPDATE public.user_subscriptions
  SET status = 'EXPIRED'
  WHERE user_id = v_txn.user_id
    AND status = 'ACTIVE';

  INSERT INTO public.user_subscriptions (
    user_id, plan_id, status, started_at, expires_at, razorpay_payment_id
  ) VALUES (
    v_txn.user_id, v_plan.id, 'ACTIVE', v_now, v_expires, p_payment_id
  );

  v_event := CASE WHEN v_same THEN 'PLAN_RENEWED' WHEN v_upgrading THEN 'PLAN_UPGRADED' ELSE 'PAYMENT_SUCCESS' END;

  RETURN jsonb_build_object(
    'activated', true,
    'idempotent', NOT v_claimed AND v_txn.status = 'SUCCESS',
    'claimed_now', v_claimed,
    'status', 'SUCCESS',
    'event', v_event,
    'plan_name', v_plan.name,
    'expires_at', v_expires,
    'amount_inr', v_txn.amount_inr,
    'user_id', v_txn.user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_paid_transaction(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.activate_paid_transaction(uuid, text, text, text) TO service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.refund_paid_transaction(
  p_transaction_id uuid,
  p_refunded_by uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_txn public.transactions%ROWTYPE;
  v_free uuid;
  v_closes boolean := false;
BEGIN
  SELECT * INTO v_txn
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;
  IF v_txn.status = 'REFUNDED' THEN
    RETURN jsonb_build_object('refunded', true, 'idempotent', true);
  END IF;
  IF v_txn.status NOT IN ('SUCCESS', 'REFUND_PENDING') THEN
    RAISE EXCEPTION 'Only a successful payment can be refunded';
  END IF;

  UPDATE public.transactions
  SET status = 'REFUNDED',
      refund_amount_inr = v_txn.amount_inr,
      refunded_at = now(),
      refunded_by = COALESCE(p_refunded_by, refunded_by),
      updated_at = now()
  WHERE id = v_txn.id;

  IF v_txn.user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.user_subscriptions us
      JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = v_txn.user_id
        AND us.status = 'ACTIVE'
        AND sp.price_inr > 0
        AND (
          (v_txn.razorpay_payment_id IS NOT NULL AND us.razorpay_payment_id = v_txn.razorpay_payment_id)
          OR (us.razorpay_payment_id IS NULL AND v_txn.plan_id IS NOT NULL AND us.plan_id = v_txn.plan_id)
        )
    ) INTO v_closes;

    IF v_closes OR NOT EXISTS (
      SELECT 1
      FROM public.user_subscriptions us
      JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = v_txn.user_id
        AND us.status = 'ACTIVE'
        AND sp.price_inr > 0
    ) THEN
      UPDATE public.user_subscriptions
      SET status = 'EXPIRED', expires_at = now()
      WHERE user_id = v_txn.user_id
        AND status = 'ACTIVE';

      SELECT id INTO v_free FROM public.subscription_plans WHERE slug = 'free' LIMIT 1;
      IF v_free IS NOT NULL THEN
        INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at)
        VALUES (v_txn.user_id, v_free, 'ACTIVE', now());
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('refunded', true, 'idempotent', false, 'user_id', v_txn.user_id, 'amount_inr', v_txn.amount_inr);
END;
$$;

REVOKE ALL ON FUNCTION public.refund_paid_transaction(uuid, uuid) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.refund_paid_transaction(uuid, uuid) TO service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.student_refresh_plan()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_sub record;
  v_free uuid;
  v_days integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT id INTO v_free FROM subscription_plans WHERE slug = 'free' LIMIT 1;

  FOR v_sub IN
    SELECT us.id, us.expires_at, us.plan_id, sp.price_inr, sp.name
    FROM user_subscriptions us
    JOIN subscription_plans sp ON sp.id = us.plan_id
    WHERE us.user_id = v_user
      AND us.status = 'ACTIVE'
      AND us.expires_at IS NOT NULL
      AND us.expires_at <= now()
  LOOP
    UPDATE user_subscriptions SET status = 'EXPIRED' WHERE id = v_sub.id;
    IF v_sub.price_inr > 0 THEN
      INSERT INTO notification_log (user_id, type, title, body)
      VALUES (
        v_user,
        'PLAN_EXPIRED',
        'Paid plan ended',
        v_sub.name || ' has ended. Free features stay available. Renew from Billing to restore paid privileges. Charges are not automatic.'
      );
    END IF;
  END LOOP;

  IF v_free IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM user_subscriptions WHERE user_id = v_user AND status = 'ACTIVE'
  ) THEN
    INSERT INTO user_subscriptions (user_id, plan_id, status, started_at)
    VALUES (v_user, v_free, 'ACTIVE', now());
  END IF;

  SELECT us.id, us.expires_at, us.cancel_at_period_end, sp.name, sp.slug, sp.price_inr
    INTO v_sub
  FROM user_subscriptions us
  JOIN subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_user AND us.status = 'ACTIVE'
  ORDER BY us.created_at DESC
  LIMIT 1;

  IF v_sub.expires_at IS NOT NULL AND v_sub.price_inr > 0 THEN
    v_days := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_sub.expires_at - now())) / 86400.0)::int);
    IF v_days <= 7 AND NOT EXISTS (
      SELECT 1 FROM notification_log
      WHERE user_id = v_user
        AND type = 'PLAN_EXPIRING'
        AND created_at > now() - interval '3 days'
    ) THEN
      INSERT INTO notification_log (user_id, type, title, body)
      VALUES (
        v_user,
        'PLAN_EXPIRING',
        CASE WHEN v_days <= 1 THEN 'Paid plan ends tomorrow' ELSE 'Paid plan ending soon' END,
        v_sub.name || ' ends in ' || v_days || ' day(s). Renew from Billing to keep paid privileges. This is a one-time payment, so charges are not automatic.'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'plan_name', coalesce(v_sub.name, 'Free'),
    'slug', coalesce(v_sub.slug, 'free'),
    'price_inr', coalesce(v_sub.price_inr, 0),
    'expires_at', v_sub.expires_at,
    'cancel_at_period_end', coalesce(v_sub.cancel_at_period_end, false),
    'renewal_days', v_days
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_refresh_plan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_refresh_plan() TO authenticated;
