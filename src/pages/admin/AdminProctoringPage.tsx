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
import { Activity, Clock, ShieldCheck } from 'lucide-react';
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

export function AdminProctoringPage() {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'IN_PROGRESS' | 'SUBMITTED'>('ALL');
  const { data: attempts, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-proctoring'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('attempts')
        .select('id, user_id, status, started_at, submitted_at, is_untimed, integrity_outcome, mock_test:mock_test_id(title, mode)')
        .order('started_at', { ascending: false })
        .limit(50);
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
        .eq('event_type', 'WINDOW_SWITCH')
        .in('attempt_id', attemptIds);
      if (error) throw error;
      const counts: Record<string, number> = {};
      for (const row of data || []) counts[row.attempt_id] = (counts[row.attempt_id] ?? 0) + 1;
      return counts;
    },
    enabled: attemptIds.length > 0,
    staleTime: 60_000,
  });

  const list = (attempts || []).filter((attempt) => statusFilter === 'ALL' || attempt.status === statusFilter);
  const submittedCount = (attempts || []).filter((a) => a.status === 'SUBMITTED').length;
  const inProgressCount = (attempts || []).filter((a) => a.status === 'IN_PROGRESS').length;
  const untimedCount = (attempts || []).filter((a) => a.is_untimed).length;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Proctoring</h1>
          <p className="text-sm text-navy-400">Read-only review of the latest 50 attempts: status, timer mode, and window switches. Open integrity review to record a decision.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card className={CARD_CLASS}>
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-300"><ShieldCheck className="h-5 w-5" /></div>
              <div><p className="text-2xl font-bold text-white">{isLoading ? '—' : submittedCount}</p><p className="text-xs text-navy-400">Submitted</p></div>
            </CardContent>
          </Card>
          <Card className={CARD_CLASS}>
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-300"><Activity className="h-5 w-5" /></div>
              <div><p className="text-2xl font-bold text-white">{isLoading ? '—' : inProgressCount}</p><p className="text-xs text-navy-400">In Progress</p></div>
            </CardContent>
          </Card>
          <Card className={CARD_CLASS}>
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-govt-500/10 text-govt-300"><Clock className="h-5 w-5" /></div>
              <div><p className="text-2xl font-bold text-white">{isLoading ? '—' : untimedCount}</p><p className="text-xs text-navy-400">Untimed</p></div>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-wrap gap-2">
          {(['ALL', 'IN_PROGRESS', 'SUBMITTED'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatusFilter(value)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${statusFilter === value ? 'bg-govt-500 text-white' : 'bg-white/10 text-navy-300 hover:bg-white/15 hover:text-white'}`}
            >
              {value === 'ALL' ? 'All statuses' : humanizeStatus(value)}
            </button>
          ))}
          <Link to="/admin/integrity" className="ml-auto text-xs font-semibold text-govt-300 underline">Open integrity review</Link>
        </div>

        {switches.isError && (
          <div role="alert" className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            Window-switch counts could not be loaded. Attempt rows are still shown, and switch totals are marked unavailable.
            <Button variant="outline" size="sm" className="ml-3" onClick={() => { void switches.refetch(); }}>Retry counts</Button>
          </div>
        )}

        {isError ? (
          <ErrorState title="Could not load proctoring attempts" description={error instanceof Error ? error.message : 'Attempts could not be loaded. Try again.'} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
        ) : isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : (attempts || []).length === 0 ? (
          <Card className={CARD_CLASS}>
            <CardContent className="py-12 text-center text-sm text-navy-400">No attempts recorded yet. New exam sessions will appear here.</CardContent>
          </Card>
        ) : list.length === 0 ? (
          <Card className={CARD_CLASS}>
            <CardContent className="py-12 text-center text-sm text-navy-400">No attempts match this status in the latest 50.</CardContent>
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
                    <th className="px-4 py-3">Window switches</th>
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
                        <Link to={`/admin/attempts/${att.id}`} className="text-xs font-semibold text-govt-300 underline">Review</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
      </div>
    </AdminLayout>
  );
}
