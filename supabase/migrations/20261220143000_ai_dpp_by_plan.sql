-- Each plan owns how many AI DPPs a student may generate per month.
-- The count is enforced in the AI function, not only in the browser.

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS ai_dpp_monthly_quota integer NOT NULL DEFAULT 0
    CHECK (ai_dpp_monthly_quota >= 0);

UPDATE public.subscription_plans
SET ai_dpp_monthly_quota = CASE
  WHEN price_inr = 0 OR slug = 'free' THEN 2
  WHEN slug = 'elite' THEN 40
  WHEN slug = 'pro' THEN 15
  ELSE 8
END
WHERE ai_dpp_monthly_quota = 0;

ALTER TABLE public.ai_usage_ledger DROP CONSTRAINT IF EXISTS ai_usage_ledger_purpose_check;
ALTER TABLE public.ai_usage_ledger
  ADD CONSTRAINT ai_usage_ledger_purpose_check
  CHECK (purpose IN ('STUDIO', 'DAILY_TOPUP', 'STUDENT_DPP'));

CREATE OR REPLACE FUNCTION public.student_ai_dpp_quota()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_quota integer := 0;
  v_used integer := 0;
  v_name text := 'Free';
  v_expires timestamptz;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT sp.ai_dpp_monthly_quota, sp.name, us.expires_at
    INTO v_quota, v_name, v_expires
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_user
    AND us.status = 'ACTIVE'
  ORDER BY us.created_at DESC
  LIMIT 1;

  IF v_name IS NULL OR (v_expires IS NOT NULL AND v_expires <= now()) THEN
    SELECT sp.ai_dpp_monthly_quota, sp.name
      INTO v_quota, v_name
    FROM public.subscription_plans sp
    WHERE sp.slug = 'free'
    LIMIT 1;
  END IF;

  SELECT count(*)::integer INTO v_used
  FROM public.ai_usage_ledger
  WHERE created_by = v_user
    AND purpose = 'STUDENT_DPP'
    AND created_at >= date_trunc('month', timezone('UTC', now()));

  RETURN jsonb_build_object(
    'quota', coalesce(v_quota, 0),
    'used', coalesce(v_used, 0),
    'remaining', greatest(0, coalesce(v_quota, 0) - coalesce(v_used, 0)),
    'plan_name', coalesce(v_name, 'Free')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_ai_dpp_quota() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_ai_dpp_quota() TO authenticated;
