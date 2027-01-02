import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { Activity, Clock, Search, ShieldCheck } from 'lucide-react';
import { lookupPeople, personLabel } from '@/lib/admin-data';
import { humanizeStatus } from '@/components/admin/AdminUi';
import { StudentLink } from '@/components/admin/AdminData';

interface ProctoringAttempt {
  id: string;
  user_id: string;
  status: string;
  started_at: string;
  submitted_at: string | null;
  is_untimed: boolean;
  integrity_outcome: string | null;
  mock_test: { title: string; mode: string } | null;
  student?: string | null;
}

const CARD_CLASS = 'border-white/10 bg-[#11121c]';
const PAGE_SIZE = 50;

export function AdminProctoringPage() {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'IN_PROGRESS' | 'SUBMITTED'>('ALL');
  const [integrityFilter, setIntegrityFilter] = useState<'ALL' | 'FLAGGED' | 'CLEAR'>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const { data: attempts, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-proctoring', statusFilter, integrityFilter, search, page],
    queryFn: async () => {
      const term = search.trim().replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      let userIdsFilter: string[] | null = null;
      let mockIdsFilter: string[] | null = null;
      if (term) {
        const [{ data: matchedUsers, error: userError }, { data: matchedMocks, error: mockError }] = await Promise.all([
          supabase.from('profiles').select('id').or(`full_name.ilike.%${term}%,email.ilike.%${term}%`).limit(80),
          supabase.from('mock_tests').select('id').ilike('title', `%${term}%`).limit(80),
        ]);
        if (userError) throw userError;
        if (mockError) throw mockError;
        userIdsFilter = (matchedUsers || []).map((row) => row.id as string);
        mockIdsFilter = (matchedMocks || []).map((row) => row.id as string);
        if (userIdsFilter.length === 0 && mockIdsFilter.length === 0) return [];
      }
      let query = supabase
        .from('attempts')
        .select('id, user_id, status, started_at, submitted_at, is_untimed, integrity_outcome, mock_test:mock_test_id(title, mode)')
        .order('started_at', { ascending: false })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (statusFilter !== 'ALL') query = query.eq('status', statusFilter);
      if (integrityFilter === 'FLAGGED') query = query.not('integrity_outcome', 'is', null);
      if (integrityFilter === 'CLEAR') query = query.is('integrity_outcome', null);
      if (term && userIdsFilter && mockIdsFilter) {
        const clauses: string[] = [];
        if (userIdsFilter.length > 0) clauses.push(`user_id.in.(${userIdsFilter.join(',')})`);
        if (mockIdsFilter.length > 0) clauses.push(`mock_test_id.in.(${mockIdsFilter.join(',')})`);
        if (clauses.length > 0) query = query.or(clauses.join(','));
      }
      const { data, error } = await query;
      if (error) throw error;
      const rows = (data || []) as unknown as ProctoringAttempt[];
      const people = await lookupPeople(rows.map((row) => row.user_id));
      return rows.map((row) => ({ ...row, student: personLabel(people.get(row.user_id)) }));
    },
    staleTime: 60_000,
  });

  const attemptIds = (attempts || []).map((a) => a.id);
  const switches = useQuery({
    queryKey: ['admin-proctoring-switches', attemptIds.join(',')],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('integrity_events')
        .select('attempt_id')
        .in('event_type', ['WINDOW_SWITCH', 'FULLSCREEN_EXIT'])
        .in('attempt_id', attemptIds);
      if (error) throw error;
      const counts: Record<string, number> = {};
      for (const row of data || []) counts[row.attempt_id] = (counts[row.attempt_id] ?? 0) + 1;
      return counts;
    },
    enabled: attemptIds.length > 0,
    staleTime: 60_000,
  });

  const list = attempts || [];
  const submittedCount = list.filter((a) => a.status === 'SUBMITTED').length;
  const inProgressCount = list.filter((a) => a.status === 'IN_PROGRESS').length;
  const untimedCount = list.filter((a) => a.is_untimed).length;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Proctoring</h1>
          <p className="text-sm text-navy-400">Search attempts, page through history, and open integrity review to record a decision.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card className={CARD_CLASS}>
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-300"><ShieldCheck className="h-5 w-5" /></div>
              <div><p className="text-2xl font-bold text-white">{isLoading ? '—' : submittedCount}</p><p className="text-xs text-navy-400">Submitted on this page</p></div>
            </CardContent>
          </Card>
          <Card className={CARD_CLASS}>
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-300"><Activity className="h-5 w-5" /></div>
              <div><p className="text-2xl font-bold text-white">{isLoading ? '—' : inProgressCount}</p><p className="text-xs text-navy-400">In progress on this page</p></div>
            </CardContent>
          </Card>
          <Card className={CARD_CLASS}>
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-govt-500/10 text-govt-300"><Clock className="h-5 w-5" /></div>
              <div><p className="text-2xl font-bold text-white">{isLoading ? '—' : untimedCount}</p><p className="text-xs text-navy-400">Untimed on this page</p></div>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex flex-wrap gap-2">
            {(['ALL', 'IN_PROGRESS', 'SUBMITTED'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => { setStatusFilter(value); setPage(0); }}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${statusFilter === value ? 'bg-govt-500 text-white' : 'bg-white/10 text-navy-300 hover:bg-white/15 hover:text-white'}`}
              >
                {value === 'ALL' ? 'All statuses' : humanizeStatus(value)}
              </button>
            ))}
            {(['ALL', 'FLAGGED', 'CLEAR'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => { setIntegrityFilter(value); setPage(0); }}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${integrityFilter === value ? 'bg-govt-500 text-white' : 'bg-white/10 text-navy-300 hover:bg-white/15 hover:text-white'}`}
              >
                {value === 'ALL' ? 'All integrity' : value === 'FLAGGED' ? 'Integrity recorded' : 'No decision'}
              </button>
            ))}
          </div>
          <label className="relative lg:ml-auto lg:w-72">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search student or mock" className="w-full rounded-lg border border-white/15 bg-white/5 py-2 pl-9 pr-3 text-sm text-white" />
          </label>
          <Link to="/admin/integrity" className="text-xs font-semibold text-govt-300 underline">Open integrity review</Link>
        </div>

        {switches.isError && (
          <div role="alert" className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            Watch-event counts could not be loaded. Attempt rows are still shown, and totals are marked unavailable.
            <Button variant="outline" size="sm" className="ml-3" onClick={() => { void switches.refetch(); }}>Retry counts</Button>
          </div>
        )}

        {isError ? (
          <ErrorState title="Could not load proctoring attempts" description={error instanceof Error ? error.message : 'Attempts could not be loaded. Try again.'} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
        ) : isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : list.length === 0 ? (
          <Card className={CARD_CLASS}>
            <CardContent className="py-12 text-center text-sm text-navy-400">No attempts match this view.</CardContent>
          </Card>
        ) : (
          <Card className={CARD_CLASS}>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="bg-white/[.03] text-left text-xs uppercase text-navy-400">
                  <tr>
                    <th className="px-4 py-3">Mock</th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Timer Mode</th>
                    <th className="px-4 py-3">Watch events</th>
                    <th className="px-4 py-3">Integrity</th>
                    <th className="px-4 py-3">Started</th>
                    <th className="px-4 py-3"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {list.map((att) => (
                    <tr key={att.id} className="hover:bg-white/[.02]">
                      <td className="px-4 py-3 font-medium text-white">{att.mock_test?.title || '—'}</td>
                      <td className="px-4 py-3 text-sm"><StudentLink id={att.user_id} label={att.student} /></td>
                      <td className="px-4 py-3">
                        <Badge variant={att.status === 'SUBMITTED' ? 'success' : att.status === 'IN_PROGRESS' ? 'warning' : 'neutral'}>{humanizeStatus(att.status)}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        {att.is_untimed ? <span className="text-emerald-300">Untimed</span> : <span className="text-navy-400">Standard</span>}
                      </td>
                      <td className="px-4 py-3 text-sm">
                        {switches.isError || switches.isLoading
                          ? <span className="text-amber-300">Unavailable</span>
                          : (switches.data?.[att.id] ?? 0) > 0
                            ? <span className="font-semibold text-amber-300">{switches.data?.[att.id]}</span>
                            : <span className="text-navy-500">0</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-navy-300">{att.integrity_outcome ? humanizeStatus(att.integrity_outcome) : 'No decision'}</td>
                      <td className="px-4 py-3 text-xs text-navy-400">{new Date(att.started_at).toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">
                        <Link to={`/admin/integrity?attempt=${att.id}`} className="text-xs font-semibold text-govt-300 underline">Review</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((current) => Math.max(0, current - 1))}>Previous</Button>
          <span className="text-xs text-navy-400">Page {page + 1}</span>
          <Button variant="outline" size="sm" disabled={list.length < PAGE_SIZE} onClick={() => setPage((current) => current + 1)}>Next</Button>
        </div>
      </div>
    </AdminLayout>
  );
}
