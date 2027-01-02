import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { TrendingUp, Users, FileQuestion, Award, Activity, Clock } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { requireCount } from '@/lib/count';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { firstRelation } from '@/lib/nested';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { AdminBarChart, AdminPageHeader } from '@/components/admin/AdminUi';

interface ReportStats {
  totalAttempts: number;
  totalStudents: number;
  totalQuestions: number;
  publishedQuestions: number;
  avgScore: number;
  recentAttempts: { id: string; score: number; total_marks: number; title: string; submitted_at: string; student_name: string }[];
  difficultyBreakdown: { difficulty: string; count: number }[];
  subjectPerformance: { subject: string; avgPct: number; attemptCount: number }[];
  dailyAttempts: { date: string; count: number }[];
}

export function AdminReportsPage() {
  const { t } = useTranslation();

  const { data: stats, isLoading, isError, error, refetch } = useQuery<ReportStats>({
    queryKey: ['admin-reports'],
    queryFn: async () => {
      const [attempts, students, questions, publishedQ] = await Promise.all([
        supabase.from('attempts').select('id, score, submitted_at, mock_test_id, user_id', { count: 'exact' }).eq('status', 'SUBMITTED').order('submitted_at', { ascending: false }).limit(10),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'STUDENT'),
        supabase.from('questions').select('id', { count: 'exact', head: true }),
        supabase.from('questions').select('id', { count: 'exact', head: true }).eq('review_status', 'PUBLISHED'),
      ]);

      if (attempts.error) throw new Error(attempts.error.message);
      if (students.error) throw new Error(students.error.message);
      if (questions.error) throw new Error(questions.error.message);
      if (publishedQ.error) throw new Error(publishedQ.error.message);
      const attemptData = attempts.data || [];
      const mockIds = [...new Set(attemptData.map((a) => a.mock_test_id))];
      const userIds = [...new Set(attemptData.map((a) => a.user_id))];

      const [mocks, profiles] = await Promise.all([
        mockIds.length > 0
          ? supabase.from('mock_tests').select('id, title, total_marks').in('id', mockIds)
          : Promise.resolve({ data: [], error: null }),
        userIds.length > 0
          ? supabase.from('profiles').select('id, full_name').in('id', userIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (mocks.error) throw new Error(mocks.error.message);
      if (profiles.error) throw new Error(profiles.error.message);

      const mockMap = new Map((mocks.data || []).map((m: { id: string; title: string; total_marks: number }) => [m.id, m]));
      const profileMap = new Map((profiles.data || []).map((p: { id: string; full_name: string | null }) => [p.id, p]));

      const recentAttempts = attemptData.slice(0, 10).map((a) => {
        const mt = mockMap.get(a.mock_test_id);
        const p = profileMap.get(a.user_id);
        return {
          id: a.id,
          score: a.score ?? 0,
          total_marks: mt?.total_marks ?? 0,
          title: mt?.title || 'Untitled',
          submitted_at: a.submitted_at || '',
          student_name: p?.full_name || 'Unknown',
        };
      });

      const summary = await supabase.rpc('admin_report_summary');
      let avgScore = 0;
      if (!summary.error && summary.data && typeof summary.data === 'object') {
        avgScore = Number((summary.data as { avg_score?: number }).avg_score ?? 0);
      } else {
        const scored: number[] = [];
        for (let from = 0; ; from += 1000) {
          const page = await supabase.from('attempts').select('score, mock_test:mock_test_id(total_marks)').eq('status', 'SUBMITTED').order('id').range(from, from + 999);
          if (page.error) throw new Error(page.error.message);
          for (const row of page.data || []) {
            const mock = firstRelation(row.mock_test as { total_marks?: number } | { total_marks?: number }[] | null);
            const total = mock?.total_marks ?? 0;
            if (total > 0) scored.push(((row.score ?? 0) / total) * 100);
          }
          if ((page.data || []).length < 1000) break;
        }
        avgScore = scored.length > 0 ? scored.reduce((sum, pct) => sum + pct, 0) / scored.length : 0;
      }

      const difficultyCounts = await Promise.all(['EASY', 'MEDIUM', 'HARD'].map(async (difficulty) => {
        const result = await supabase.from('questions').select('id', { count: 'exact', head: true })
          .eq('review_status', 'PUBLISHED').eq('difficulty', difficulty);
        return { difficulty, count: requireCount(result, `${difficulty.toLowerCase()} questions`) };
      }));
      const difficultyBreakdown = difficultyCounts.filter((row) => row.count > 0);

      const subjStats: Record<string, { total: number; correct: number }> = {};
      const accuracy = await supabase.rpc('admin_subject_accuracy');
      if (!accuracy.error) {
        for (const row of (accuracy.data ?? []) as { subject: string; responses: number; correct: number }[]) {
          subjStats[row.subject] = { total: Number(row.responses), correct: Number(row.correct) };
        }
      } else if (isMissingSchemaError(accuracy.error)) {
        const { data: respData, error: respError } = await supabase
          .from('responses')
          .select('is_correct, question:question_id ( chapter:chapter_id ( subject:subject_id ( name ) ) )')
          .not('is_correct', 'is', null)
          .limit(1000);
        if (respError) throw new Error(respError.message);
        for (const r of respData || []) {
          const question = firstRelation(r.question as unknown as { chapter?: unknown } | null);
          const chapter = firstRelation(question?.chapter as { subject?: unknown } | null);
          const subject = firstRelation(chapter?.subject as { name?: string } | null);
          const subjName = subject?.name || 'Unknown';
          if (!subjStats[subjName]) subjStats[subjName] = { total: 0, correct: 0 };
          subjStats[subjName].total++;
          if (r.is_correct) subjStats[subjName].correct++;
        }
      } else {
        throw new Error(accuracy.error.message);
      }
      const subjectPerformance = Object.entries(subjStats).map(([subject, s]) => ({
        subject,
        avgPct: s.total > 0 ? (s.correct / s.total) * 100 : 0,
        attemptCount: s.total,
      }));

      // Daily attempts (last 7 days)
      const daily = await supabase.rpc('admin_daily_attempt_counts', { p_days: 7 });
      const dayCounts: Record<string, number> = {};
      if (!daily.error) {
        for (const row of (daily.data || []) as { day: string; attempts: number }[]) {
          dayCounts[row.day] = Number(row.attempts);
        }
      } else {
        if (!isMissingSchemaError(daily.error)) throw new Error(daily.error.message);
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        const { data: recentAtt, error: recentError } = await supabase
          .from('attempts')
          .select('submitted_at')
          .eq('status', 'SUBMITTED')
          .gte('submitted_at', sevenDaysAgo.toISOString())
          .limit(5000);
        if (recentError) throw new Error(recentError.message);
        for (const a of recentAtt || []) {
          if (!a.submitted_at) continue;
          const day = new Date(a.submitted_at).toISOString().split('T')[0];
          dayCounts[day] = (dayCounts[day] || 0) + 1;
        }
      }
      const dailyAttempts = Object.entries(dayCounts)
        .map(([date, count]) => ({ date, count }))
        .sort((a, b) => a.date.localeCompare(b.date));

      return {
        totalAttempts: requireCount(attempts, 'attempts'),
        totalStudents: requireCount(students, 'students'),
        totalQuestions: requireCount(questions, 'questions'),
        publishedQuestions: requireCount(publishedQ, 'published questions'),
        avgScore: Math.round(avgScore),
        recentAttempts,
        difficultyBreakdown,
        subjectPerformance,
        dailyAttempts,
      };
    },
  });

  return (
    <AdminLayout>
      <div className="space-y-6">
        <AdminPageHeader title="Performance reports" description="How students score by subject, and how the question bank is balanced." />

        {isLoading ? (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-28 w-full" />)}
            </div>
            <Skeleton className="h-64 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        ) : isError ? (
          <ErrorState
            title="Couldn't load reports"
            description={error instanceof Error ? error.message : 'These numbers stay blank when the query fails.'}
            action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>}
          />
        ) : (
          <>
            {/* Summary stats */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardContent className="flex items-center gap-4 p-5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-govt-100 text-govt-700">
                    <Activity className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-3xl font-bold text-navy-900 govt-heading">{stats?.totalAttempts ?? 0}</p>
                    <p className="text-xs text-navy-500">{t('admin.statAttempts')}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-4 p-5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-india-100 text-india-700">
                    <Award className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-3xl font-bold text-navy-900 govt-heading">{stats?.avgScore ?? 0}%</p>
                    <p className="text-xs text-navy-500">{t('admin.avgScore')}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-4 p-5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-saffron-100 text-saffron-700">
                    <Users className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-3xl font-bold text-navy-900 govt-heading">{stats?.totalStudents ?? 0}</p>
                    <p className="text-xs text-navy-500">{t('admin.statStudents')}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-4 p-5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                    <FileQuestion className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-3xl font-bold text-navy-900 govt-heading">{stats?.publishedQuestions ?? 0}</p>
                    <p className="text-xs text-navy-500">{t('admin.publishedQs')}</p>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Daily attempts chart */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg govt-heading">{t('admin.dailyAttempts')}</CardTitle>
                <CardDescription>{t('admin.dailyAttemptsDesc')}</CardDescription>
              </CardHeader>
              <CardContent>
                {stats && stats.dailyAttempts.length > 0 ? (
                  <AdminBarChart data={stats.dailyAttempts} unit="attempts" />
                ) : (
                  <p className="py-8 text-center text-sm text-navy-400">{t('admin.noData')}</p>
                )}
              </CardContent>
            </Card>

            <div className="grid gap-4 lg:grid-cols-2">
              {/* Subject performance */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg govt-heading">{t('admin.subjectPerformance')}</CardTitle>
                  <CardDescription>{t('admin.subjectPerformanceDesc')}</CardDescription>
                </CardHeader>
                <CardContent>
                  {stats && stats.subjectPerformance.length > 0 ? (
                    <div className="space-y-3">
                      {stats.subjectPerformance.map((s) => (
                        <div key={s.subject}>
                          <div className="mb-1 flex items-center justify-between text-sm">
                            <span className="font-medium text-navy-700">{s.subject}</span>
                            <span className="text-navy-500">{Math.round(s.avgPct)}% · {s.attemptCount} {t('admin.responses')}</span>
                          </div>
                          <div className="h-3 w-full overflow-hidden rounded-full bg-navy-100">
                            <div
                              className={cn(
                                'h-full rounded-full transition-[width]',
                                s.avgPct >= 60 ? 'bg-india-500' : s.avgPct >= 35 ? 'bg-amber-500' : 'bg-red-500',
                              )}
                              style={{ width: `${Math.min(s.avgPct, 100)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="py-8 text-center text-sm text-navy-400">{t('admin.noData')}</p>
                  )}
                </CardContent>
              </Card>

              {/* Difficulty breakdown */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg govt-heading">{t('admin.difficultyBreakdown')}</CardTitle>
                  <CardDescription>{t('admin.difficultyBreakdownDesc')}</CardDescription>
                </CardHeader>
                <CardContent>
                  {stats && stats.difficultyBreakdown.length > 0 ? (
                    <div className="space-y-3">
                      {stats.difficultyBreakdown.map((d) => {
                        const total = stats.difficultyBreakdown.reduce((sum, x) => sum + x.count, 0);
                        const pct = total > 0 ? (d.count / total) * 100 : 0;
                        const colors: Record<string, string> = {
                          EASY: 'bg-emerald-500',
                          MEDIUM: 'bg-amber-500',
                          HARD: 'bg-red-500',
                        };
                        return (
                          <div key={d.difficulty}>
                            <div className="mb-1 flex items-center justify-between text-sm">
                              <span className="font-medium text-navy-700">{t(`admin.${d.difficulty.toLowerCase()}`)}</span>
                              <span className="text-navy-500">{d.count} {t('admin.questions')}</span>
                            </div>
                            <div className="h-3 w-full overflow-hidden rounded-full bg-navy-100">
                              <div
                                className={cn('h-full rounded-full transition-[width]', colors[d.difficulty] || 'bg-navy-400')}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="py-8 text-center text-sm text-navy-400">{t('admin.noData')}</p>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Recent attempts table */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg govt-heading">
                  <TrendingUp className="h-5 w-5 text-govt-600" />
                  {t('admin.recentAttempts')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {stats && stats.recentAttempts.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-navy-200 text-left text-xs text-navy-500">
                          <th className="pb-2 pr-4 font-medium">{t('admin.student')}</th>
                          <th className="pb-2 pr-4 font-medium">{t('admin.mockTest')}</th>
                          <th className="pb-2 pr-4 font-medium">{t('admin.score')}</th>
                          <th className="pb-2 font-medium">{t('admin.submitted')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.recentAttempts.map((a) => {
                          const pct = a.total_marks > 0 ? Math.round((a.score / a.total_marks) * 100) : 0;
                          return (
                            <tr key={a.id} className="border-b border-navy-100 last:border-0">
                              <td className="py-3 pr-4 font-medium text-navy-700">
                                <Link to={`/admin/attempts/${a.id}`} className="hover:underline">{a.student_name}</Link>
                              </td>
                              <td className="py-3 pr-4 text-navy-600">{a.title}</td>
                              <td className="py-3 pr-4">
                                <span className="font-bold text-navy-900">{a.score}</span>
                                <span className="text-navy-400"> / {a.total_marks}</span>
                                <Badge
                                  variant={pct >= 70 ? 'success' : pct >= 40 ? 'warning' : 'error'}
                                  className="ml-2 text-xs"
                                >
                                  {pct}%
                                </Badge>
                              </td>
                              <td className="py-3 text-navy-400">
                                <span className="flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {a.submitted_at ? new Date(a.submitted_at).toLocaleDateString() : '—'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="py-8 text-center text-sm text-navy-400">{t('admin.noAttemptsYet')}</p>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
