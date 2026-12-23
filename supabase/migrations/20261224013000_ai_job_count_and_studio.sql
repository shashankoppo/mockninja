-- Keep AI job rows aligned with the admin generation limit.
ALTER TABLE public.ai_generation_jobs DROP CONSTRAINT IF EXISTS ai_generation_jobs_requested_count_check;
ALTER TABLE public.ai_generation_jobs
  ADD CONSTRAINT ai_generation_jobs_requested_count_check
  CHECK (requested_count BETWEEN 1 AND 30);
