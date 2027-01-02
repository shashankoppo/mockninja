import { supabase } from '@/lib/supabase';

export const PYQ_EXAMS = [
  { code: 'JEE_MAIN', label: 'JEE Main' },
  { code: 'JEE_ADVANCED', label: 'JEE Advanced' },
  { code: 'AIEEE', label: 'AIEEE' },
  { code: 'IIT_JEE', label: 'IIT-JEE' },
] as const;

export type PyqExamCode = (typeof PYQ_EXAMS)[number]['code'];
export type PyqStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type PyqLanguage = 'EN' | 'HI' | 'EN_HI';
export type PyqSubjectScope = 'FULL' | 'PHYSICS' | 'CHEMISTRY' | 'MATHEMATICS';
export type PyqAsset = 'paper' | 'answer_key' | 'solution';

export interface PyqCatalogPaper {
  id: string;
  slug: string;
  title: string;
  exam_code: PyqExamCode;
  year: number;
  session_label: string | null;
  shift_label: string | null;
  paper_code: string | null;
  exam_date: string | null;
  language: PyqLanguage;
  subject_scope: PyqSubjectScope;
  duration_min: number | null;
  total_marks: number | null;
  question_count: number | null;
  page_count: number | null;
  file_size_bytes: number | null;
  has_answer_key: boolean;
  has_solution: boolean;
  mock_test_id: string | null;
  published_at: string | null;
  updated_at: string;
}

export interface PyqAdminPaper extends PyqCatalogPaper {
  status: PyqStatus;
  storage_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  checksum_sha256: string | null;
  answer_key_path: string | null;
  answer_key_name: string | null;
  solution_path: string | null;
  solution_name: string | null;
  notes: string | null;
  created_at: string;
}

export interface PyqYearStat {
  year: number;
  paper_count: number;
  exam_codes: string[];
}

export interface PyqLibraryStats {
  published_papers: number;
  covered_years: number;
  archive_start_year: number;
  archive_end_year: number;
  latest_published_at: string | null;
}

export interface PyqYearCoverage {
  year: number;
  draft_count: number;
  published_count: number;
  archived_count: number;
}

export function examLabel(code: string): string {
  return PYQ_EXAMS.find((exam) => exam.code === code)?.label ?? code;
}

export function languageLabel(code: string): string {
  if (code === 'HI') return 'Hindi';
  if (code === 'EN_HI') return 'English + Hindi';
  return 'English';
}

export function subjectLabel(code: string): string {
  if (code === 'PHYSICS') return 'Physics';
  if (code === 'CHEMISTRY') return 'Chemistry';
  if (code === 'MATHEMATICS') return 'Mathematics';
  return 'Full paper';
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function paperMetaLine(paper: Pick<PyqCatalogPaper, 'exam_code' | 'year' | 'session_label' | 'shift_label' | 'paper_code' | 'language'>): string {
  return [
    examLabel(paper.exam_code),
    String(paper.year),
    paper.session_label,
    paper.shift_label,
    paper.paper_code,
    paper.language !== 'EN' ? languageLabel(paper.language) : null,
  ].filter(Boolean).join(' · ');
}

export function slugifyPaper(parts: {
  exam_code: string;
  year: number;
  session_label?: string | null;
  shift_label?: string | null;
  paper_code?: string | null;
  language?: string | null;
  subject_scope?: string | null;
}): string {
  return [
    parts.exam_code,
    parts.year,
    parts.session_label,
    parts.shift_label,
    parts.paper_code,
    parts.language && parts.language !== 'EN' ? parts.language : null,
    parts.subject_scope && parts.subject_scope !== 'FULL' ? parts.subject_scope : null,
  ]
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export async function fetchPyqCatalog(filters?: { year?: number | null; exam?: string | null; query?: string | null }): Promise<PyqCatalogPaper[]> {
  const { data, error } = await supabase.rpc('public_pyq_catalog', {
    p_year: filters?.year ?? null,
    p_exam_code: filters?.exam || null,
    p_query: filters?.query || null,
  });
  if (error) throw error;
  return (data ?? []) as PyqCatalogPaper[];
}

export async function fetchPyqPaper(id: string): Promise<PyqCatalogPaper | null> {
  const { data, error } = await supabase.rpc('public_pyq_paper', { p_id: id });
  if (error) throw error;
  const rows = (data ?? []) as PyqCatalogPaper[];
  return rows[0] ?? null;
}

export async function fetchPyqYearStats(): Promise<PyqYearStat[]> {
  const { data, error } = await supabase.rpc('public_pyq_year_stats');
  if (error) throw error;
  return (data ?? []) as PyqYearStat[];
}

export async function fetchPyqLibraryStats(): Promise<PyqLibraryStats | null> {
  const { data, error } = await supabase.rpc('public_pyq_library_stats');
  if (error) throw error;
  const rows = (data ?? []) as PyqLibraryStats[];
  return rows[0] ?? null;
}

export async function requestPyqAccess(paperId: string, intent: 'view' | 'download', asset: PyqAsset = 'paper') {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token || import.meta.env.VITE_SUPABASE_ANON_KEY;
  const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/pyq-access`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ paper_id: paperId, intent, asset }),
  });
  const payload = await response.json().catch(() => ({})) as {
    url?: string;
    file_name?: string;
    error?: string;
    code?: string;
    can_download?: boolean;
  };
  if (!response.ok || !payload.url) {
    const error = new Error(payload.error || 'Could not open this paper.') as Error & { code?: string; status?: number };
    error.code = payload.code;
    error.status = response.status;
    throw error;
  }
  if (intent === 'view') {
    const fileResponse = await fetch(payload.url, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
      },
    });
    if (!fileResponse.ok) {
      const fileError = await fileResponse.json().catch(() => ({})) as { error?: string };
      throw new Error(fileError.error || 'Could not open this paper.');
    }
    const blob = await fileResponse.blob();
    return {
      url: URL.createObjectURL(blob),
      file_name: payload.file_name || 'paper.pdf',
      can_download: Boolean(payload.can_download),
    };
  }
  return payload as { url: string; file_name: string; can_download: boolean };
}

export async function sha256File(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function safeStorageName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120);
}
