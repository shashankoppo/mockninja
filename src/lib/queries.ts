import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { ChapterWithSubject, QuestionWithChapter, MockTestWithCount, ImportBatch } from '@/lib/types';
import { firstRelation, relationCount } from '@/lib/nested';
import { hidePersonalCatalog } from '@/lib/public-catalog';

export function useSubjects() {
  return useQuery({
    queryKey: ['subjects'],
    queryFn: async () => {
      const { data, error } = await supabase.from('subjects').select('id, name').order('id');
      if (error) throw error;
      return data;
    },
  });
}

export function useChapters(subjectId?: number) {
  return useQuery({
    queryKey: ['chapters', subjectId],
    queryFn: async () => {
      let query = supabase
        .from('chapters')
        .select('id, subject_id, name, class_level, ordinal, subject:subject_id(name)')
        .order('subject_id')
        .order('ordinal');
      if (subjectId) query = query.eq('subject_id', subjectId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map((row) => ({
        ...row,
        subject: firstRelation(row.subject as { id?: number; name: string } | { id?: number; name: string }[] | null) ?? { id: row.subject_id, name: 'Subject' },
      })) as ChapterWithSubject[];
    },
  });
}

export function useQuestions(filters?: {
  chapterId?: number;
  subjectId?: number;
  status?: string;
  difficulty?: string;
  type?: string;
}) {
  return useQuery({
    queryKey: ['questions', filters],
    queryFn: async () => {
      const subjectId = Number(filters?.subjectId);
      const chapterId = Number(filters?.chapterId);
      const chapterEmbed = Number.isFinite(subjectId) && subjectId > 0
        ? 'chapter:chapter_id!inner ( id, name, subject_id, subject:subject_id ( name ) )'
        : 'chapter:chapter_id ( id, name, subject_id, subject:subject_id ( name ) )';
      let query = supabase
        .from('questions')
        .select(`
          id, chapter_id, type, difficulty, statement_tex, options_json, answer_json,
          tolerance, solution_tex, review_status, source, created_at, reviewed_by, image_path,
          licence, source_reference,
          ${chapterEmbed}
        `)
        .order('created_at', { ascending: false });

      if (Number.isFinite(chapterId) && chapterId > 0) query = query.eq('chapter_id', chapterId);
      if (filters?.status) query = query.eq('review_status', filters.status);
      if (filters?.difficulty) query = query.eq('difficulty', filters.difficulty);
      if (filters?.type) query = query.eq('type', filters.type);
      if (Number.isFinite(subjectId) && subjectId > 0) {
        query = query.filter('chapter.subject_id', 'eq', subjectId);
      }

      const { data, error } = await query;
      if (error) throw error;
      return (data || []).map((q) => {
        const chapter = firstRelation(q.chapter as { id: number; name: string; subject_id: number; subject: { name: string } | { name: string }[] } | { id: number; name: string; subject_id: number; subject: { name: string } | { name: string }[] }[] | null);
        const subject = firstRelation(chapter?.subject ?? null);
        return {
          ...q,
          chapter: { id: chapter?.id ?? q.chapter_id, name: chapter?.name ?? 'Chapter', subject_id: chapter?.subject_id ?? 0 },
          subject_name: subject?.name ?? 'Subject',
        };
      }) as QuestionWithChapter[];
    },
  });
}

export function useMockTests(filters?: { status?: string; visibility?: string }) {
  return useQuery({
    queryKey: ['mock-tests', filters],
    queryFn: async () => {
      let query = supabase
        .from('mock_tests')
        .select(`
          id, title, category, mode, duration_min, total_marks, access, status,
          kind, visibility, marking_scheme, created_at, question_paper_path,
          mock_test_questions(count)
        `)
        .order('created_at', { ascending: false });

      if (filters?.status) query = query.eq('status', filters.status);
      if (filters?.visibility) query = query.eq('visibility', filters.visibility);

      const { data, error } = await query;
      if (error) throw error;
      return (data || []).map((m) => ({
        ...m,
        question_count: relationCount(m.mock_test_questions as { count: number }[] | { count: number } | null),
      })) as MockTestWithCount[];
    },
  });
}

export function usePublishedMocks() {
  return useQuery({
    queryKey: ['mock-tests', { status: 'PUBLISHED', visibility: 'PUBLIC', kind: 'STANDARD' }],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('mock_tests')
        .select(`
          id, title, category, mode, duration_min, total_marks, access, status,
          kind, visibility, marking_scheme, created_at, question_paper_path,
          mock_test_questions(count)
        `)
        .eq('status', 'PUBLISHED')
        .eq('visibility', 'PUBLIC')
        .eq('kind', 'STANDARD')
        .is('owner_user_id', null)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return hidePersonalCatalog((data || []).map((m) => ({
        ...m,
        question_count: relationCount(m.mock_test_questions as { count: number }[] | { count: number } | null),
      })) as MockTestWithCount[]);
    },
  });
}

