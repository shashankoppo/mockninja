-- Subjects and chapters use integer ids with no default, so the admin
-- "add" buttons inserted a null id and failed. Give each table a sequence.

CREATE SEQUENCE IF NOT EXISTS public.subjects_id_seq;
SELECT setval(
  'public.subjects_id_seq',
  COALESCE((SELECT MAX(id) FROM public.subjects), 0) + 1,
  false
);
ALTER TABLE public.subjects ALTER COLUMN id SET DEFAULT nextval('public.subjects_id_seq');
ALTER SEQUENCE public.subjects_id_seq OWNED BY public.subjects.id;

CREATE SEQUENCE IF NOT EXISTS public.chapters_id_seq;
SELECT setval(
  'public.chapters_id_seq',
  COALESCE((SELECT MAX(id) FROM public.chapters), 0) + 1,
  false
);
ALTER TABLE public.chapters ALTER COLUMN id SET DEFAULT nextval('public.chapters_id_seq');
ALTER SEQUENCE public.chapters_id_seq OWNED BY public.chapters.id;
