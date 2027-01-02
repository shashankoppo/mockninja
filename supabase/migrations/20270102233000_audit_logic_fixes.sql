-- Audit logic fixes: MFA on the product gate, cancelled checkouts,
-- flashcard progress, honest practice counts, integrity penalty, and
-- payment totals that do not depend on a page of rows.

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
  IF v_profile.status = 'SUSPENDED' THEN
    RETURN 'Your account is suspended.';
  END IF;
  IF auth.uid() IS NOT NULL AND auth.uid() = p_user AND NOT public.is_staff() THEN
    IF EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id = p_user AND f.status = 'verified'
    ) AND COALESCE(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' THEN
      RETURN 'Complete two-factor authentication before using this feature.';
    END IF;
  END IF;
  IF v_profile.role = 'ADMIN' THEN
    RETURN NULL;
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

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_status_check
  CHECK (status IN ('PENDING','SUCCESS','FAILED','REFUNDED','REFUND_PENDING','AMOUNT_MISMATCH','CANCELLED'));

CREATE TABLE IF NOT EXISTS public.flashcard_progress (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  card_id uuid NOT NULL REFERENCES public.formula_cards(id) ON DELETE CASCADE,
  known boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, card_id)
);

ALTER TABLE public.flashcard_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.flashcard_progress FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.flashcard_progress TO authenticated;
GRANT ALL ON public.flashcard_progress TO service_role;

DROP POLICY IF EXISTS "own_flashcard_progress" ON public.flashcard_progress;
CREATE POLICY "own_flashcard_progress"
  ON public.flashcard_progress
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.admin_payment_totals()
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
    'revenue', COALESCE((SELECT sum(amount_inr) FROM public.transactions WHERE status = 'SUCCESS'), 0),
    'success_count', (SELECT count(*) FROM public.transactions WHERE status = 'SUCCESS'),
    'failed_count', (SELECT count(*) FROM public.transactions WHERE status = 'FAILED'),
    'refund_pending', (SELECT count(*) FROM public.transactions WHERE status = 'REFUND_PENDING'),
    'pending_amount', COALESCE((SELECT sum(amount_inr) FROM public.transactions WHERE status = 'PENDING'), 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_payment_totals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_payment_totals() TO authenticated;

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
  ELSIF v_txn.status NOT IN ('PENDING', 'FAILED', 'CANCELLED') THEN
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
      AND status IN ('PENDING', 'FAILED', 'CANCELLED');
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
END;
$$;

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
DECLARE
  v_attempt public.attempts%ROWTYPE;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF p_outcome NOT IN ('NOTE', 'INVALIDATED', 'PENALTY') THEN
    RAISE EXCEPTION 'Unknown integrity outcome';
  END IF;
  SELECT * INTO v_attempt FROM public.attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attempt not found';
  END IF;
  UPDATE public.attempts
  SET integrity_outcome = p_outcome,
      integrity_note = p_note
  WHERE id = p_attempt_id;
  IF p_outcome = 'INVALIDATED' AND v_attempt.integrity_outcome IS DISTINCT FROM 'INVALIDATED' THEN
    UPDATE public.attempts
    SET score = 0
    WHERE id = p_attempt_id AND status = 'SUBMITTED';
  ELSIF p_outcome = 'PENALTY' AND v_attempt.integrity_outcome IS DISTINCT FROM 'PENALTY' THEN
    UPDATE public.attempts
    SET score = GREATEST(0, ROUND(COALESCE(score, 0) * 0.75))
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

CREATE OR REPLACE FUNCTION public.audit_platform_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.audit_log (actor_id, action, target, before_value, after_value)
  VALUES (
    auth.uid(),
    'PLATFORM_SETTING',
    COALESCE(NEW.key, OLD.key),
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_platform_settings ON public.platform_settings;
CREATE TRIGGER trg_audit_platform_settings
AFTER INSERT OR UPDATE OR DELETE ON public.platform_settings
FOR EACH ROW EXECUTE FUNCTION public.audit_platform_settings();

REVOKE ALL ON FUNCTION public.audit_platform_settings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_integrity_outcome(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_integrity_outcome(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.build_custom_practice_test(integer[], text, integer, text) TO authenticated;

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
  v_available integer := 0;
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

  SELECT count(*)::integer INTO v_available
  FROM public.questions q
  WHERE q.chapter_id = ANY (p_chapter_ids)
    AND q.review_status = 'PUBLISHED'
    AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty);

  IF coalesce(v_available, 0) < p_count THEN
    RAISE EXCEPTION 'Only % published questions match these chapters and difficulty. Choose a smaller set.', coalesce(v_available, 0);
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

CREATE OR REPLACE FUNCTION public.student_published_question_count(
  p_chapter_ids integer[],
  p_difficulty text DEFAULT 'ANY'
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_chapter_ids IS NULL OR cardinality(p_chapter_ids) < 1 THEN
    RETURN 0;
  END IF;
  IF p_difficulty IS NULL OR p_difficulty NOT IN ('ANY', 'EASY', 'MEDIUM', 'HARD') THEN
    RAISE EXCEPTION 'Invalid difficulty';
  END IF;
  SELECT count(*)::integer INTO v_count
  FROM public.questions q
  WHERE q.chapter_id = ANY (p_chapter_ids)
    AND q.review_status = 'PUBLISHED'
    AND (p_difficulty = 'ANY' OR q.difficulty = p_difficulty);
  RETURN coalesce(v_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.student_published_question_count(integer[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_published_question_count(integer[], text) TO authenticated;

GRANT SELECT ON public.test_series TO anon, authenticated;
GRANT SELECT ON public.test_series_mocks TO anon, authenticated;
GRANT SELECT ON public.mock_tests TO anon, authenticated;

DROP POLICY IF EXISTS "select_published_mocks_anon" ON public.mock_tests;
CREATE POLICY "select_published_mocks_anon" ON public.mock_tests
  FOR SELECT TO anon
  USING (
    status = 'PUBLISHED'
    AND visibility = 'PUBLIC'
    AND owner_user_id IS NULL
    AND kind = 'STANDARD'
  );

CREATE OR REPLACE FUNCTION public.student_attempt_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_total integer := 0;
  v_avg numeric := 0;
  v_best numeric := 0;
  v_questions integer := 0;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT
    count(*)::integer,
    COALESCE(avg(CASE WHEN COALESCE(mt.total_marks, 0) > 0 THEN (COALESCE(a.score, 0)::numeric / mt.total_marks) * 100 ELSE 0 END), 0),
    COALESCE(max(CASE WHEN COALESCE(mt.total_marks, 0) > 0 THEN (COALESCE(a.score, 0)::numeric / mt.total_marks) * 100 ELSE 0 END), 0)
  INTO v_total, v_avg, v_best
  FROM public.attempts a
  LEFT JOIN public.mock_tests mt ON mt.id = a.mock_test_id
  WHERE a.user_id = v_user
    AND a.status = 'SUBMITTED';

  SELECT count(*)::integer INTO v_questions
  FROM public.responses r
  JOIN public.attempts a ON a.id = r.attempt_id
  WHERE a.user_id = v_user
    AND a.status = 'SUBMITTED';

  RETURN jsonb_build_object(
    'total_attempts', COALESCE(v_total, 0),
    'avg_score', ROUND(COALESCE(v_avg, 0)),
    'best_score', ROUND(COALESCE(v_best, 0)),
    'total_questions', COALESCE(v_questions, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.student_attempt_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_attempt_summary() TO authenticated;
