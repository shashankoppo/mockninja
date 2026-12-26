-- Personal practice papers must stay off the public catalog even if an
-- older insert left them PUBLIC.

UPDATE public.mock_tests
SET visibility = 'PRIVATE'
WHERE kind IN ('MISTAKE_REATTEMPT', 'CUSTOM_TOPICS', 'DAILY_TARGET', 'AI_STUDIO')
  AND visibility IS DISTINCT FROM 'PRIVATE';
