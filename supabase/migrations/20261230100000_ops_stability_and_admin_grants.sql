-- Stability and day-to-day admin operations. Idempotent.

-- Replace the seeded homepage stats that claimed 75 questions and 300 marks.
UPDATE public.homepage_content
SET content_json = jsonb_set(
  content_json,
  '{stats}',
  '[
    {"value":"","label":"Registered Students","detail":"Verified platform count"},
    {"value":"","label":"Tests Attempted","detail":"Completed practice attempts"},
    {"value":"","label":"Practice Questions","detail":"Published question bank"},
    {"value":"","label":"Test Series Available","detail":"Published series"}
  ]'::jsonb
)
WHERE section_key = 'stats_strip'
  AND content_json -> 'stats' @> '[{"value":"75","label":"Questions"}]'::jsonb;

-- Count who would receive a notification before it is sent.
CREATE OR REPLACE FUNCTION public.admin_notification_audience_count(
  p_audience text,
  p_user_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF p_audience NOT IN ('ALL', 'PAID', 'FREE', 'ONE') THEN
    RAISE EXCEPTION 'Unknown audience';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.profiles p
  WHERE CASE p_audience
    WHEN 'ONE' THEN p.id = p_user_id
    ELSE p.role = 'STUDENT' AND COALESCE(p.status, 'ACTIVE') <> 'SUSPENDED' AND (
      p_audience = 'ALL'
      OR (p_audience = 'PAID' AND public.has_active_paid_plan(p.id))
      OR (p_audience = 'FREE' AND NOT public.has_active_paid_plan(p.id))
    )
  END;
  RETURN COALESCE(v_count, 0);
END;
$$;

-- Grant a plan atomically and record the change.
CREATE OR REPLACE FUNCTION public.admin_grant_plan(
  p_email text,
  p_plan_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.profiles%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_expires timestamptz;
  v_id uuid;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_user FROM public.profiles WHERE lower(email) = lower(btrim(p_email)) LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No student matches that email';
  END IF;
  SELECT * INTO v_plan FROM public.subscription_plans WHERE id = p_plan_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found';
  END IF;

  v_expires := CASE v_plan.billing_period
    WHEN 'YEARLY' THEN now() + interval '365 days'
    WHEN 'QUARTERLY' THEN now() + interval '90 days'
    WHEN 'LIFETIME' THEN NULL
    WHEN 'ONE_TIME' THEN NULL
    ELSE now() + interval '30 days'
  END;

  UPDATE public.user_subscriptions
  SET status = 'EXPIRED'
  WHERE user_id = v_user.id AND status = 'ACTIVE';

  INSERT INTO public.user_subscriptions (user_id, plan_id, status, started_at, expires_at)
  VALUES (v_user.id, v_plan.id, 'ACTIVE', now(), v_expires)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_log (actor_id, action, target, after_value)
  VALUES (
    auth.uid(),
    'PLAN_GRANTED',
    v_user.id::text,
    jsonb_build_object('plan', v_plan.name, 'expires_at', v_expires, 'subscription_id', v_id)
  );

  RETURN jsonb_build_object('subscription_id', v_id, 'user_id', v_user.id, 'expires_at', v_expires);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_extend_plan(p_subscription_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.user_subscriptions%ROWTYPE;
  v_period text;
  v_days integer;
  v_base timestamptz;
  v_expires timestamptz;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_sub FROM public.user_subscriptions WHERE id = p_subscription_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found';
  END IF;
  SELECT billing_period INTO v_period FROM public.subscription_plans WHERE id = v_sub.plan_id;
  IF v_period IN ('LIFETIME', 'ONE_TIME') OR v_sub.expires_at IS NULL THEN
    RAISE EXCEPTION 'Lifetime plans stay undated and cannot be extended';
  END IF;
  v_days := CASE v_period WHEN 'YEARLY' THEN 365 WHEN 'QUARTERLY' THEN 90 ELSE 30 END;
  v_base := CASE WHEN v_sub.expires_at > now() THEN v_sub.expires_at ELSE now() END;
  v_expires := v_base + make_interval(days => v_days);
  UPDATE public.user_subscriptions
  SET status = 'ACTIVE', expires_at = v_expires
  WHERE id = p_subscription_id;
  INSERT INTO public.audit_log (actor_id, action, target, before_value, after_value)
  VALUES (
    auth.uid(),
    'PLAN_EXTENDED',
    v_sub.user_id::text,
    jsonb_build_object('expires_at', v_sub.expires_at, 'status', v_sub.status),
    jsonb_build_object('expires_at', v_expires, 'days', v_days)
  );
  RETURN jsonb_build_object('expires_at', v_expires, 'days', v_days);
END;
$$;

-- Average score across every submitted attempt, not just the first page.
CREATE OR REPLACE FUNCTION public.admin_report_summary()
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
    'avg_score', (
      SELECT COALESCE(round(avg(COALESCE(a.score, 0) * 100.0 / NULLIF(m.total_marks, 0))), 0)
      FROM public.attempts a
      JOIN public.mock_tests m ON m.id = a.mock_test_id
      WHERE a.status = 'SUBMITTED' AND m.total_marks > 0
    ),
    'ai_cost_paise_month', (
      SELECT COALESCE(sum(cost_paise), 0)
      FROM public.ai_usage_ledger
      WHERE created_at >= date_trunc('month', now())
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_notification_audience_count(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_grant_plan(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_extend_plan(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_report_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_notification_audience_count(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_plan(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_extend_plan(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_report_summary() TO authenticated;

NOTIFY pgrst, 'reload schema';
