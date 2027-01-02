-- Remaining ops totals and integrity queue counts that must not depend
-- on a PostgREST page of rows.

ALTER TABLE public.integrity_events DROP CONSTRAINT IF EXISTS integrity_events_event_type_check;
ALTER TABLE public.integrity_events
  ADD CONSTRAINT integrity_events_event_type_check
  CHECK (event_type IN ('WINDOW_SWITCH', 'FULLSCREEN_EXIT'));

CREATE OR REPLACE FUNCTION public.admin_integrity_pending_count()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT count(DISTINCT e.attempt_id)::integer INTO v_count
  FROM public.integrity_events e
  JOIN public.attempts a ON a.id = e.attempt_id
  WHERE a.integrity_outcome IS NULL;
  RETURN coalesce(v_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_integrity_pending_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_integrity_pending_count() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_stale_pending_amount()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_amount integer := 0;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(sum(amount_inr), 0)::integer INTO v_amount
  FROM public.transactions
  WHERE status = 'PENDING'
    AND created_at < now() - interval '10 minutes';
  RETURN coalesce(v_amount, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_stale_pending_amount() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_stale_pending_amount() TO authenticated;
