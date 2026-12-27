import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Lock, Play } from 'lucide-react';
import { PortalOrPublicLayout } from '@/layouts/PortalOrPublicLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PyqPdfViewer } from '@/components/pyq/PyqPdfViewer';
import { useAuth } from '@/lib/auth';
import { fetchHasPaidAccess } from '@/lib/revision';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import {
  examLabel,
  fetchPyqPaper,
  formatFileSize,
  languageLabel,
  paperMetaLine,
  requestPyqAccess,
  subjectLabel,
  type PyqAsset,
} from '@/lib/pyq';

export function PyqPaperPage() {
  const { paperId } = useParams();
  const { user, profile } = useAuth();
  const queryClient = useQueryClient();
  const [asset, setAsset] = useState<PyqAsset>('paper');
  const [downloading, setDownloading] = useState(false);

  const { data: paper, isLoading, isError } = useQuery({
    queryKey: ['pyq-paper', paperId],
    queryFn: () => fetchPyqPaper(paperId!),
    enabled: Boolean(paperId),
  });

  const { data: hasPaid, isLoading: paidLoading, isError: paidError } = useQuery({
    queryKey: ['pyq-paid-access', user?.id],
    queryFn: () => fetchHasPaidAccess(user!.id),
    enabled: Boolean(user?.id),
  });
  const canViewKeys = Boolean(profile?.role === 'ADMIN' || hasPaid);

  const { data: view, isLoading: viewLoading, error: viewError, refetch } = useQuery({
    queryKey: ['pyq-view', paperId, asset],
    queryFn: () => requestPyqAccess(paperId!, 'view', asset),
    enabled: Boolean(paperId && paper),
    staleTime: 45_000,
    refetchInterval: 60_000,
  });

  useEffect(() => {
    const channel = supabase
      .channel(`pyq-paper-${paperId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pyq_papers', filter: `id=eq.${paperId}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ['pyq-paper', paperId] });
        void queryClient.invalidateQueries({ queryKey: ['pyq-view', paperId] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [paperId, queryClient]);

  const canDownload = Boolean(canViewKeys || view?.can_download);

  const handleDownload = async (nextAsset: PyqAsset = 'paper') => {
    if (!paperId) return;
    if (!user) {
      toast.error('Sign in with a paid plan to download this paper.');
      return;
    }
    setDownloading(true);
    try {
      const file = await requestPyqAccess(paperId, 'download', nextAsset);
      const link = document.createElement('a');
      link.href = file.url;
      link.download = file.file_name;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Download is available on paid plans.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <PortalOrPublicLayout>
      <div className="container-app py-8">
        <Link to="/previous-year-papers" className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-teal-300 hover:text-white">
          <ArrowLeft className="h-4 w-4" /> Back to library
        </Link>

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : isError || !paper ? (
          <div className="rounded-2xl border border-red-300/20 bg-red-500/10 p-8 text-center text-red-100">
            This paper is not available.
          </div>
        ) : (
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div>
              {viewLoading ? (
                <Skeleton className="h-[70vh] w-full" />
              ) : viewError || !view?.url ? (
                <div className="rounded-2xl border border-red-300/20 bg-red-500/10 p-8 text-center text-red-100">
                  <p>{viewError instanceof Error ? viewError.message : 'The paper could not be opened.'}</p>
                  <Button className="mt-4" variant="outline" onClick={() => void refetch()}>Try again</Button>
                </div>
              ) : (
                <PyqPdfViewer url={view.url} title={paper.title} />
              )}
            </div>

            <aside className="space-y-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-teal-300">{paper.year} · {examLabel(paper.exam_code)}</p>
                <h1 className="mt-2 text-2xl font-bold text-white">{paper.title}</h1>
                <p className="mt-2 text-sm text-navy-300">{paperMetaLine(paper)}</p>
                <dl className="mt-4 space-y-2 text-sm text-navy-300">
                  <div className="flex justify-between gap-3"><dt>Subject</dt><dd className="text-white">{subjectLabel(paper.subject_scope)}</dd></div>
                  <div className="flex justify-between gap-3"><dt>Language</dt><dd className="text-white">{languageLabel(paper.language)}</dd></div>
                  <div className="flex justify-between gap-3"><dt>Pages</dt><dd className="text-white">{paper.page_count ?? '—'}</dd></div>
                  <div className="flex justify-between gap-3"><dt>File</dt><dd className="text-white">{formatFileSize(paper.file_size_bytes)}</dd></div>
                  {paper.duration_min ? <div className="flex justify-between gap-3"><dt>Duration</dt><dd className="text-white">{paper.duration_min} min</dd></div> : null}
                  {paper.total_marks ? <div className="flex justify-between gap-3"><dt>Marks</dt><dd className="text-white">{paper.total_marks}</dd></div> : null}
                </dl>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                <p className="text-sm font-semibold text-white">Read on site</p>
                <div className="mt-3 grid gap-2">
                  <Button variant={asset === 'paper' ? 'primary' : 'outline'} onClick={() => setAsset('paper')}>Question paper</Button>
                  {paper.has_answer_key && (
                    <Button
                      variant={asset === 'answer_key' ? 'primary' : 'outline'}
                      onClick={() => {
                        if (paidLoading) return;
                        if (paidError) {
                          toast.error('Could not confirm plan access. Try again.');
                          return;
                        }
                        if (!canViewKeys) {
                          toast.error('Answer keys are available on paid plans.');
                          return;
                        }
                        setAsset('answer_key');
                      }}
                    >
                      {!canViewKeys && <Lock className="h-4 w-4" />} Answer key
                    </Button>
                  )}
                  {paper.has_solution && (
                    <Button
                      variant={asset === 'solution' ? 'primary' : 'outline'}
                      onClick={() => {
                        if (paidLoading) return;
                        if (paidError) {
                          toast.error('Could not confirm plan access. Try again.');
                          return;
                        }
                        if (!canViewKeys) {
                          toast.error('Solutions are available on paid plans.');
                          return;
                        }
                        setAsset('solution');
                      }}
                    >
                      {!canViewKeys && <Lock className="h-4 w-4" />} Solution
                    </Button>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                <p className="text-sm font-semibold text-white">Download</p>
                <p className="mt-2 text-sm text-navy-300">
                  Anyone can view published question papers here. Answer keys, solutions, and downloads are reserved for paid plans.
                </p>
                {canDownload ? (
                  <Button className="mt-4" fullWidth loading={downloading} onClick={() => void handleDownload(asset)}>
                    <Download className="h-4 w-4" /> Download {asset === 'paper' ? 'paper' : asset === 'answer_key' ? 'answer key' : 'solution'}
                  </Button>
                ) : (
                  <Link to={user ? '/subscription' : '/pricing'} className="mt-4 block">
                    <Button fullWidth variant="outline"><Lock className="h-4 w-4" /> Unlock download</Button>
                  </Link>
                )}
              </div>

              {paper.mock_test_id && (
                <Link to={user ? `/mocks/${paper.mock_test_id}` : `/login?next=${encodeURIComponent(`/mocks/${paper.mock_test_id}`)}`}>
                  <Button fullWidth variant="secondary"><Play className="h-4 w-4" /> Practise as a timed test</Button>
                </Link>
              )}
            </aside>
          </div>
        )}
      </div>
    </PortalOrPublicLayout>
  );
}
