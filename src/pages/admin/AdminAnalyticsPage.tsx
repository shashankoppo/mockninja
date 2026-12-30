import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Users, UserPlus, FileCheck, Download, Target } from 'lucide-react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { firstRelation } from '@/lib/nested';
import { cn } from '@/lib/utils';
import {
  AdminBarChart, AdminInlineError, AdminLink, AdminMetric, AdminPageHeader, AdminPanel, AdminTag,
  errorMessage, humanizeStatus,
} from '@/components/admin/AdminUi';

type DateRange = 7 | 30 | 90;

interface DayPoint { date: string; count: number }
interface ScoreByType { category: string; avg_pct: number; attempt_count: number }
interface CompletionRow { status: string; count: number }
interface CoverageRow { subject: string; difficulty: string; count: number }
interface ReportRow { report_status: string; count: number }

const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
const STALE = 5 * 60 * 1000;

async function rpcRows<T>(fn: string, args?: Record<string, unknown>): Promise<T[]> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

async function scoreByTypeFallback(range: number): Promise<ScoreByType[]> {
  const since = new Date(Date.now() - range * 24 * 60 * 60 * 1000).toISOString();
  const totals = new Map<string, { sum: number; scored: number; count: number }>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('attempts')
      .select('id, score, mock_test:mock_test_id(category, total_marks)')
      .eq('status', 'SUBMITTED')
      .gte('submitted_at', since)
      .order('id')
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    for (const row of rows) {
      const mock = firstRelation(row.mock_test as { category: string | null; total_marks: number } | { category: string | null; total_marks: number }[] | null);
      if (!mock) continue;
      const key = mock.category?.trim() || 'Uncategorised';
      const entry = totals.get(key) ?? { sum: 0, scored: 0, count: 0 };
      entry.count += 1;
      if (mock.total_marks > 0) {
        entry.sum += (Number(row.score ?? 0) * 100) / mock.total_marks;
        entry.scored += 1;
      }
      totals.set(key, entry);
    }
    if (rows.length < 1000) break;
  }
  return [...totals.entries()]
    .map(([category, entry]) => ({
      category,
      avg_pct: entry.scored ? Math.round((entry.sum / entry.scored) * 10) / 10 : 0,
      attempt_count: entry.count,
    }))
    .sort((a, b) => b.avg_pct - a.avg_pct);
}

