import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Search, ChevronRight, SlidersHorizontal, Download, Eye, Layers } from 'lucide-react';
import { PortalOrPublicLayout } from '@/layouts/PortalOrPublicLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import {
  PYQ_EXAMS,
  examLabel,
  fetchPyqCatalog,
  fetchPyqLibraryStats,
  fetchPyqYearStats,
  formatFileSize,
  languageLabel,
  paperMetaLine,
  subjectLabel,
} from '@/lib/pyq';

export function PreviousYearPapersPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [yearFilter, setYearFilter] = useState(searchParams.get('year') || 'all');
  const [examFilter, setExamFilter] = useState('all');
  const [search, setSearch] = useState('');

  const { data: stats } = useQuery({
    queryKey: ['pyq-library-stats'],
    queryFn: fetchPyqLibraryStats,
  });
  const { data: yearStats } = useQuery({
    queryKey: ['pyq-year-stats'],
    queryFn: fetchPyqYearStats,
  });
  const { data: papers, isLoading, isError } = useQuery({
    queryKey: ['pyq-catalog', yearFilter, examFilter, search],
    queryFn: () => fetchPyqCatalog({
      year: yearFilter === 'all' ? null : Number(yearFilter),
      exam: examFilter === 'all' ? null : examFilter,
      query: search.trim() || null,
    }),
  });

  useEffect(() => {
    const channel = supabase
      .channel('pyq-catalog-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pyq_papers' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['pyq-catalog'] });
        void queryClient.invalidateQueries({ queryKey: ['pyq-year-stats'] });
        void queryClient.invalidateQueries({ queryKey: ['pyq-library-stats'] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const archiveYears = useMemo(() => {
    return [...new Set((yearStats ?? []).map((row) => row.year))].sort((a, b) => b - a);
  }, [yearStats]);

  const publishedYears = new Set((yearStats ?? []).map((row) => row.year));

  return (
    <PortalOrPublicLayout>
      <div className="container-app py-10">
        <div className="mb-8 rounded-3xl border border-white/10 bg-gradient-to-br from-white/[.08] to-vibe-500/[.08] p-6 sm:p-8">
          <p className="text-sm font-semibold uppercase tracking-[.18em] text-teal-300">Previous-year library</p>
          <h1 className="mt-3 text-3xl font-bold text-navy-900 govt-heading sm:text-4xl">{t('page.pyqsTitle')}</h1>
          <p className="mt-2 max-w-2xl text-navy-500">{t('page.pyqsDesc')}</p>
          <div className="mt-5 flex flex-wrap gap-3 text-sm text-navy-300">
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1">{stats?.published_papers ?? 0} published papers</span>
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1">{stats?.covered_years ?? 0} years covered</span>
            {(stats?.published_papers ?? 0) > 0 && (stats?.covered_years ?? 0) > 0 && (
              <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1">
                Published years {stats?.archive_start_year ?? '—'}–{stats?.archive_end_year ?? '—'}
              </span>
            )}
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1">View on site · Download on paid plans</span>
          </div>
        </div>

        <div className="mb-6 overflow-x-auto pb-2">
          <div className="flex min-w-max gap-2">
            <button
              type="button"
              onClick={() => setYearFilter('all')}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${yearFilter === 'all' ? 'bg-govt-500 text-white' : 'border border-white/10 bg-white/5 text-navy-300'}`}
            >
              All years
            </button>
            {archiveYears.map((year) => (
              <button
                key={year}
                type="button"
                onClick={() => setYearFilter(String(year))}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                  yearFilter === String(year)
                    ? 'bg-govt-500 text-white'
                    : publishedYears.has(year)
                      ? 'border border-teal-400/30 bg-teal-500/10 text-teal-200'
                      : 'border border-white/10 bg-white/5 text-navy-500'
                }`}
              >
                {year}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-8 rounded-2xl border border-white/10 bg-white/[.04] p-4 shadow-lg sm:p-5">
          <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-white">
            <SlidersHorizontal className="h-4 w-4 text-teal-300" aria-hidden />
            Find a paper
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <label className="flex flex-col gap-2 text-sm text-navy-300">
              Search
              <span className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Year, exam, session, or shift"
                  className="w-full rounded-xl border border-white/15 bg-white/5 py-2.5 pl-10 pr-4 text-sm text-white outline-none placeholder:text-navy-400 focus:border-teal-300"
                />
              </span>
            </label>
            <label className="flex flex-col gap-2 text-sm text-navy-300">
              Exam
              <select value={examFilter} onChange={(event) => setExamFilter(event.target.value)} className="rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-sm text-white outline-none focus:border-teal-300">
                <option value="all">All exams</option>
                {PYQ_EXAMS.map((exam) => <option key={exam.code} value={exam.code}>{exam.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-2 text-sm text-navy-300">
              Exam year
              <select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)} className="rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-sm text-white outline-none focus:border-teal-300">
                <option value="all">All years</option>
                {archiveYears.map((year) => <option key={year} value={year}>{year}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 text-sm text-navy-400">
            <span>{(papers ?? []).length} paper{(papers ?? []).length === 1 ? '' : 's'} match your filters</span>
            {(yearFilter !== 'all' || examFilter !== 'all' || search) && (
              <button type="button" onClick={() => { setYearFilter('all'); setExamFilter('all'); setSearch(''); }} className="font-semibold text-teal-300 hover:text-white">Clear filters</button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => <Skeleton key={i} className="h-48 w-full" />)}
          </div>
        ) : isError ? (
          <div className="rounded-2xl border border-red-300/20 bg-red-500/10 p-8 text-center text-red-100">The previous-year library could not be loaded right now.</div>
        ) : (papers ?? []).length === 0 ? (
          <div className="py-16 text-center">
            <Search className="mx-auto mb-3 h-12 w-12 text-navy-300" />
            <p className="text-navy-400">
              {yearFilter !== 'all' || examFilter !== 'all' || search
                ? 'No published papers match these filters yet.'
                : 'Published previous-year papers will appear here as they are added to the library.'}
            </p>
            <p className="mt-1 text-sm text-navy-400">Published papers appear here after they are added to the library. Viewing stays open. Download is available on paid plans.</p>
            {(stats?.published_papers ?? 0) === 0 && (
              <Link to="/mock-tests" className="mt-4 inline-flex text-sm font-semibold text-teal-300 hover:text-white">
                Browse published mock tests while the library is being filled
              </Link>
            )}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(papers ?? []).map((paper) => (
              <Card key={paper.id} className="group flex flex-col transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-teal-300/40 hover:shadow-card-hover">
                <CardContent className="flex flex-1 flex-col p-5">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-teal-300">{paper.year} · {examLabel(paper.exam_code)}</p>
                      <h2 className="font-bold text-navy-900">{paper.title}</h2>
                    </div>
                    <Badge variant="neutral"><FileText className="h-3 w-3" /> PDF</Badge>
                  </div>
                  <p className="text-sm text-navy-400">{paperMetaLine(paper)}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-navy-300">{subjectLabel(paper.subject_scope)}</span>
                    <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-navy-300">{languageLabel(paper.language)}</span>
                    {paper.has_answer_key && <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-navy-300">Answer key</span>}
                    {paper.has_solution && <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-navy-300">Solution</span>}
                  </div>
                  <div className="mb-4 mt-4 flex flex-wrap items-center gap-3 text-xs text-navy-500">
                    <span className="flex items-center gap-1"><Layers className="h-3.5 w-3.5" /> {paper.page_count ? `${paper.page_count} pages` : 'PDF paper'}</span>
                    <span>{formatFileSize(paper.file_size_bytes)}</span>
                    {paper.question_count ? <span>{paper.question_count} Qs</span> : null}
                  </div>
                  <div className="mt-auto grid gap-2">
                    <Link to={`/previous-year-papers/${paper.id}`}>
                      <Button variant="primary" fullWidth><Eye className="h-4 w-4" /> View paper <ChevronRight className="h-4 w-4" /></Button>
                    </Link>
                    <p className="flex items-center justify-center gap-1 text-xs text-navy-400">
                      <Download className="h-3.5 w-3.5" /> Download unlocks with a paid plan
                    </p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </PortalOrPublicLayout>
  );
}
