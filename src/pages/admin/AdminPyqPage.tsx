import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Loader2, Search, Trash2, Upload, Eye } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { parsePyqFileName } from '@/lib/pyq-filename';
import {
  PYQ_EXAMS,
  examLabel,
  formatFileSize,
  requestPyqAccess,
  safeStorageName,
  sha256File,
  slugifyPaper,
  type PyqAdminPaper,
  type PyqExamCode,
  type PyqLanguage,
  type PyqStatus,
  type PyqSubjectScope,
  type PyqYearCoverage,
} from '@/lib/pyq';

const MAX_BYTES = 50 * 1024 * 1024;
const INPUT = 'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white focus:border-govt-400 focus:outline-none';

interface DraftUpload {
  key: string;
  file: File;
  title: string;
  exam_code: PyqExamCode;
  year: number;
  session_label: string;
  shift_label: string;
  paper_code: string;
  language: PyqLanguage;
  subject_scope: PyqSubjectScope;
}

async function fetchAdminPapers(): Promise<PyqAdminPaper[]> {
  const { data, error } = await supabase
    .from('pyq_papers')
    .select('*')
    .order('year', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as PyqAdminPaper[];
}

export function AdminPyqPage() {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PyqStatus>('ALL');
  const [yearFilter, setYearFilter] = useState('all');
  const [drafts, setDrafts] = useState<DraftUpload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingPaper, setDeletingPaper] = useState<PyqAdminPaper | null>(null);

  const { data: papers, isLoading, isError, error, refetch } = useQuery({ queryKey: ['admin-pyq-papers'], queryFn: fetchAdminPapers });
  const { data: coverage, isError: coverageError, error: coverageLoadError, refetch: refetchCoverage } = useQuery({
    queryKey: ['admin-pyq-coverage'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_pyq_year_coverage');
      if (error) throw error;
      return (data ?? []) as PyqYearCoverage[];
    },
  });
  const { data: mocks } = useQuery({
    queryKey: ['admin-pyq-mocks'],
    queryFn: async () => {
      const { data, error } = await supabase.from('mock_tests').select('id, title').eq('status', 'PUBLISHED').order('title');
      if (error) throw error;
      return (data ?? []) as { id: string; title: string }[];
    },
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-pyq-papers'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-pyq-coverage'] }),
      queryClient.invalidateQueries({ queryKey: ['pyq-catalog'] }),
      queryClient.invalidateQueries({ queryKey: ['pyq-year-stats'] }),
      queryClient.invalidateQueries({ queryKey: ['pyq-library-stats'] }),
    ]);
  };

  const filtered = useMemo(() => (papers ?? []).filter((paper) => {
    if (statusFilter !== 'ALL' && paper.status !== statusFilter) return false;
    if (yearFilter !== 'all' && String(paper.year) !== yearFilter) return false;
    if (!search.trim()) return true;
    const hay = `${paper.title} ${paper.exam_code} ${paper.year} ${paper.session_label ?? ''} ${paper.shift_label ?? ''}`.toLowerCase();
    return hay.includes(search.trim().toLowerCase());
  }), [papers, search, statusFilter, yearFilter]);

  const addFiles = (files: FileList | File[]) => {
    const next: DraftUpload[] = [];
    for (const file of Array.from(files)) {
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        toast.error(`${file.name} is not a PDF.`);
        continue;
      }
      if (file.size > MAX_BYTES) {
        toast.error(`${file.name} is larger than 50 MB.`);
        continue;
      }
      const parsed = parsePyqFileName(file.name);
      next.push({
        key: `${file.name}-${file.size}-${crypto.randomUUID()}`,
        file,
        title: parsed.title,
        exam_code: parsed.exam_code,
        year: parsed.year,
        session_label: parsed.session_label ?? '',
        shift_label: parsed.shift_label ?? '',
        paper_code: parsed.paper_code ?? '',
        language: parsed.language,
        subject_scope: parsed.subject_scope,
      });
    }
    setDrafts((current) => [...next, ...current]);
  };

  const uploadDrafts = async () => {
    if (drafts.length === 0) return;
    setUploading(true);
    let uploaded = 0;
    for (const draft of drafts) {
      try {
        const checksum = await sha256File(draft.file);
        const { data: existing } = await supabase.from('pyq_papers').select('id, title').eq('checksum_sha256', checksum).maybeSingle();
        if (existing) {
          toast.error(`${draft.file.name} is already in the library as ${existing.title}.`);
          continue;
        }
        const path = `${draft.year}/${draft.exam_code}/${crypto.randomUUID()}-${safeStorageName(draft.file.name)}`;
        const { error: uploadError } = await supabase.storage.from('pyq-papers').upload(path, draft.file, {
          contentType: 'application/pdf',
          upsert: false,
        });
        if (uploadError) throw uploadError;
        const slugBase = slugifyPaper(draft);
        const { error: insertError } = await supabase.from('pyq_papers').insert({
          slug: `${slugBase}-${checksum.slice(0, 8)}`,
          title: draft.title.trim() || draft.file.name,
          exam_code: draft.exam_code,
          year: draft.year,
          session_label: draft.session_label.trim() || null,
          shift_label: draft.shift_label.trim() || null,
          paper_code: draft.paper_code.trim() || null,
          language: draft.language,
          subject_scope: draft.subject_scope,
          status: 'DRAFT',
          storage_path: path,
          file_name: draft.file.name,
          mime_type: 'application/pdf',
          file_size_bytes: draft.file.size,
          checksum_sha256: checksum,
        });
        if (insertError) {
          await supabase.storage.from('pyq-papers').remove([path]);
          throw insertError;
        }
        uploaded += 1;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Could not upload ${draft.file.name}`);
      }
    }
    setUploading(false);
    setDrafts([]);
    await refresh();
    if (uploaded > 0) toast.success(`${uploaded} paper${uploaded === 1 ? '' : 's'} uploaded as drafts.`);
  };

  const updatePaper = async (id: string, patch: Record<string, unknown>) => {
    setSavingId(id);
    const { error } = await supabase.from('pyq_papers').update(patch).eq('id', id);
    setSavingId(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refresh();
    if (!error && patch.status === 'PUBLISHED') toast.success('Paper published. It now appears in the public PYQ library.');
    else if (!error && patch.status === 'ARCHIVED') toast.success('Paper archived. It is hidden from the public library.');
  };

  const replaceFile = async (paper: PyqAdminPaper, file: File, asset: 'paper' | 'answer_key' | 'solution') => {
    if (file.size > MAX_BYTES) {
      toast.error('File is larger than 50 MB.');
      return;
    }
    setSavingId(paper.id);
    try {
      const path = `${paper.year}/${paper.exam_code}/${crypto.randomUUID()}-${safeStorageName(file.name)}`;
      const { error: uploadError } = await supabase.storage.from('pyq-papers').upload(path, file, { contentType: 'application/pdf', upsert: false });
      if (uploadError) throw uploadError;
      const patch = asset === 'paper'
        ? {
            storage_path: path,
            file_name: file.name,
            mime_type: 'application/pdf',
            file_size_bytes: file.size,
            checksum_sha256: await sha256File(file),
          }
        : asset === 'answer_key'
          ? { answer_key_path: path, answer_key_name: file.name }
          : { solution_path: path, solution_name: file.name };
      const { error } = await supabase.from('pyq_papers').update(patch).eq('id', paper.id);
      if (error) throw error;
      const oldPath = asset === 'paper' ? paper.storage_path : asset === 'answer_key' ? paper.answer_key_path : paper.solution_path;
      if (oldPath) await supabase.storage.from('pyq-papers').remove([oldPath]);
      toast.success('File updated. The live library now uses the new PDF.');
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not replace the file.');
    } finally {
      setSavingId(null);
    }
  };

  const previewPaper = async (paper: PyqAdminPaper) => {
    setSavingId(paper.id);
    try {
      const access = await requestPyqAccess(paper.id, 'view');
      window.open(access.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not preview this paper.');
    } finally {
      setSavingId(null);
    }
  };

  const removePaper = async (paper: PyqAdminPaper) => {
    setSavingId(paper.id);
    const paths = [paper.storage_path, paper.answer_key_path, paper.solution_path].filter(Boolean) as string[];
    const { error } = await supabase.from('pyq_papers').delete().eq('id', paper.id);
    if (error) {
      setSavingId(null);
      toast.error(error.message);
      return;
    }
    if (paths.length) await supabase.storage.from('pyq-papers').remove(paths);
    setSavingId(null);
    await refresh();
    toast.success('Paper removed from the library.');
  };

  const published = (papers ?? []).filter((paper) => paper.status === 'PUBLISHED').length;
  const missingYears = (coverage ?? []).filter((row) => Number(row.published_count) === 0).length;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">PYQ library</h1>
          <p className="mt-1 text-sm text-navy-300">
            Upload previous-year PDFs and publish the papers you want students to see. Published papers appear on the site immediately. Viewing stays open. Download stays on paid plans.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Card><CardContent className="p-4"><p className="text-xs text-navy-400">Published</p><p className="text-2xl font-bold text-white">{published}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-navy-400">In library</p><p className="text-2xl font-bold text-white">{(papers ?? []).length}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-navy-400">Years still empty</p><p className="text-2xl font-bold text-white">{missingYears}</p></CardContent></Card>
        </div>

        <Card>
          <CardContent className="space-y-4 p-5">
            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files); }}
              className="rounded-2xl border border-dashed border-white/20 bg-white/[.03] p-6 text-center"
            >
              <FileUp className="mx-auto h-8 w-8 text-govt-300" />
              <p className="mt-3 text-sm font-semibold text-white">Drop PDFs here or choose files</p>
              <p className="mt-1 text-xs text-navy-400">Filenames like JEE_Main_2024_Session1_Shift2.pdf are read automatically. Max 50 MB each.</p>
              <input ref={fileRef} type="file" accept="application/pdf" multiple className="sr-only" onChange={(event) => { if (event.target.files) addFiles(event.target.files); event.target.value = ''; }} />
              <Button className="mt-4" variant="outline" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Choose PDFs</Button>
            </div>

            {drafts.length > 0 && (
              <div className="space-y-3">
                {drafts.map((draft) => (
                  <div key={draft.key} className="grid gap-2 rounded-xl border border-white/10 bg-white/5 p-3 lg:grid-cols-6">
                    <input className={INPUT} value={draft.title} onChange={(e) => setDrafts((rows) => rows.map((row) => row.key === draft.key ? { ...row, title: e.target.value } : row))} />
                    <select className={INPUT} value={draft.exam_code} onChange={(e) => setDrafts((rows) => rows.map((row) => row.key === draft.key ? { ...row, exam_code: e.target.value as PyqExamCode } : row))}>
                      {PYQ_EXAMS.map((exam) => <option key={exam.code} value={exam.code}>{exam.label}</option>)}
                    </select>
                    <input className={INPUT} type="number" value={draft.year} onChange={(e) => setDrafts((rows) => rows.map((row) => row.key === draft.key ? { ...row, year: Number(e.target.value) } : row))} />
                    <input className={INPUT} placeholder="Session" value={draft.session_label} onChange={(e) => setDrafts((rows) => rows.map((row) => row.key === draft.key ? { ...row, session_label: e.target.value } : row))} />
                    <input className={INPUT} placeholder="Shift" value={draft.shift_label} onChange={(e) => setDrafts((rows) => rows.map((row) => row.key === draft.key ? { ...row, shift_label: e.target.value } : row))} />
                    <div className="flex items-center justify-between gap-2 text-xs text-navy-400">
                      <span className="truncate">{draft.file.name}</span>
                      <button type="button" onClick={() => setDrafts((rows) => rows.filter((row) => row.key !== draft.key))} className="text-navy-300 hover:text-white">Remove</button>
                    </div>
                  </div>
                ))}
                <Button onClick={() => void uploadDrafts()} loading={uploading}>Upload {drafts.length} draft{drafts.length === 1 ? '' : 's'}</Button>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-3 md:grid-cols-3">
          <label className="relative md:col-span-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
            <input className={`${INPUT} pl-10`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search library" />
          </label>
          <select className={INPUT} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'ALL' | PyqStatus)}>
            <option value="ALL">All statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="PUBLISHED">Published</option>
            <option value="ARCHIVED">Archived</option>
          </select>
          <select className={INPUT} value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
            <option value="all">All years</option>
            {(coverage ?? []).map((row) => <option key={row.year} value={row.year}>{row.year} · {row.published_count} published</option>)}
          </select>
        </div>

        {isError || coverageError ? (
          <ErrorState
            title="Could not load the PYQ library"
            description={(error instanceof Error ? error.message : coverageLoadError instanceof Error ? coverageLoadError.message : undefined)}
            action={<Button variant="secondary" onClick={() => { void refetch(); void refetchCoverage(); }}>Try again</Button>}
          />
        ) : isLoading ? <Skeleton className="h-64 w-full" /> : filtered.length === 0 ? (
          <p className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-sm text-navy-300">No papers in this view yet.</p>
        ) : (
          <div className="space-y-3">
            {filtered.map((paper) => (
              <Card key={paper.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-white">{paper.title}</p>
                      <p className="text-xs text-navy-400">{examLabel(paper.exam_code)} · {paper.year} · {formatFileSize(paper.file_size_bytes)}</p>
                    </div>
                    <Badge variant={paper.status === 'PUBLISHED' ? 'success' : 'neutral'}>{paper.status}</Badge>
                  </div>
                  <div className="grid gap-2 md:grid-cols-4">
                    <input className={INPUT} defaultValue={paper.title} onBlur={(e) => { if (e.target.value !== paper.title) void updatePaper(paper.id, { title: e.target.value }); }} />
                    <select className={INPUT} value={paper.status} onChange={(e) => void updatePaper(paper.id, { status: e.target.value })} disabled={savingId === paper.id}>
                      <option value="DRAFT">Draft</option>
                      <option value="PUBLISHED">Published</option>
                      <option value="ARCHIVED">Archived</option>
                    </select>
                    <select className={INPUT} value={paper.mock_test_id ?? ''} onChange={(e) => void updatePaper(paper.id, { mock_test_id: e.target.value || null })}>
                      <option value="">No linked mock</option>
                      {(mocks ?? []).map((mock) => <option key={mock.id} value={mock.id}>{mock.title}</option>)}
                    </select>
                    <input className={INPUT} type="number" placeholder="Pages" defaultValue={paper.page_count ?? ''} onBlur={(e) => void updatePaper(paper.id, { page_count: e.target.value ? Number(e.target.value) : null })} />
                  </div>
                  <div className="grid gap-2 md:grid-cols-3 lg:grid-cols-6">
                    <select className={INPUT} value={paper.exam_code} onChange={(e) => void updatePaper(paper.id, { exam_code: e.target.value })}>
                      {PYQ_EXAMS.map((exam) => <option key={exam.code} value={exam.code}>{exam.label}</option>)}
                    </select>
                    <input className={INPUT} type="number" defaultValue={paper.year} onBlur={(e) => { const year = Number(e.target.value); if (year && year !== paper.year) void updatePaper(paper.id, { year }); }} />
                    <input className={INPUT} placeholder="Session" defaultValue={paper.session_label ?? ''} onBlur={(e) => { if ((e.target.value || null) !== (paper.session_label ?? null)) void updatePaper(paper.id, { session_label: e.target.value || null }); }} />
                    <input className={INPUT} placeholder="Shift" defaultValue={paper.shift_label ?? ''} onBlur={(e) => { if ((e.target.value || null) !== (paper.shift_label ?? null)) void updatePaper(paper.id, { shift_label: e.target.value || null }); }} />
                    <select className={INPUT} value={paper.language} onChange={(e) => void updatePaper(paper.id, { language: e.target.value })}>
                      <option value="EN">English</option>
                      <option value="HI">Hindi</option>
                      <option value="EN_HI">English + Hindi</option>
                    </select>
                    <select className={INPUT} value={paper.subject_scope} onChange={(e) => void updatePaper(paper.id, { subject_scope: e.target.value })}>
                      <option value="FULL">Full paper</option>
                      <option value="PHYSICS">Physics</option>
                      <option value="CHEMISTRY">Chemistry</option>
                      <option value="MATHEMATICS">Mathematics</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => void previewPaper(paper)} disabled={savingId === paper.id}>
                      <Eye className="h-4 w-4" /> Preview
                    </Button>
                    <label className="cursor-pointer rounded-lg border border-white/10 px-3 py-2 text-xs text-navy-200 hover:bg-white/5">
                      Replace paper
                      <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) void replaceFile(paper, file, 'paper'); e.target.value = ''; }} />
                    </label>
                    <label className="cursor-pointer rounded-lg border border-white/10 px-3 py-2 text-xs text-navy-200 hover:bg-white/5">
                      {paper.answer_key_path ? 'Replace answer key' : 'Add answer key'}
                      <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) void replaceFile(paper, file, 'answer_key'); e.target.value = ''; }} />
                    </label>
                    <label className="cursor-pointer rounded-lg border border-white/10 px-3 py-2 text-xs text-navy-200 hover:bg-white/5">
                      {paper.solution_path ? 'Replace solution' : 'Add solution'}
                      <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) void replaceFile(paper, file, 'solution'); e.target.value = ''; }} />
                    </label>
                    {savingId === paper.id && <Loader2 className="h-4 w-4 animate-spin text-navy-300" />}
                    <Button variant="ghost" size="sm" onClick={() => setDeletingPaper(paper)}><Trash2 className="h-4 w-4" /> Delete</Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={!!deletingPaper}
        onClose={() => setDeletingPaper(null)}
        onConfirm={() => { const paper = deletingPaper; if (paper) void removePaper(paper); }}
        title="Delete this paper?"
        message={deletingPaper ? `“${deletingPaper.title}” and its stored PDFs will be removed from the library.` : ''}
        confirmLabel="Delete paper"
        destructive
      />
    </AdminLayout>
  );
}
