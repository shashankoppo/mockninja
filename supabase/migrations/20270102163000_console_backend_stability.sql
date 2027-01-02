-- Console backend stability: staff support replies, schema inspection,
-- student totals, AI month usage, and daily attempt counts.

GRANT UPDATE (status, internal_notes, handled_by, public_reply, replied_at, resolved_at)
  ON public.support_inquiries TO authenticated;

CREATE OR REPLACE FUNCTION public.student_console_counts()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'submitted_attempts', (SELECT count(*) FROM public.attempts WHERE user_id = v_user AND status = 'SUBMITTED'),
    'in_progress_attempts', (SELECT count(*) FROM public.attempts WHERE user_id = v_user AND status = 'IN_PROGRESS'),
    'daily_mocks', (SELECT count(*) FROM public.user_daily_mocks WHERE user_id = v_user),
    'custom_sets', (SELECT count(*) FROM public.custom_practice_sets WHERE user_id = v_user)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.student_console_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_console_counts() TO authenticated;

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
    ),
    'ai_tokens_month', (
      SELECT COALESCE(sum(COALESCE(tokens_in, 0) + COALESCE(tokens_out, 0)), 0)
      FROM public.ai_usage_ledger
      WHERE created_at >= date_trunc('month', now())
    ),
    'feedback_count', (SELECT count(*) FROM public.test_feedback),
    'feedback_avg', (SELECT COALESCE(round(avg(rating)::numeric, 1), 0) FROM public.test_feedback)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_daily_attempt_counts(p_days integer DEFAULT 7)
RETURNS TABLE(day date, attempts bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT (a.submitted_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*)::bigint
  FROM public.attempts a
  WHERE a.status = 'SUBMITTED'
    AND a.submitted_at >= (now() - make_interval(days => GREATEST(COALESCE(p_days, 7), 1)))
  GROUP BY 1
  ORDER BY 1;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_daily_attempt_counts(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_daily_attempt_counts(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_report_summary() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_schema_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_jobs jsonb := '[]'::jsonb;
  v_buckets jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;

  IF to_regclass('cron.job') IS NOT NULL THEN
    BEGIN
      EXECUTE $q$
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'name', j.jobname, 'schedule', j.schedule, 'active', j.active,
          'last_status', d.status, 'last_run', d.start_time, 'last_message', left(d.return_message, 300)
        ) ORDER BY j.jobname), '[]'::jsonb)
        FROM cron.job j
        LEFT JOIN LATERAL (
          SELECT r.status, r.start_time, r.return_message FROM cron.job_run_details r
          WHERE r.jobid = j.jobid ORDER BY r.start_time DESC NULLS LAST LIMIT 1
        ) d ON true
      $q$ INTO v_jobs;
    EXCEPTION WHEN OTHERS THEN v_jobs := '[]'::jsonb;
    END;
  END IF;

  IF to_regclass('storage.buckets') IS NOT NULL THEN
    BEGIN
      EXECUTE $q$
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', b.id, 'public', b.public,
          'files', (SELECT count(*) FROM storage.objects o WHERE o.bucket_id = b.id)
        ) ORDER BY b.id), '[]'::jsonb) FROM storage.buckets b
      $q$ INTO v_buckets;
    EXCEPTION WHEN OTHERS THEN v_buckets := '[]'::jsonb;
    END;
  END IF;

  RETURN jsonb_build_object(
    'version', current_setting('server_version'),
    'size_bytes', pg_database_size(current_database()),
    'extensions', (SELECT COALESCE(jsonb_agg(extname ORDER BY extname), '[]'::jsonb) FROM pg_extension),
    'jobs', v_jobs,
    'buckets', v_buckets,
    'migrations', (SELECT COALESCE(jsonb_agg(jsonb_build_object('filename', filename, 'applied_at', applied_at, 'note', note) ORDER BY filename DESC), '[]'::jsonb) FROM public.mockninja_schema_migrations),
    'failures', (SELECT COALESCE(jsonb_agg(jsonb_build_object('filename', filename, 'error', error, 'failed_at', failed_at)), '[]'::jsonb) FROM public.mockninja_schema_failures),
    'tables', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'name', c.relname,
        'kind', CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END,
        'rls', c.relrowsecurity,
        'rows', GREATEST(COALESCE(s.n_live_tup, 0), 0),
        'bytes', pg_total_relation_size(c.oid),
        'columns', (SELECT count(*) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
        'policies', (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid),
        'indexes', (SELECT count(*) FROM pg_index i WHERE i.indrelid = c.oid),
        'triggers', (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal),
        'has_pk', EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p'),
        'invoker', COALESCE('security_invoker=true' = ANY (c.reloptions), false),
        'anon_read', has_table_privilege('anon', c.oid, 'SELECT'),
        'user_read', has_any_column_privilege('authenticated', c.oid, 'SELECT'),
        'user_write', has_any_column_privilege('authenticated', c.oid, 'INSERT') OR has_any_column_privilege('authenticated', c.oid, 'UPDATE')
      ) ORDER BY c.relname), '[]'::jsonb)
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
    ),
    'functions', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'name', p.proname,
        'args', pg_get_function_identity_arguments(p.oid),
        'returns', left(pg_get_function_result(p.oid), 200),
        'definer', p.prosecdef,
        'pinned', p.proconfig IS NOT NULL,
        'anon', has_function_privilege('anon', p.oid, 'EXECUTE'),
        'user', has_function_privilege('authenticated', p.oid, 'EXECUTE')
      ) ORDER BY p.proname), '[]'::jsonb)
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prokind = 'f'
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_schema_table(p_table text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_oid oid;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT c.oid INTO v_oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = p_table AND c.relkind IN ('r', 'p', 'v', 'm');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Table not found';
  END IF;
  RETURN jsonb_build_object(
    'columns', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'nullable', NOT a.attnotnull,
      'default', pg_get_expr(d.adbin, d.adrelid)) ORDER BY a.attnum), '[]'::jsonb)
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = v_oid AND a.attnum > 0 AND NOT a.attisdropped),
    'constraints', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'name', k.conname, 'type', k.contype, 'definition', pg_get_constraintdef(k.oid), 'valid', k.convalidated) ORDER BY k.contype, k.conname), '[]'::jsonb)
      FROM pg_constraint k WHERE k.conrelid = v_oid),
    'indexes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', i.indexname, 'definition', i.indexdef) ORDER BY i.indexname), '[]'::jsonb)
      FROM pg_indexes i WHERE i.schemaname = 'public' AND i.tablename = p_table),
    'policies', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'name', p.policyname, 'command', p.cmd, 'roles', p.roles, 'using', p.qual, 'check', p.with_check) ORDER BY p.policyname), '[]'::jsonb)
      FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = p_table),
    'triggers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', t.tgname, 'definition', pg_get_triggerdef(t.oid), 'enabled', t.tgenabled <> 'D') ORDER BY t.tgname), '[]'::jsonb)
      FROM pg_trigger t WHERE t.tgrelid = v_oid AND NOT t.tgisinternal)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_schema_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_schema_table(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_schema_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_schema_table(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
