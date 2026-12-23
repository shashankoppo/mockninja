-- Production still had the original Gemini seed. This stack generates through LiteLLM.

INSERT INTO public.platform_settings (key, value)
VALUES (
  'AI_PROVIDER_SETTINGS',
  jsonb_build_object(
    'provider', 'litellm',
    'model', 'gpt-4o-mini',
    'input_paise_per_million', 2500,
    'output_paise_per_million', 21000
  )
)
ON CONFLICT (key) DO UPDATE
SET value = jsonb_set(
      coalesce(public.platform_settings.value, '{}'::jsonb),
      '{provider}',
      '"litellm"'::jsonb,
      true
    ),
    updated_at = now();
