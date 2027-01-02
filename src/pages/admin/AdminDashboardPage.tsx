import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ChevronRight, ClipboardList, FileQuestion, ListChecks, Users } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { firstRelation } from '@/lib/nested';
import { ADMIN_WORKFLOWS, type AdminNavBadge, type AdminWorkflowCheck } from '@/lib/admin-nav';
import { ADMIN_QUEUE_LABEL, useAdminDailyOps, useAdminQueue, useMaintenanceMode, useWorkflowChecks } from '@/lib/admin-status';
import { setActiveWorkflow } from '@/lib/admin-guide-state';
import { pendingMigrations } from '@/lib/admin-data';
import {
  AdminInlineError, AdminLink, AdminMetric, AdminPageHeader, AdminPanel, AdminStepNumber, AdminTag,
  errorMessage, humanizeStatus,
} from '@/components/admin/AdminUi';

interface RecentAttempt {
  id: string;
  status: string;
  score: number | null;
  started_at: string;
  mock_test: { title?: string } | null;
  profiles: { full_name?: string } | null;
}

const LAUNCH: { key: AdminWorkflowCheck; label: string; to: string; workflow: string }[] = [
  { key: 'schema', label: 'Database up to date', to: '/admin/system?tab=migrations', workflow: 'platform-health' },
  { key: 'chapters', label: 'Syllabus chapters', to: '/admin/topics', workflow: 'publish-test' },
  { key: 'questions', label: 'Published questions', to: '/admin/questions', workflow: 'publish-test' },
  { key: 'mocks', label: 'Published mock tests', to: '/admin/mocks', workflow: 'publish-test' },
  { key: 'premium', label: 'Premium mock tests', to: '/admin/exam-settings', workflow: 'take-payments' },
  { key: 'pyq', label: 'PYQ papers', to: '/admin/pyq', workflow: 'website' },
  { key: 'payments', label: 'Razorpay connected', to: '/admin/billing?tab=setup', workflow: 'take-payments' },
  { key: 'mail', label: 'Email connected', to: '/admin/mail?tab=setup', workflow: 'email' },
  { key: 'ai', label: 'AI model connected', to: '/admin/ai?tab=provider', workflow: 'ai-content' },
  { key: 'invoice', label: 'Invoice details', to: '/admin/settings/site', workflow: 'take-payments' },
];

