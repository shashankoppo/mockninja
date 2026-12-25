-- Admin pages call these SECURITY DEFINER functions as the signed-in
-- administrator. A later revoke removed EXECUTE from authenticated, so
-- PostgREST returned permission denied and Analytics showed zeros plus
-- "Could not load analytics". Each function still checks ADMIN inside.

DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.admin_signups_per_day(integer)',
    'public.admin_active_students_per_day(integer)',
    'public.admin_attempts_per_day(integer)',
    'public.admin_avg_score_by_type(integer)',
    'public.admin_completion_rate(integer)',
    'public.admin_question_coverage()',
    'public.admin_open_vs_resolved_reports()',
    'public.admin_add_integrity_review(uuid, text, text)',
    'public.admin_save_integrity_retention(integer)',
    'public.admin_save_leaderboard_settings(jsonb)',
    'public.admin_save_watermark_policy(jsonb)',
    'public.admin_set_handle_blocklist(text, boolean)',
    'public.admin_set_profile_hidden(uuid, boolean)',
    'public.admin_set_user_role(uuid, text)',
    'public.suspend_user(uuid, boolean)',
    'public.rollback_import_batch(uuid)',
    'public.update_question_report(uuid, text, text)',
    'public.delete_user_data(uuid)'
  ]
  LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn);
    END IF;
  END LOOP;
END $$;
