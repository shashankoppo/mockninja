-- Industry-grade write-path schema: UID tracking, timestamps, token lockdown,
-- referral uniqueness, and admin-filter indexes. Idempotent. Does not rewrite
-- earlier migrations, including 20261231180000_persist_uids_referrals_and_records.sql.

-- ─── generic updated_at helper (Postgres 17 trigger functions) ──────────
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_updated_at() FROM PUBLIC, anon, authenticated;

-- ─── responses: owner UID, timestamps, PG17 trigger syntax ─────────────
ALTER TABLE public.responses
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.responses r
SET user_id = a.user_id
FROM public.attempts a
WHERE r.attempt_id = a.id
  AND r.user_id IS NULL;

DELETE FROM public.responses
WHERE user_id IS NULL
   OR NOT EXISTS (SELECT 1 FROM public.attempts a WHERE a.id = responses.attempt_id);

ALTER TABLE public.responses
  ALTER COLUMN user_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_responses_user ON public.responses (user_id);
CREATE INDEX IF NOT EXISTS idx_responses_user_created ON public.responses (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.responses_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_owner uuid;
BEGIN
  SELECT user_id INTO v_owner FROM public.attempts WHERE id = NEW.attempt_id;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Response attempt is missing';
  END IF;
  IF NEW.user_id IS NULL THEN
    NEW.user_id := v_owner;
  ELSIF NEW.user_id IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'Response owner must match the attempt owner';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.responses_touch_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_responses_touch_updated_at ON public.responses;
CREATE TRIGGER trg_responses_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.responses
  FOR EACH ROW
  EXECUTE FUNCTION public.responses_touch_updated_at();

ALTER TABLE public.responses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "select_own_responses" ON public.responses;
CREATE POLICY "select_own_responses" ON public.responses
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_staff());

-- ─── timestamps and owner columns on write tables ──────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.attempts
SET created_at = COALESCE(started_at, created_at)
WHERE started_at IS NOT NULL
  AND created_at IS DISTINCT FROM started_at;

ALTER TABLE public.user_subscriptions
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.custom_practice_sets
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.referral_codes
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.referral_codes
SET created_at = COALESCE(created_at, now())
WHERE created_at IS NULL;

ALTER TABLE public.referral_codes
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN created_at SET NOT NULL;

ALTER TABLE public.referral_redemptions
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.notification_log
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.student_focus_topics
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.question_bookmarks
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.study_plan_completions
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.study_plan_completions
SET created_at = COALESCE(created_at, now())
WHERE created_at IS NULL;

ALTER TABLE public.study_plan_completions
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN created_at SET NOT NULL;

ALTER TABLE public.guardian_consent_tokens
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.mail_unsubscribe_tokens
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.ai_generation_jobs
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.deletion_requests
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.deletion_requests
SET created_at = COALESCE(requested_at, created_at)
WHERE requested_at IS NOT NULL;

ALTER TABLE public.mail_rate_limits
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.mistake_archives
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.mistake_archives
SET created_at = COALESCE(archived_at, created_at)
WHERE archived_at IS NOT NULL;

-- Attach updated_at triggers. Postgres 17 uses EXECUTE FUNCTION.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles', 'attempts', 'user_subscriptions', 'custom_practice_sets',
    'referral_codes', 'referral_redemptions', 'notification_log',
    'student_focus_topics', 'question_bookmarks', 'study_plan_completions',
    'guardian_consent_tokens', 'mail_unsubscribe_tokens', 'ai_generation_jobs',
    'deletion_requests', 'mail_rate_limits', 'mistake_archives',
    'transactions', 'refund_requests', 'support_inquiries', 'promo_codes',
    'subscription_plans', 'mail_outbox', 'test_feedback', 'question_reports',
    'public_profiles', 'mastery_scores'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'updated_at'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_touch_updated_at', t);
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()',
        'trg_' || t || '_touch_updated_at',
        t
      );
    END IF;
  END LOOP;
END $$;

