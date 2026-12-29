-- Complete remaining advertised workflows: guardian approval, mistake
-- archive, weekly study goal, series ranks, and notification fields.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS weekly_goal integer NOT NULL DEFAULT 5
    CHECK (weekly_goal BETWEEN 1 AND 7);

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

CREATE TABLE IF NOT EXISTS public.mistake_archives (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  archived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, question_id)
);

ALTER TABLE public.mistake_archives ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON public.mistake_archives TO authenticated;

DROP POLICY IF EXISTS "mistake_archives_own" ON public.mistake_archives;
CREATE POLICY "mistake_archives_own"
  ON public.mistake_archives FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS body text;
ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS message text;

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
    'INACTIVE_2D','INACTIVE_3D','GUARDIAN_CONSENT','UNSUBSCRIBE',
    'SUPPORT_INQUIRY','SUPPORT_REPLY','PAYMENT_SUCCESS','DAILY_PRACTICE'
  )) NOT VALID;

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
  INSERT INTO public.consent_events (user_id, type, meta)
  VALUES (v_row.user_id, 'GUARDIAN_WITHDRAWN', jsonb_build_object('guardian_email', v_row.guardian_email));
END;
$$;

REVOKE ALL ON FUNCTION public.preview_guardian_consent(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_guardian_consent(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decline_guardian_consent(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_guardian_consent(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_guardian_consent(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decline_guardian_consent(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_series_leaderboard(
  p_series_id uuid,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  handle text,
  user_id uuid,
  score numeric,
  total_marks integer,
  percentage numeric,
  rank bigint,
  cohort_size bigint
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  WITH series_mocks AS (
    SELECT tsm.mock_test_id, mt.total_marks
    FROM public.test_series_mocks tsm
    JOIN public.mock_tests mt ON mt.id = tsm.mock_test_id
    JOIN public.test_series ts ON ts.id = tsm.test_series_id
    WHERE tsm.test_series_id = p_series_id
      AND ts.status = 'PUBLISHED'
      AND mt.status = 'PUBLISHED'
  ),
  best AS (
    SELECT
      a.user_id,
      a.mock_test_id,
      MAX(a.score)::numeric AS score
    FROM public.attempts a
    JOIN series_mocks sm ON sm.mock_test_id = a.mock_test_id
    JOIN public.public_profiles pp ON pp.user_id = a.user_id
    WHERE a.status = 'SUBMITTED'
      AND pp.opt_in_leaderboard = true
      AND COALESCE(pp.hidden_by_admin, false) = false
    GROUP BY a.user_id, a.mock_test_id
  ),
  totals AS (
    SELECT
      pp.handle,
      b.user_id,
      SUM(b.score)::numeric AS score,
      SUM(sm.total_marks)::integer AS total_marks
    FROM best b
    JOIN series_mocks sm ON sm.mock_test_id = b.mock_test_id
    JOIN public.public_profiles pp ON pp.user_id = b.user_id
    GROUP BY pp.handle, b.user_id
    HAVING COUNT(*) = (SELECT COUNT(*) FROM series_mocks)
  ),
  ranked AS (
    SELECT
      totals.*,
      RANK() OVER (ORDER BY totals.score DESC) AS rank,
      COUNT(*) OVER () AS cohort_size
    FROM totals
  )
  SELECT
    ranked.handle,
    ranked.user_id,
    ranked.score,
    ranked.total_marks,
    CASE WHEN ranked.total_marks > 0 THEN ROUND((ranked.score / ranked.total_marks) * 100, 2) ELSE 0 END,
    ranked.rank,
    ranked.cohort_size
  FROM ranked
  ORDER BY ranked.score DESC, ranked.handle ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$$;

REVOKE EXECUTE ON FUNCTION public.get_series_leaderboard(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_series_leaderboard(uuid, integer) TO authenticated;

GRANT UPDATE ON public.notification_log TO authenticated;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