function exportCsv(filename: string, rows: object[]) {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const cell = (value: unknown) => {
    const text = String(value ?? '');
    const safe = /^[=+\-@]/.test(text) && Number.isNaN(Number(text)) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => cell((r as Record<string, unknown>)[h])).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function CsvButton({ filename, rows }: { filename: string; rows: object[] | undefined }) {
  return (
    <button
      type="button"
      disabled={!rows?.length}
      onClick={() => exportCsv(filename, rows ?? [])}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-white/5 hover:text-white disabled:opacity-40"
    >
      <Download className="h-3 w-3" aria-hidden /> CSV
    </button>
  );
}

function Section<T>({ query, empty, children }: { query: UseQueryResult<T[]>; empty: string; children: (rows: T[]) => ReactNode }) {
  if (query.isLoading) return <Skeleton className="h-32 w-full" />;
  if (query.isError) return <AdminInlineError message={errorMessage(query.error)} onRetry={() => { void query.refetch(); }} />;
  const rows = query.data ?? [];
  if (rows.length === 0) return <p className="py-8 text-center text-sm text-zinc-500">{empty}</p>;
  return <>{children(rows)}</>;
}

const sum = (rows: { count: number }[] | undefined) => (rows ?? []).reduce((total, row) => total + Number(row.count || 0), 0);

export function AdminAnalyticsPage() {
  const [range, setRange] = useState<DateRange>(30);

  const signups = useQuery({ queryKey: ['analytics-signups', range], staleTime: STALE, queryFn: () => rpcRows<DayPoint>('admin_signups_per_day', { p_days: range }) });
  const active = useQuery({ queryKey: ['analytics-active', range], staleTime: STALE, queryFn: () => rpcRows<DayPoint>('admin_active_students_per_day', { p_days: range }) });
  const attempts = useQuery({ queryKey: ['analytics-attempts', range], staleTime: STALE, queryFn: () => rpcRows<DayPoint>('admin_attempts_per_day', { p_days: range }) });
  const completion = useQuery({ queryKey: ['analytics-completion', range], staleTime: STALE, queryFn: () => rpcRows<CompletionRow>('admin_completion_rate', { p_days: range }) });
  const coverage = useQuery({ queryKey: ['analytics-coverage'], staleTime: STALE, queryFn: () => rpcRows<CoverageRow>('admin_question_coverage') });
  const reports = useQuery({ queryKey: ['analytics-reports'], staleTime: STALE, queryFn: () => rpcRows<ReportRow>('admin_open_vs_resolved_reports') });
  const scores = useQuery({
    queryKey: ['analytics-score-type', range],
    staleTime: STALE,
    queryFn: async () => {
      try {
        return await rpcRows<ScoreByType>('admin_avg_score_by_type', { p_days: range });
      } catch (error) {
        if (/admin access/i.test(errorMessage(error))) throw error;
        if (!/Could not find the function|schema cache|PGRST202/i.test(errorMessage(error))) throw error;
        return scoreByTypeFallback(range);
      }
    },
  });

  const completionRows = completion.data ?? [];
  const submitted = sum(completionRows.filter((c) => c.status === 'SUBMITTED'));
  const started = sum(completionRows);
  const completionRate = started > 0 ? Math.round((submitted / started) * 100) : 0;
  const peakActive = Math.max(0, ...(active.data ?? []).map((d) => Number(d.count) || 0));

  const metric = (query: UseQueryResult<unknown>, value: ReactNode) => (query.isError ? 'Unavailable' : query.isLoading ? '…' : value);

  const charts = [
    { title: 'Sign-ups', query: signups, file: 'signups.csv', color: 'bg-emerald-400', unit: 'sign-ups' },
    { title: 'Active students', query: active, file: 'active-students.csv', color: 'bg-sky-400', unit: 'students' },
    { title: 'Submitted attempts', query: attempts, file: 'attempts.csv', color: 'bg-violet-400', unit: 'attempts' },
  ];

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader
          title="Analytics"
          description="Platform-wide trends. These numbers are totals and contain no personal data."
          actions={(
            <div className="inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Date range">
              {([7, 30, 90] as DateRange[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={range === r}
                  onClick={() => setRange(r)}
                  className={cn('rounded-md px-3 py-1.5 text-xs font-medium', range === r ? 'bg-white/10 text-white' : 'text-zinc-400 hover:text-white')}
                >
                  {r} days
                </button>
              ))}
            </div>
          )}
        />

        {(signups.isError || active.isError || attempts.isError || completion.isError) && (
          <AdminInlineError message="Some analytics numbers could not be loaded." onRetry={() => { void signups.refetch(); void active.refetch(); void attempts.refetch(); void completion.refetch(); }} />
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <AdminMetric icon={UserPlus} label="New sign-ups" value={metric(signups, sum(signups.data))} hint={`Last ${range} days`} to="/admin/users" />
          <AdminMetric icon={Users} label="Peak daily students" value={metric(active, peakActive)} hint="Most students active on one day" to="/admin/attempts" />
          <AdminMetric icon={FileCheck} label="Submitted attempts" value={metric(attempts, sum(attempts.data))} hint={`Last ${range} days`} to="/admin/attempts" />
          <AdminMetric icon={Target} label="Completion rate" value={metric(completion, `${completionRate}%`)} hint={`${submitted} of ${started} started`} />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          {charts.map((chart) => (
            <AdminPanel key={chart.title} title={chart.title} description="Per day" action={<CsvButton filename={chart.file} rows={chart.query.data} />}>
              <Section query={chart.query} empty="No data for this period.">
                {(rows) => <AdminBarChart data={rows} color={chart.color} unit={chart.unit} />}
              </Section>
            </AdminPanel>
          ))}
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <AdminPanel title="Average score by test type" description="Share of total marks on submitted attempts" action={<CsvButton filename="score-by-type.csv" rows={scores.data} />}>
            <Section query={scores} empty="No submitted attempts in this period.">
              {(rows) => (
                <div className="space-y-3">
                  {rows.map((s) => {
                    const pct = Number(s.avg_pct) || 0;
                    return (
                      <div key={s.category}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                          <span className="truncate font-medium capitalize text-zinc-200">{s.category}</span>
                          <span className="shrink-0 text-xs tabular-nums text-zinc-400">{pct}% · {s.attempt_count} attempts</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                          <div className={cn('h-full rounded-full', pct >= 60 ? 'bg-emerald-400' : pct >= 35 ? 'bg-amber-400' : 'bg-red-400')} style={{ width: `${Math.max(0, Math.min(pct, 100))}%` }} />
                        </div>
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <AdminTag tone="good" dot>60%+</AdminTag>
                    <AdminTag tone="warn" dot>35–59%</AdminTag>
                    <AdminTag tone="bad" dot>Below 35%</AdminTag>
                  </div>
                </div>
              )}
            </Section>
          </AdminPanel>

          <AdminPanel title="Attempt outcomes" description="Attempts started in this period" action={<CsvButton filename="completion.csv" rows={completion.data} />}>
            <Section query={completion} empty="No attempts in this period.">
              {(rows) => (
                <ul className="divide-y divide-white/[0.06]">
                  {rows.map((c) => (
                    <li key={c.status} className="flex items-center justify-between py-2 text-sm">
                      <AdminTag tone={c.status === 'SUBMITTED' ? 'good' : c.status === 'IN_PROGRESS' ? 'info' : 'warn'} dot>{humanizeStatus(c.status)}</AdminTag>
                      <span className="font-semibold tabular-nums text-white">{c.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </AdminPanel>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <AdminPanel className="lg:col-span-2" title="Question bank coverage" description="Published questions by subject and difficulty" action={<CsvButton filename="question-coverage.csv" rows={coverage.data} />}>
            <Section query={coverage} empty="No published questions yet.">
              {(rows) => {
                const subjects = [...new Set(rows.map((r) => r.subject))];
                const countFor = (subject: string, difficulty: string) => Number(rows.find((r) => r.subject === subject && r.difficulty === difficulty)?.count ?? 0);
                return (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-zinc-500">
                          <th className="pb-2 pr-4 font-medium">Subject</th>
                          {DIFFICULTIES.map((d) => <th key={d} className="pb-2 pr-4 text-right font-medium">{humanizeStatus(d)}</th>)}
                          <th className="pb-2 text-right font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {subjects.map((subject) => (
                          <tr key={subject}>
                            <td className="py-2 pr-4 text-zinc-200">{subject}</td>
                            {DIFFICULTIES.map((d) => {
                              const n = countFor(subject, d);
                              return (
                                <td key={d} className="py-2 pr-4 text-right tabular-nums">
                                  {n === 0 ? <Link to="/admin/questions/import"><AdminTag tone="warn">Gap</AdminTag></Link> : <span className="text-zinc-300">{n}</span>}
                                </td>
                              );
                            })}
                            <td className="py-2 text-right font-semibold tabular-nums text-white">{sum(rows.filter((r) => r.subject === subject))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-3"><AdminLink to="/admin/questions">Open question bank</AdminLink></div>
                  </div>
                );
              }}
            </Section>
          </AdminPanel>

          <AdminPanel title="Question reports" description="All time" action={<CsvButton filename="reports.csv" rows={reports.data} />}>
            <Section query={reports} empty="No question reports yet.">
              {(rows) => (
                <>
                  <ul className="divide-y divide-white/[0.06]">
                    {rows.map((r) => (
                      <li key={r.report_status} className="flex items-center justify-between py-2 text-sm">
                        <AdminTag tone={r.report_status === 'OPEN' ? 'bad' : r.report_status === 'IN_REVIEW' ? 'warn' : r.report_status === 'RESOLVED' ? 'good' : 'neutral'} dot>
                          {humanizeStatus(r.report_status)}
                        </AdminTag>
                        <span className="font-semibold tabular-nums text-white">{r.count}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3"><AdminLink to="/admin/question-reports">Handle reports</AdminLink></div>
                </>
              )}
            </Section>
          </AdminPanel>
        </div>
      </div>
    </AdminLayout>
  );
}