-- ─── referral_codes uniqueness required by ON CONFLICT ──────────────────
DO $$
BEGIN
  IF EXISTS (
    SELECT user_id FROM public.referral_codes GROUP BY user_id HAVING count(*) > 1
  ) THEN
    DELETE FROM public.referral_codes r
    WHERE r.ctid NOT IN (
      SELECT DISTINCT ON (user_id) ctid
      FROM public.referral_codes
      ORDER BY user_id, created_at NULLS LAST, id
    );
  END IF;

  IF EXISTS (
    SELECT code FROM public.referral_codes GROUP BY code HAVING count(*) > 1
  ) THEN
    DELETE FROM public.referral_codes r
    WHERE r.ctid NOT IN (
      SELECT DISTINCT ON (code) ctid
      FROM public.referral_codes
      ORDER BY code, created_at NULLS LAST, id
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class t ON t.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (i.indkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'referral_codes'
      AND i.indisunique
      AND i.indnkeyatts = 1
      AND a.attname = 'user_id'
  ) THEN
    ALTER TABLE public.referral_codes
      ADD CONSTRAINT referral_codes_user_id_key UNIQUE (user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class t ON t.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (i.indkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'referral_codes'
      AND i.indisunique
      AND i.indnkeyatts = 1
      AND a.attname = 'code'
  ) THEN
    ALTER TABLE public.referral_codes
      ADD CONSTRAINT referral_codes_code_key UNIQUE (code);
  END IF;
END $$;

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_redemptions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.generate_referral_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text;
  v_user_id uuid := auth.uid();
  v_existing text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT code INTO v_existing FROM public.referral_codes WHERE user_id = v_user_id;
  IF v_existing IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  LOOP
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.referral_codes WHERE code = v_code);
  END LOOP;

  INSERT INTO public.referral_codes (user_id, code)
  VALUES (v_user_id, v_code)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT code INTO v_existing FROM public.referral_codes WHERE user_id = v_user_id;
  RETURN v_existing;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_referral_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_referral_code() TO authenticated;

-- ─── token tables stay deny-by-default ─────────────────────────────────
ALTER TABLE public.guardian_consent_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_owners ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.guardian_consent_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_unsubscribe_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.integration_secrets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.platform_owners FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.guardian_consent_tokens TO service_role;
GRANT ALL ON public.mail_unsubscribe_tokens TO service_role;
GRANT ALL ON public.mail_rate_limits TO service_role;
GRANT ALL ON public.integration_secrets TO service_role;
GRANT ALL ON public.platform_owners TO service_role;

DROP POLICY IF EXISTS "deny_client_guardian_consent_tokens" ON public.guardian_consent_tokens;
DROP POLICY IF EXISTS "deny_client_mail_unsubscribe_tokens" ON public.mail_unsubscribe_tokens;

-- No client policies: RLS with zero policies is deny-by-default for anon/authenticated.
-- service_role bypasses RLS.

-- ─── RLS on remaining write tables ─────────────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles', 'attempts', 'responses', 'user_subscriptions', 'subscription_plans',
    'transactions', 'refund_requests', 'promo_codes', 'notification_log',
    'support_inquiries', 'referral_codes', 'referral_redemptions',
    'custom_practice_sets', 'ai_generation_jobs', 'ai_usage_ledger',
    'student_focus_topics', 'mastery_scores', 'user_daily_mocks',
    'question_bookmarks', 'study_plan_completions', 'mistake_archives',
    'integrity_events', 'integrity_reviews', 'test_feedback', 'question_reports',
    'consent_events', 'deletion_requests', 'push_subscriptions',
    'public_profiles', 'audit_log'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

-- ─── indexes on FKs and admin filters ──────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_profiles_status ON public.profiles (status);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);
CREATE INDEX IF NOT EXISTS idx_profiles_created ON public.profiles (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_attempts_user_status ON public.attempts (user_id, status);
CREATE INDEX IF NOT EXISTS idx_attempts_status_started ON public.attempts (status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_attempts_submitted ON public.attempts (submitted_at DESC)
  WHERE submitted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_subscriptions_plan_id ON public.user_subscriptions (plan_id);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_status ON public.user_subscriptions (status);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_user_status ON public.user_subscriptions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_expires ON public.user_subscriptions (expires_at)
  WHERE expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_status_created ON public.transactions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_plan_id ON public.transactions (plan_id);
CREATE INDEX IF NOT EXISTS idx_transactions_promo_code_id ON public.transactions (promo_code_id);
CREATE INDEX IF NOT EXISTS idx_transactions_refunded_by ON public.transactions (refunded_by);

CREATE INDEX IF NOT EXISTS idx_refund_requests_user_id ON public.refund_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_refund_requests_transaction_id ON public.refund_requests (transaction_id);
CREATE INDEX IF NOT EXISTS idx_refund_requests_status ON public.refund_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refund_requests_processed_by ON public.refund_requests (processed_by);

CREATE INDEX IF NOT EXISTS idx_support_inquiries_user_id ON public.support_inquiries (user_id);
CREATE INDEX IF NOT EXISTS idx_support_inquiries_handled_by ON public.support_inquiries (handled_by);
CREATE INDEX IF NOT EXISTS idx_support_inquiries_status ON public.support_inquiries (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_log_user_created ON public.notification_log (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_log_type_created ON public.notification_log (type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_referral_redemptions_referrer ON public.referral_redemptions (referrer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referral_redemptions_transaction ON public.referral_redemptions (transaction_id);
CREATE INDEX IF NOT EXISTS idx_referral_codes_created ON public.referral_codes (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_custom_practice_sets_mock ON public.custom_practice_sets (mock_test_id);
CREATE INDEX IF NOT EXISTS idx_ai_generation_jobs_status ON public.ai_generation_jobs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_created_by ON public.ai_usage_ledger (created_by);

CREATE INDEX IF NOT EXISTS idx_guardian_consent_tokens_user ON public.guardian_consent_tokens (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mail_outbox_notification_log ON public.mail_outbox (notification_log_id);
CREATE INDEX IF NOT EXISTS idx_mail_outbox_status ON public.mail_outbox (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_test_feedback_user_id ON public.test_feedback (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_question_reports_attempt_id ON public.question_reports (attempt_id);
CREATE INDEX IF NOT EXISTS idx_question_reports_mock_test_id ON public.question_reports (mock_test_id);
CREATE INDEX IF NOT EXISTS idx_question_reports_resolved_by ON public.question_reports (resolved_by);

CREATE INDEX IF NOT EXISTS idx_integrity_events_user_id ON public.integrity_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integrity_reviews_reviewer ON public.integrity_reviews (reviewer_id);
CREATE INDEX IF NOT EXISTS idx_consent_events_user_id ON public.consent_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deletion_requests_user_status ON public.deletion_requests (user_id, status);
CREATE INDEX IF NOT EXISTS idx_study_plan_completions_user ON public.study_plan_completions (user_id, week_key);
CREATE INDEX IF NOT EXISTS idx_student_focus_topics_chapter ON public.student_focus_topics (chapter_id);
CREATE INDEX IF NOT EXISTS idx_mistake_archives_question ON public.mistake_archives (question_id);
CREATE INDEX IF NOT EXISTS idx_question_bookmarks_attempt ON public.question_bookmarks (attempt_id);
CREATE INDEX IF NOT EXISTS idx_user_daily_mocks_mock ON public.user_daily_mocks (mock_test_id);
CREATE INDEX IF NOT EXISTS idx_questions_created_by ON public.questions (created_by);
CREATE INDEX IF NOT EXISTS idx_promo_codes_created_by ON public.promo_codes (created_by);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON public.audit_log (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_batches_created_by ON public.import_batches (created_by);
CREATE INDEX IF NOT EXISTS idx_pyq_papers_created_by ON public.pyq_papers (created_by);
CREATE INDEX IF NOT EXISTS idx_pyq_papers_mock_test ON public.pyq_papers (mock_test_id);
CREATE INDEX IF NOT EXISTS idx_mock_tests_owner_status ON public.mock_tests (owner_user_id, status);

NOTIFY pgrst, 'reload schema';
