-- The LiteLLM cutover changed provider but left the original Gemini model id.
-- Generation must use a LiteLLM model name, not gemini-2.5-flash.

UPDATE public.platform_settings
SET value = jsonb_set(
      jsonb_set(
        coalesce(value, '{}'::jsonb),
        '{provider}',
        '"litellm"'::jsonb,
        true
      ),
      '{model}',
      '"gpt-4o-mini"'::jsonb,
      true
    ),
    updated_at = now()
WHERE key = 'AI_PROVIDER_SETTINGS'
  AND (
    coalesce(value->>'provider', '') IS DISTINCT FROM 'litellm'
    OR coalesce(value->>'model', '') ILIKE 'gemini%'
    OR coalesce(value->>'model', '') ILIKE 'models/gemini%'
  );