export function AdminDashboardPage() {
  const { checks, content, schema } = useWorkflowChecks();
  const failedJobs = schema.data?.jobs.filter((job) => job.active && job.last_status === 'failed').length ?? 0;
  const queueQuery = useAdminQueue();
  const dailyOps = useAdminDailyOps();
  const { data: maintenanceMode } = useMaintenanceMode();
  const stats = content.data;
  const queue = queueQuery.data;
  const ops = dailyOps.data;

  const recent = useQuery<RecentAttempt[]>({
    queryKey: ['admin-recent-attempts'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('attempts')
        .select('id, status, score, started_at, mock_test:mock_test_id(title), profiles:user_id(full_name)')
        .order('started_at', { ascending: false })
        .limit(6);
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

  const reviewWaiting = queue && queue.reviewQuestions != null && queue.badges['ai-review'] != null
    ? Math.max(0, queue.reviewQuestions - queue.badges['ai-review'])
    : queue?.reviewQuestions ?? null;
  const tasks = queue ? [
    ...(Object.keys(ADMIN_QUEUE_LABEL) as AdminNavBadge[]).map((key) => ({
      count: queue.badges[key],
      failed: queue.badges[key] == null,
      ...ADMIN_QUEUE_LABEL[key],
    })),
    { label: 'Questions waiting for review', action: 'Review', to: '/admin/questions?status=REVIEW', urgent: false, count: reviewWaiting, failed: reviewWaiting == null },
    { label: 'Draft mock tests', action: 'Finish', to: '/admin/mocks?status=DRAFT', urgent: false, count: queue.draftTests, failed: queue.draftTests == null },
    ...(dailyOps.isLoading ? [] : [
      { label: 'Guardian consent pending', action: 'Open', to: '/admin/users?status=PENDING_GUARDIAN', urgent: true, count: ops?.pendingGuardian ?? null, failed: dailyOps.isError || ops?.pendingGuardian == null },
      { label: 'Attempts still in progress', action: 'Watch', to: '/admin/attempts?status=IN_PROGRESS', urgent: false, count: ops?.inProgress ?? null, failed: dailyOps.isError || ops?.inProgress == null },
      { label: 'Suspended accounts', action: 'Review', to: '/admin/users?status=SUSPENDED', urgent: false, count: ops?.suspended ?? null, failed: dailyOps.isError || ops?.suspended == null },
      { label: 'Paid plans ending in 7 days', action: 'View', to: '/admin/user-subscriptions?filter=EXPIRING', urgent: true, count: ops?.expiringSoon ?? null, failed: dailyOps.isError || ops?.expiringSoon == null },
    ]),
  ].filter((task) => task.failed || (task.count ?? 0) > 0).sort((a, b) => Number(b.urgent) - Number(a.urgent) || Number(b.failed) - Number(a.failed)) : [];

  const launchDone = LAUNCH.filter((item) => checks[item.key] === true).length;
  const launchOpen = LAUNCH.filter((item) => checks[item.key] !== true);
  const show = (value: number | null | undefined) => (value == null ? '—' : value.toLocaleString('en-IN'));

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader
          title="Dashboard"
          description="Handle what is waiting, then pick up a workflow."
          actions={<AdminTag tone="info" dot>{show(stats?.today)} submitted in the last 24 hours</AdminTag>}
        />

        {checks.schema === false && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
            <span>{schema.data ? `${pendingMigrations(schema.data).length} database updates are missing. Some features will not work until they are applied.` : 'The database is behind this version of the site. Redeploy the full stack, including the database.'}</span>
            <Link to="/admin/system?tab=migrations" className="text-xs font-semibold underline">Review</Link>
          </div>
        )}
        {failedJobs > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <span>{failedJobs} background {failedJobs === 1 ? 'job' : 'jobs'} failed on the last run.</span>
            <Link to="/admin/system?tab=jobs" className="text-xs font-semibold underline">Review</Link>
          </div>
        )}

        {(stats?.premium === 0 || stats?.pyq === 0 || stats?.series === 0) && (
          <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <p className="font-medium">Published catalog gaps</p>
            <p className="mt-1 text-xs text-amber-100/80">
              {[
                stats?.premium === 0 ? 'No premium mock tests' : null,
                stats?.pyq === 0 ? 'No PYQ papers' : null,
                stats?.series === 0 ? 'No test series' : null,
              ].filter(Boolean).join(' · ')}. Students only see what is published.
            </p>
          </div>
        )}

        {maintenanceMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <span>Maintenance mode is on. Students cannot use the site.</span>
            <Link to="/admin/settings?tab=platform" className="text-xs font-semibold underline">Change</Link>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {content.isLoading ? [1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24 w-full" />) : (
            <>
              <AdminMetric icon={Users} label="Students" value={show(stats?.students)} hint={`${show(ops?.signupsToday)} joined in 24 hours`} to="/admin/users" />
              <AdminMetric icon={ListChecks} label="Attempts" value={show(stats?.attempts)} hint={`${show(ops?.inProgress)} in progress`} to="/admin/attempts" />
              <AdminMetric icon={ClipboardList} label="Live mock tests" value={show(stats?.mocks)} hint={`${show(stats?.premium)} premium`} to="/admin/mocks" />
              <AdminMetric icon={FileQuestion} label="Published questions" value={show(stats?.publishedQuestions)} hint={`${show(stats?.questions)} in total`} to="/admin/questions?status=PUBLISHED" />
            </>
          )}
        </div>

        <AdminPanel title="Today’s operations" description="Open the queue that needs a person today.">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {[
              { label: 'Pending guardian consent', value: ops?.pendingGuardian, to: '/admin/users?status=PENDING_GUARDIAN' },
              { label: 'In-progress attempts', value: ops?.inProgress, to: '/admin/attempts?status=IN_PROGRESS' },
              { label: 'Inactive for 7 days', value: ops?.inactiveWeek, to: '/admin/users?status=INACTIVE' },
              { label: 'Suspended accounts', value: ops?.suspended, to: '/admin/users?status=SUSPENDED' },
              { label: 'Paid plans ending soon', value: ops?.expiringSoon, to: '/admin/user-subscriptions?filter=EXPIRING' },
              { label: 'New students today', value: ops?.signupsToday, to: '/admin/users?status=NEW' },
            ].map((item) => (
              <Link key={item.label} to={item.to} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2.5 hover:border-sky-400/40 hover:bg-white/[0.05]">
                <span className="text-sm text-zinc-200">{item.label}</span>
                <span className="text-sm font-semibold tabular-nums text-white">{dailyOps.isLoading ? '—' : show(item.value)}</span>
              </Link>
            ))}
          </div>
        </AdminPanel>

        <div className="grid gap-4 lg:grid-cols-5">
          <AdminPanel
            className="lg:col-span-3"
            title="To do"
            description="Urgent items are listed first."
            action={tasks.length > 0 ? <AdminTag tone="warn">{tasks.length} queues</AdminTag> : undefined}
            flush
          >
            {queueQuery.isLoading ? (
              <div className="space-y-2 p-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
            ) : queueQuery.isError ? (
              <div className="p-4"><AdminInlineError message={errorMessage(queueQuery.error, 'Queue counts could not be loaded.')} onRetry={() => { void queueQuery.refetch(); }} /></div>
            ) : (
              <>
                {queue?.failed && <div className="p-3"><AdminInlineError message="Some queue counts could not be loaded. Failed counts are marked unavailable instead of showing as zero." onRetry={() => { void queueQuery.refetch(); }} /></div>}
                {tasks.length === 0 ? (
                  <div className="flex items-center gap-2 px-4 py-8 text-sm text-zinc-300">
                    <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden /> You are all caught up.
                  </div>
                ) : (
                  <ul className="divide-y divide-white/[0.06]">
                    {tasks.map((task) => (
                      <li key={task.label}>
                        <Link to={task.to} className="flex items-center gap-3 px-4 py-2.5 hover:bg-white/[0.04]">
                          <span className={cn('w-8 text-right text-sm font-semibold tabular-nums', task.failed ? 'text-amber-300' : task.urgent ? 'text-amber-300' : 'text-white')}>{task.failed ? '—' : task.count}</span>
                          <span className="min-w-0 flex-1 truncate text-sm text-zinc-200">{task.label}</span>
                          {task.failed && <AdminTag tone="warn">Unavailable</AdminTag>}
                          {task.urgent && !task.failed && <AdminTag tone="warn">Urgent</AdminTag>}
                          <span className="hidden text-xs font-medium text-sky-300 sm:inline">{task.action}</span>
                          <ChevronRight className="h-4 w-4 text-zinc-600" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </AdminPanel>

          <AdminPanel
            className="lg:col-span-2"
            title="Launch checklist"
            description={`${launchDone} of ${LAUNCH.length} ready`}
            action={<AdminTag tone={launchOpen.length === 0 ? 'good' : 'warn'}>{launchOpen.length === 0 ? 'Ready' : `${launchOpen.length} left`}</AdminTag>}
          >
            <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-emerald-400" style={{ width: `${(launchDone / LAUNCH.length) * 100}%` }} />
            </div>
            <ol className="space-y-0.5">
              {LAUNCH.map((item, index) => {
                const done = checks[item.key] === true;
                return (
                  <li key={item.key}>
                    <Link
                      to={item.to}
                      onClick={() => setActiveWorkflow(item.workflow)}
                      className="flex items-center gap-2.5 rounded-md px-1 py-1.5 text-sm hover:bg-white/5"
                    >
                      <AdminStepNumber value={index + 1} done={done} />
                      <span className={cn('flex-1', done ? 'text-zinc-500' : 'text-zinc-100')}>{item.label}</span>
                      {!done && <span className="text-xs font-medium text-sky-300">Set up</span>}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </AdminPanel>
        </div>

        <AdminPanel title="Start a workflow" description="Guided steps for the jobs you do most." action={<AdminLink to="/admin/workflows">All workflows</AdminLink>}>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {ADMIN_WORKFLOWS.slice(0, 4).map((workflow) => {
              const Icon = workflow.icon;
              return (
                <Link key={workflow.id} to={`/admin/workflows?id=${workflow.id}`} className="group rounded-lg border border-white/10 bg-white/[0.02] p-3 hover:border-sky-400/40 hover:bg-white/[0.05]">
                  <div className="flex items-center justify-between">
                    <Icon className="h-4 w-4 text-sky-300" aria-hidden />
                    <ArrowRight className="h-3.5 w-3.5 text-zinc-600 group-hover:text-white" aria-hidden />
                  </div>
                  <p className="mt-2 text-sm font-medium text-white">{workflow.title}</p>
                  <p className="mt-0.5 text-xs text-zinc-400">{workflow.summary}</p>
                </Link>
              );
            })}
          </div>
        </AdminPanel>

        <AdminPanel title="Recent attempts" action={<AdminLink to="/admin/attempts">View all</AdminLink>} flush>
          {recent.isLoading ? (
            <div className="space-y-2 p-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          ) : recent.isError ? (
            <div className="p-4"><AdminInlineError message={errorMessage(recent.error)} onRetry={() => { void recent.refetch(); }} /></div>
          ) : (recent.data || []).length === 0 ? (
            <p className="px-4 py-8 text-sm text-zinc-400">No attempts yet.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {(recent.data || []).map((att) => (
                <li key={att.id}>
                  <Link to={`/admin/attempts/${att.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-white/[0.04]">
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-white">{att.profiles?.full_name || 'Unknown student'}</span>
                      <span className="block truncate text-xs text-zinc-500">{att.mock_test?.title || 'Mock test'} · {new Date(att.started_at).toLocaleString('en-IN')}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {att.score !== null && <span className="text-sm font-semibold tabular-nums text-white">{Math.round(att.score)}</span>}
                      <AdminTag tone={att.status === 'SUBMITTED' ? 'good' : 'warn'}>{humanizeStatus(att.status)}</AdminTag>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </AdminPanel>
      </div>
    </AdminLayout>
  );
}
