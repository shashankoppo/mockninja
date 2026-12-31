-- Staff-managed extra instructions for AI question generation.
-- Safe to apply even if 20261231180000 already inserted AI_PROMPT_SETTINGS.

INSERT INTO public.platform_settings (key, value)
SELECT 'AI_PROMPT_SETTINGS', jsonb_build_object('student_instructions', '', 'admin_instructions', '')
WHERE NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'AI_PROMPT_SETTINGS');

CREATE OR REPLACE FUNCTION public.admin_save_ai_prompt_settings(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_before jsonb;
  v_after jsonb;
  v_student text := left(btrim(COALESCE(p_settings->>'student_instructions', '')), 1200);
  v_admin text := left(btrim(COALESCE(p_settings->>'admin_instructions', '')), 1200);
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;

  SELECT value INTO v_before FROM public.platform_settings WHERE key = 'AI_PROMPT_SETTINGS';

  v_after := jsonb_build_object(
    'student_instructions', v_student,
    'admin_instructions', v_admin
  );

  INSERT INTO public.platform_settings (key, value, updated_at, updated_by)
  VALUES ('AI_PROMPT_SETTINGS', v_after, now(), auth.uid())
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();

  INSERT INTO public.audit_log (actor_id, action, target, before_value, after_value)
  VALUES (auth.uid(), 'AI_PROMPT_SETTINGS_SAVED', 'AI_PROMPT_SETTINGS', v_before, v_after);

  RETURN v_after;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_save_ai_prompt_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_ai_prompt_settings(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
