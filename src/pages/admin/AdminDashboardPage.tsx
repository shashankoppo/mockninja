import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { requireCount } from '@/lib/count';
import { ErrorState } from '@/components/common/ErrorState';
import { isLegacyGeminiModelId, useAdminAiRuntime } from '@/lib/use-admin-ai-runtime';
import { firstRelation } from '@/lib/nested';

interface StatCounts {
  questions: number;
  publishedQuestions: number;
  publishedMocks: number;
  students: number;
  attempts: number;
  openInquiries: number;
  submittedToday: number;
  chapters: number;
}

interface RecentAttempt {
  id: string;
  status: string;
  score: number | null;
  started_at: string;
  mock_test: { title?: string } | null;
  profiles: { full_name?: string } | null;
}

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [savingMaintenance, setSavingMaintenance] = useState(false);
  const { data: runtime } = useAdminAiRuntime();

  const { data: stats, isLoading, isError, error, refetch } = useQuery<StatCounts>({
    queryKey: ['admin-stats-v2'],
    queryFn: async () => {
      const [questions, publishedQuestions, publishedMocks, students, attempts, openInquiries, todaySubmissions, chapters] = await Promise.all([
        supabase.from('questions').select('*', { count: 'exact', head: true }),
        supabase.from('questions').select('*', { count: 'exact', head: true }).eq('review_status', 'PUBLISHED'),
        supabase.from('mock_tests').select('*', { count: 'exact', head: true }).eq('status', 'PUBLISHED'),
        supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'STUDENT'),
        supabase.from('attempts').select('*', { count: 'exact', head: true }),
        supabase.from('support_inquiries').select('*', { count: 'exact', head: true }).in('status', ['OPEN', 'IN_PROGRESS']),
        supabase.from('attempts').select('*', { count: 'exact', head: true }).eq('status', 'SUBMITTED').gte('submitted_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()),
        supabase.from('chapters').select('*', { count: 'exact', head: true }),
      ]);

      return {
        questions: requireCount(questions, 'questions'),
        publishedQuestions: requireCount(publishedQuestions, 'published questions'),
        publishedMocks: requireCount(publishedMocks, 'published mocks'),
        students: requireCount(students, 'students'),
        attempts: requireCount(attempts, 'attempts'),
        openInquiries: requireCount(openInquiries, 'open inquiries'),
        submittedToday: requireCount(todaySubmissions, 'submissions today'),
        chapters: requireCount(chapters, 'chapters'),
      };
    },
  });

  const { data: maintenanceSetting } = useQuery<{ enabled: boolean }>({
    queryKey: ['admin-dashboard-maintenance'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'maintenance_mode')
        .maybeSingle();
      if (error) throw error;
      return { enabled: data?.value?.enabled === true };
    },
  });

  const { data: paymentStatus, isError: paymentStatusFailed, refetch: refetchPaymentStatus } = useQuery({
    queryKey: ['admin-payment-settings'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_payment_settings_status');
      if (error) throw error;
      return data as { key_id?: string; key_secret_set?: boolean; webhook_secret_set?: boolean };
    },
  });

  const maintenanceMode = maintenanceSetting?.enabled === true;
  const paymentsReady = Boolean(paymentStatus?.key_id && paymentStatus.key_secret_set && paymentStatus.webhook_secret_set);
  const aiReady = Boolean(runtime?.ready_provider && runtime.ready_model && !isLegacyGeminiModelId(runtime.ready_model));

  const toggleMaintenance = async () => {
    setSavingMaintenance(true);
    const { error } = await supabase
      .from('platform_settings')
      .upsert({ key: 'maintenance_mode', value: { enabled: !maintenanceMode }, updated_at: new Date().toISOString() });
    setSavingMaintenance(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`Maintenance mode ${!maintenanceMode ? 'enabled' : 'disabled'}`);
    queryClient.invalidateQueries({ queryKey: ['admin-dashboard-maintenance'] });
    queryClient.invalidateQueries({ queryKey: ['platform-settings'] });
    queryClient.invalidateQueries({ queryKey: ['site-settings'] });
  };

  const { data: recentAttempts, isLoading: recentLoading, isError: recentFailed } = useQuery<RecentAttempt[]>({
    queryKey: ['admin-recent-attempts'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('attempts')
        .select('id, status, score, started_at, mock_test:mock_test_id(title), profiles:user_id(full_name)')
        .order('started_at', { ascending: false })
        .limit(8);
      if (error) throw new Error(error.message);
      return (data || []).map((row) => ({
        id: row.id as string,
        status: row.status as string,
        score: (row.score as number | null) ?? null,
        started_at: row.started_at as string,
        mock_test: firstRelation(row.mock_test as { title?: string } | { title?: string }[] | null),
        profiles: firstRelation(row.profiles as { full_name?: string } | { full_name?: string }[] | null),
      }));
    },
  });

  const { data: aiReviewQueue } = useQuery({
    queryKey: ['admin-ai-review-badge'],
    queryFn: async () => {
      const result = await supabase
        .from('questions')
        .select('*', { count: 'exact', head: true })
        .eq('source', 'AI_GENERATED')
        .eq('review_status', 'REVIEW');
      if (result.error) throw new Error(result.error.message);
      return result.count ?? 0;
    },
  });

  const { data: workQueue, isError: workQueueFailed, refetch: refetchWorkQueue } = useQuery({
    queryKey: ['admin-work-queue'],
    queryFn: async () => {
      const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const [review, drafts, reports, rejected, refunds, deletions, recon, integrity] = await Promise.all([
        supabase.from('questions').select('*', { count: 'exact', head: true }).eq('review_status', 'REVIEW'),
        supabase.from('mock_tests').select('*', { count: 'exact', head: true }).eq('status', 'DRAFT').eq('visibility', 'PUBLIC'),
        supabase.from('question_reports').select('*', { count: 'exact', head: true }).eq('status', 'OPEN'),
        supabase.from('questions').select('*', { count: 'exact', head: true }).eq('review_status', 'REJECTED'),
        supabase.from('refund_requests').select('*', { count: 'exact', head: true }).eq('status', 'OPEN'),
        supabase.from('deletion_requests').select('*', { count: 'exact', head: true }).in('status', ['REQUESTED', 'SCHEDULED']),
        supabase.from('transactions').select('*', { count: 'exact', head: true }).or(`status.eq.AMOUNT_MISMATCH,and(status.eq.PENDING,created_at.lt.${staleBefore})`),
        supabase.from('integrity_events').select('attempt_id', { count: 'exact', head: true }),
      ]);
      return {
        review: requireCount(review, 'review questions'),
        drafts: requireCount(drafts, 'draft tests'),
        reports: requireCount(reports, 'open question reports'),
        rejected: requireCount(rejected, 'rejected questions'),
        refunds: requireCount(refunds, 'refund requests'),
        deletions: requireCount(deletions, 'deletion requests'),
        recon: requireCount(recon, 'reconciliation rows'),
        integrity: requireCount(integrity, 'integrity events'),
      };
    },
  });

  const launchChecks = [
    { label: 'Chapters mapped', done: (stats?.chapters ?? 0) > 0, to: '/admin/topics' },
    { label: 'Published questions', done: (stats?.publishedQuestions ?? 0) > 0, to: '/admin/questions?status=PUBLISHED' },
    { label: 'Published mock tests', done: (stats?.publishedMocks ?? 0) > 0, to: '/admin/mocks' },
    { label: 'LiteLLM ready', done: aiReady, to: '/admin/ai?tab=provider' },
    { label: 'Payments configured', done: paymentsReady, to: '/admin/billing' },
    { label: 'Site open to students', done: !maintenanceMode, to: '/admin' },
  ];
  const launchReady = launchChecks.every((item) => item.done);

  const queue = [
    { label: 'AI questions to review', count: aiReviewQueue ?? 0, to: '/admin/ai' },
    { label: 'Questions in review', count: workQueue?.review ?? 0, to: '/admin/questions?status=REVIEW' },
    { label: 'Draft tests', count: workQueue?.drafts ?? 0, to: '/admin/mocks?status=DRAFT' },
    { label: 'Open support tickets', count: stats?.openInquiries ?? 0, to: '/admin/support' },
    { label: 'Open question reports', count: workQueue?.reports ?? 0, to: '/admin/question-reports' },
    { label: 'Rejected questions', count: workQueue?.rejected ?? 0, to: '/admin/questions?status=REJECTED' },
    { label: 'Open refund requests', count: workQueue?.refunds ?? 0, to: '/admin/transactions' },
    { label: 'Deletion requests', count: workQueue?.deletions ?? 0, to: '/admin/users/deletions' },
    { label: 'Payment reconciliation', count: workQueue?.recon ?? 0, to: '/admin/reconciliation' },
    { label: 'Integrity events', count: workQueue?.integrity ?? 0, to: '/admin/integrity' },
  ];

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">Overview</h1>
            <p className="text-sm text-zinc-400">Launch status, work queue, and live student activity.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', launchReady ? 'bg-emerald-500/15 text-emerald-200' : 'bg-amber-500/15 text-amber-200')}>
              {launchReady ? 'Ready to onboard' : 'Launch checks remaining'}
            </span>
            <span className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-zinc-300">{stats?.submittedToday ?? 0} submitted today</span>
          </div>
        </div>

        {isError && (
          <ErrorState
            title="Couldn't load platform counts"
            description={error instanceof Error ? error.message : 'The dashboard did not invent zeros for a failed query.'}
            action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>}
          />
        )}
        {paymentStatusFailed && (
          <ErrorState
            title="Couldn't load payment status"
            description="The launch checklist cannot confirm Razorpay until this request succeeds."
            action={<Button variant="secondary" onClick={() => { void refetchPaymentStatus(); }}>Try again</Button>}
          />
        )}
        {workQueueFailed && (
          <ErrorState
            title="Couldn't load the work queue"
            description="Review, draft, and report counts are hidden until this request succeeds."
            action={<Button variant="secondary" onClick={() => { void refetchWorkQueue(); }}>Try again</Button>}
          />
        )}

        {!isError && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {isLoading
            ? [1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-20 w-full" />)
            : [
                { label: 'Questions', value: stats?.questions ?? 0, to: '/admin/questions' },
                { label: 'Mock tests', value: stats?.publishedMocks ?? 0, to: '/admin/mocks' },
                { label: 'Students', value: stats?.students ?? 0, to: '/admin/users' },
                { label: 'Attempts', value: stats?.attempts ?? 0, to: '/admin/attempts' },
              ].map((card) => (
                <button
                  key={card.label}
                  type="button"
                  onClick={() => navigate(card.to)}
                  className="rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-left hover:bg-white/[0.06]"
                >
                  <p className="text-xs text-zinc-500">{card.label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-white">{card.value}</p>
                </button>
              ))}
        </div>
        )}

        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Work queue</CardTitle>
              <CardDescription>Open the job that unblocks students.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {workQueueFailed ? (
                <p className="px-5 py-8 text-sm text-zinc-400">Work queue counts are unavailable.</p>
              ) : (
              <div className="divide-y divide-white/10">
                {queue.map((item) => (
                  <button
                    key={item.to}
                    type="button"
                    onClick={() => navigate(item.to)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-white/[0.04] sm:px-6"
                  >
                    <span className="text-sm text-zinc-200">{item.label}</span>
                    <span className="flex items-center gap-2">
                      <span className={cn('text-sm font-semibold tabular-nums', item.count > 0 ? 'text-white' : 'text-zinc-500')}>{item.count}</span>
                      <ChevronRight className="h-4 w-4 text-zinc-600" />
                    </span>
                  </button>
                ))}
              </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Launch checklist</CardTitle>
              <CardDescription>These must be true before students arrive.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {launchChecks.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => navigate(item.to)}
                  className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-white/5"
                >
                  <CheckCircle2 className={cn('h-4 w-4', item.done ? 'text-emerald-400' : 'text-zinc-600')} />
                  <span className={cn('text-sm', item.done ? 'text-zinc-300' : 'text-white')}>{item.label}</span>
                </button>
              ))}
            </CardContent>
          </Card>
        </div>

        <Card className={cn(maintenanceMode ? 'border-amber-400/30' : 'border-white/10')}>
          <CardContent className="flex items-center justify-between gap-4 p-4">
            <div>
              <p className="text-sm font-medium text-white">Maintenance mode</p>
              <p className="text-xs text-zinc-400">
                {maintenanceMode ? 'Students and visitors see the maintenance page.' : 'The platform is live for students and visitors.'}
              </p>
            </div>
            <Switch
              checked={maintenanceMode}
              onClick={toggleMaintenance}
              disabled={savingMaintenance}
              label="Toggle maintenance mode"
              tone="amber"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-sm">Recent attempts</CardTitle>
              <CardDescription>Latest started and submitted tests.</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => navigate('/admin/attempts')}>View all</Button>
          </CardHeader>
          <CardContent className="p-0">
            {recentLoading ? (
              <div className="space-y-2 p-4">
                {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
              </div>
            ) : recentFailed ? (
              <div className="p-4">
                <ErrorState title="Recent attempts could not be loaded" action={<Button variant="secondary" onClick={() => { void queryClient.invalidateQueries({ queryKey: ['admin-recent-attempts'] }); }}>Try again</Button>} />
              </div>
            ) : (recentAttempts || []).length === 0 ? (
              <p className="px-5 py-8 text-sm text-zinc-400">No attempts yet.</p>
            ) : (
              <div className="divide-y divide-white/10">
                {(recentAttempts || []).map((att) => {
                  const mock = att.mock_test as { title?: string } | null;
                  const profile = att.profiles as { full_name?: string } | null;
                  return (
                    <div key={att.id} className="flex items-center justify-between px-4 py-3 sm:px-6">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-white">{profile?.full_name || 'Unknown student'}</p>
                        <p className="truncate text-xs text-zinc-500">{mock?.title || 'Mock test'} · {new Date(att.started_at).toLocaleString()}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {att.score !== null && <span className="text-sm font-semibold tabular-nums text-white">{Math.round(att.score)}</span>}
                        <Badge variant={att.status === 'SUBMITTED' ? 'success' : 'warning'}>{att.status}</Badge>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