export function useMockTest(id: string | undefined) {
  return useQuery({
    queryKey: ['mock-test', id],
    queryFn: async () => {
      if (!id) throw new Error('No id');
      const { data, error } = await supabase
        .from('mock_tests')
        .select('id, title, category, mode, duration_min, total_marks, access, status, kind, visibility, marking_scheme, created_at')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!id,
  });
}

export function useMockTestQuestionCount(id: string | undefined) {
  return useQuery({
    queryKey: ['mock-test-question-count', id],
    queryFn: async () => {
      if (!id) throw new Error('No id');
      const { count, error } = await supabase
        .from('mock_test_questions')
        .select('question_id', { count: 'exact', head: true })
        .eq('mock_test_id', id);
      if (error) throw error;
      return count;
    },
    enabled: !!id,
  });
}

export function useMockTestSections(id: string | undefined) {
  return useQuery({
    queryKey: ['mock-test-sections', id],
    queryFn: async () => {
      if (!id) throw new Error('No id');
      const rpc = await supabase.rpc('public_mock_question_types', { p_mock_id: id }).maybeSingle();
      if (!rpc.error && rpc.data) {
        const row = rpc.data as { mcq: number; numerical: number; total: number };
        return { mcq: row.mcq ?? 0, numerical: row.numerical ?? 0, total: row.total ?? 0 };
      }

      const { data, error } = await supabase
        .from('mock_test_questions')
        .select('question_id, section')
        .eq('mock_test_id', id);
      if (error) throw error;

      const { data: questions } = await supabase
        .from('questions')
        .select('id, type')
        .in('id', (data || []).map((d) => d.question_id));

      const typeMap = new Map((questions || []).map((q) => [q.id, q.type]));
      let mcqCount = 0;
      let numericalCount = 0;
      for (const mtq of data || []) {
        const type = typeMap.get(mtq.question_id);
        if (type === 'MCQ') mcqCount++;
        else if (type === 'NUMERICAL') numericalCount++;
      }
      return { mcq: mcqCount, numerical: numericalCount, total: mcqCount + numericalCount };
    },
    enabled: !!id,
  });
}

export interface PagedQuestionsParams {
  page: number;
  pageSize: number;
  search?: string;
  subjectId?: number;
  chapterId?: number;
  status?: string;
  difficulty?: string;
  type?: string;
  licence?: string;
  source?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export interface PagedQuestionsResult {
  items: QuestionWithChapter[];
  total: number;
}

export type QuestionFilterParams = Omit<PagedQuestionsParams, 'page' | 'pageSize'>;

const QUESTION_SELECT = `
  id, chapter_id, type, difficulty, statement_tex, options_json, answer_json,
  tolerance, solution_tex, review_status, source, created_at, reviewed_by, image_path,
  licence, source_reference,
  chapter:chapter_id ( id, name, subject_id, subject:subject_id ( name ) )
`;

async function buildQuestionsQuery(params: QuestionFilterParams) {
  const {
    search, subjectId, chapterId, status, difficulty,
    type, licence, source, sortBy = 'created_at', sortDir = 'desc',
  } = params;
  const subject = Number(subjectId);
  const select = Number.isFinite(subject) && subject > 0
    ? QUESTION_SELECT.replace('chapter:chapter_id (', 'chapter:chapter_id!inner (')
    : QUESTION_SELECT;
  let query = supabase.from('questions').select(select, { count: 'exact' });

  if (search) {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search)) {
      query = query.eq('id', search);
    } else {
      const safe = search.replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      if (safe) {
        const { data: matchingChapters } = await supabase
          .from('chapters')
          .select('id')
          .ilike('name', `%${safe}%`);
        const chapterIds = (matchingChapters || []).map((chapter) => chapter.id);
        if (chapterIds.length > 0) {
          query = query.or(`statement_tex.ilike.%${safe}%,chapter_id.in.(${chapterIds.join(',')})`);
        } else {
          query = query.ilike('statement_tex', `%${safe}%`);
        }
      }
    }
  }
  const chapter = Number(chapterId);
  if (Number.isFinite(chapter) && chapter > 0) query = query.eq('chapter_id', chapter);
  if (status) query = query.eq('review_status', status);
  if (difficulty) query = query.eq('difficulty', difficulty);
  if (type) query = query.eq('type', type);
  if (licence) query = query.eq('licence', licence);
  if (source) query = query.eq('source', source);
  if (Number.isFinite(subject) && subject > 0) query = query.filter('chapter.subject_id', 'eq', subject);

  const validSort = ['created_at', 'type', 'difficulty', 'review_status', 'source', 'licence'].includes(sortBy) ? sortBy : 'created_at';
  return {
    query: query
      .order(validSort, { ascending: sortDir === 'asc' })
      .order('id', { ascending: true }),
  };
}

