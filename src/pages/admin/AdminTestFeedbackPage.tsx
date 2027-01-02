import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquareText, RefreshCw, Search, Star } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { lookupPeople, personLabel } from '@/lib/admin-data';
import { errorMessage } from '@/components/admin/AdminUi';
import { StudentLink } from '@/components/admin/AdminData';

type RatingFilter = 'ALL' | '1' | '2' | '3' | '4' | '5';

type TestFeedback = {
  id: string;
  user_id: string;
  attempt_id: string;
  mock_test_id: string;
  rating: number;
  review: string | null;
  feedback: string | null;
  created_at: string;
  mock_test: { title: string } | null;
  student?: string | null;
};

const ratingFilters: RatingFilter[] = ['ALL', '5', '4', '3', '2', '1'];

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star key={star} className={cn('h-4 w-4', star <= rating ? 'fill-amber-300 text-amber-300' : 'text-navy-600')} />
      ))}
    </span>
  );
}

export function AdminTestFeedbackPage() {
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-test-feedback', ratingFilter, search, page],
    queryFn: async () => {
      const term = search.trim().replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      let query = supabase
        .from('test_feedback')
        .select('id, user_id, attempt_id, mock_test_id, rating, review, feedback, created_at, mock_test:mock_test_id(title)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(page * 50, page * 50 + 49);
      if (ratingFilter !== 'ALL') query = query.eq('rating', Number(ratingFilter));
      if (term) query = query.or(`review.ilike.%${term}%,feedback.ilike.%${term}%`);
      const { data: rows, error: loadError, count } = await query;
      if (loadError) throw loadError;
      const list = (rows || []) as unknown as TestFeedback[];
      const people = await lookupPeople(list.map((row) => row.user_id));
      return {
        rows: list.map((row) => ({ ...row, student: personLabel(people.get(row.user_id)) })),
        total: count ?? list.length,
      };
    },
  });

  const feedback = data?.rows;
  const { data: feedbackSummary } = useQuery({
    queryKey: ['admin-feedback-summary'],
    queryFn: async () => {
      const summary = await supabase.rpc('admin_report_summary');
      if (!summary.error && summary.data && typeof summary.data === 'object') {
        const row = summary.data as { feedback_count?: number; feedback_avg?: number };
        if (row.feedback_count != null) {
          return { count: Number(row.feedback_count), average: Number(row.feedback_avg ?? 0).toFixed(1) };
        }
      }
      const { data, error, count } = await supabase.from('test_feedback').select('rating', { count: 'exact' }).limit(1000);
      if (error) throw error;
      const rows = data || [];
      return {
        count: count ?? rows.length,
        average: rows.length ? (rows.reduce((total, row) => total + Number(row.rating), 0) / rows.length).toFixed(1) : '—',
      };
    },
  });
  const summary = {
    count: feedbackSummary?.count ?? data?.total ?? 0,
    average: feedbackSummary?.average ?? '—',
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[.16em] text-govt-300">Student voice</p>
            <h1 className="mt-2 text-2xl font-bold text-white">Test feedback</h1>
            <p className="mt-1 text-sm text-navy-300">Read-only ratings and comments after mock submissions. Use them to improve papers; this page does not change scores.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} /> Refresh
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Card><CardContent className="p-4"><p className="text-xs uppercase tracking-wider text-navy-400">Responses</p><p className="mt-1 text-2xl font-bold text-white">{isLoading ? '—' : summary.count}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs uppercase tracking-wider text-navy-400">Average rating</p><div className="mt-1 flex items-center gap-2"><p className="text-2xl font-bold text-white">{isLoading ? '—' : summary.average}</p>{summary.average !== '—' && <Stars rating={Math.round(Number(summary.average))} />}</div></CardContent></Card>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-wrap gap-2">
            {ratingFilters.map((filter) => (
              <button
                key={filter}
                onClick={() => { setRatingFilter(filter); setPage(0); }}
                className={cn('rounded-full px-3 py-1.5 text-xs font-semibold transition-colors', ratingFilter === filter ? 'bg-govt-500 text-white' : 'bg-white/10 text-navy-300 hover:bg-white/15 hover:text-white')}
              >
                {filter === 'ALL' ? 'All ratings' : `${filter} stars`}
              </button>
            ))}
          </div>
          <label className="relative sm:ml-auto sm:w-72">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search review or feedback" className="w-full rounded-lg border border-white/15 bg-white/5 py-2 pl-9 pr-3 text-sm text-white" />
          </label>
        </div>

        {isLoading && <Skeleton className="h-64 w-full" />}
        {isError && (
          <Card>
            <CardContent className="p-8 text-center">
              <p className="font-semibold text-white">Feedback could not be loaded</p>
              <p className="mt-1 text-sm text-navy-400">{errorMessage(error, 'Refresh and try again.')}</p>
              <Button className="mt-4" variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
            </CardContent>
          </Card>
        )}
        {!isLoading && !isError && (
          <div className="space-y-4">
            {(data?.total ?? 0) > 50 && (
              <p className="text-xs text-navy-400">Showing page {page + 1} of {Math.max(1, Math.ceil((data?.total ?? 0) / 50))} · {data?.total} responses.</p>
            )}
            {(feedback || []).map((item) => (
              <Card key={item.id}>
                <CardContent className="space-y-4 p-5">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300"><MessageSquareText className="h-5 w-5" /></div>
                      <div>
                        <div className="flex flex-wrap items-center gap-3"><Stars rating={item.rating} /><Badge variant={item.rating >= 4 ? 'success' : item.rating <= 2 ? 'error' : 'warning'}>{item.rating}/5</Badge></div>
                        <p className="mt-1 text-xs text-navy-500">{item.mock_test?.title || 'Mock test'} · {new Date(item.created_at).toLocaleString()}</p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 text-right">
                      <StudentLink id={item.user_id} label={item.student} />
                      <Link to={`/admin/mocks?id=${item.mock_test_id}`} className="text-[10px] text-govt-300 underline">Open mock</Link>
                      <Link to={`/admin/attempts/${item.attempt_id}`} className="text-[10px] text-govt-300 underline">Review attempt</Link>
                    </div>
                  </div>
                  {item.review ? (
                    <div><p className="text-xs font-semibold uppercase tracking-wider text-navy-400">Review</p><p className="mt-1 text-sm leading-6 text-navy-100">{item.review}</p></div>
                  ) : (
                    <p className="text-xs text-navy-500">No written review.</p>
                  )}
                  {item.feedback ? (
                    <div className="rounded-lg border border-white/10 bg-white/5 p-3"><p className="text-xs font-semibold uppercase tracking-wider text-navy-400">Additional feedback</p><p className="mt-1 text-sm leading-6 text-navy-100">{item.feedback}</p></div>
                  ) : (
                    <p className="text-xs text-navy-500">No additional feedback.</p>
                  )}
                </CardContent>
              </Card>
            ))}
            {feedback?.length === 0 && (
              <Card>
                <CardContent className="flex flex-col items-center p-10 text-center">
                  <MessageSquareText className="h-10 w-10 text-emerald-300" />
                  <p className="mt-3 font-semibold text-white">{ratingFilter === 'ALL' && !search ? 'No feedback yet' : 'No feedback in this view'}</p>
                  <p className="mt-1 text-sm text-navy-400">
                    {ratingFilter === 'ALL' && !search
                      ? 'Student ratings will appear here after mock submissions.'
                      : 'Try another rating or search, or wait for students to submit that score.'}
                  </p>
                </CardContent>
              </Card>
            )}
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((current) => Math.max(0, current - 1))}>Previous</Button>
              <span className="text-xs text-navy-400">Page {page + 1}</span>
              <Button variant="outline" size="sm" disabled={(feedback || []).length < 50} onClick={() => setPage((current) => current + 1)}>Next</Button>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