function mapQuestionRows<T extends { chapter: unknown; chapter_id: number }>(data: T[]): QuestionWithChapter[] {
  return data.map((q) => {
    const chapter = firstRelation(q.chapter as { id: number; name: string; subject_id: number; subject: { name: string } | { name: string }[] } | { id: number; name: string; subject_id: number; subject: { name: string } | { name: string }[] }[] | null);
    const subject = firstRelation(chapter?.subject ?? null);
    return {
      ...q,
      chapter: { id: chapter?.id ?? q.chapter_id, name: chapter?.name ?? 'Chapter', subject_id: chapter?.subject_id ?? 0 },
      subject_name: subject?.name ?? 'Subject',
    };
  }) as unknown as QuestionWithChapter[];
}

export async function fetchAllQuestionsForExport(params: QuestionFilterParams): Promise<QuestionWithChapter[]> {
  const batchSize = 1000;
  const rows: QuestionWithChapter[] = [];
  for (let from = 0; ; from += batchSize) {
    const { query } = await buildQuestionsQuery(params);
    const { data, error } = await query.range(from, from + batchSize - 1);
    if (error) throw error;
    const batch = mapQuestionRows((data ?? []) as unknown as Array<{ chapter: unknown; chapter_id: number }>);
    rows.push(...batch);
    if (batch.length < batchSize) break;
  }
  return rows;
}

export function usePagedQuestions(params: PagedQuestionsParams) {
  return useQuery({
    queryKey: ['questions-paged', params],
    queryFn: async () => {
      const { page, pageSize } = params;
      const from = (page - 1) * pageSize;
      const { query } = await buildQuestionsQuery(params);
      const { data, error, count } = await query.range(from, from + pageSize - 1);
      if (error) throw error;
      return { items: mapQuestionRows((data ?? []) as unknown as Array<{ chapter: unknown; chapter_id: number }>), total: count ?? 0 } as PagedQuestionsResult;
    },
    placeholderData: (prev) => prev,
  });
}

export function useImportBatches() {
  return useQuery({
    queryKey: ['import-batches'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('import_batches')
        .select('id, created_by, file_name, rows_total, rows_ok, rows_failed, status, created_at')
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      return data as ImportBatch[];
    },
  });
}

export function useQuestionCounts() {
  return useQuery({
    queryKey: ['question-counts'],
    queryFn: async () => {
      const { count: total } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true });
      const { count: published } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('review_status', 'PUBLISHED');
      const { count: draft } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('review_status', 'DRAFT');
      const { count: review } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('review_status', 'REVIEW');
      const { count: mcq } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('type', 'MCQ');
      const { count: numerical } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('type', 'NUMERICAL');
      const { count: unknownLicence } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('licence', 'UNKNOWN');
      return {
        total: total ?? 0,
        published: published ?? 0,
        draft: draft ?? 0,
        review: review ?? 0,
        mcq: mcq ?? 0,
        numerical: numerical ?? 0,
        unknownLicence: unknownLicence ?? 0,
      };
    },
  });
}

export interface PublicSettings {
  site_name?: string;
  tagline?: string;
  support_email?: string;
  default_language?: string;
  seo_title?: string;
  seo_description?: string;
  share_image?: string;
  legal_entity_name?: string;
  gstin?: string;
  billing_address?: string;
  copyright_line?: string;
  grievance_officer_name?: string;
  grievance_officer_email?: string;
  contact_desks?: Array<{
    label: string;
    type: string;
    email: string;
    phone: string;
    whatsapp: string;
    hours: string;
    address: string;
    response_time: string;
  }>;
  social_links?: Array<{ platform: string; url: string }>;
}

export function usePublicSettings() {
  return useQuery<PublicSettings>({
    queryKey: ['public-settings'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_public_settings');
      if (error) throw error;
      return (data ?? {}) as PublicSettings;
    },
    staleTime: 5 * 60 * 1000,
  });
}
