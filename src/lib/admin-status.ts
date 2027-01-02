import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { countExpiringPaidSubscriptions } from '@/lib/subscription-expiry';
import { isLegacyGeminiModelId, useAdminAiRuntime } from '@/lib/use-admin-ai-runtime';
import type { AdminNavBadge, AdminWorkflowCheck } from '@/lib/admin-nav';
import { pendingMigrations, useSchemaOverview } from '@/lib/admin-data';
import { isMissingSchemaError } from '@/lib/schema-fallback';

type CountResult = { count: number | null; error: { message: string } | null };

async function count(query: PromiseLike<CountResult>): Promise<number | null> {
  const result = await query;
  return result.error ? null : result.count ?? 0;
}

const head = (table: string, columns = 'id') => supabase.from(table).select(columns, { count: 'exact', head: true });

export interface AdminQueue {
  badges: Record<AdminNavBadge, number | null>;
  reviewQuestions: number | null;
  draftTests: number | null;
  failed: boolean;
}

export function useAdminQueue() {
  return useQuery<AdminQueue>({
    queryKey: ['admin-queue'],
    refetchInterval: 60_000,
    staleTime: 30_000,
    queryFn: async () => {
      const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const [support, ai, reports, refunds, deletions, recon, mail, review, drafts, expiring, integrity] = await Promise.all([
        count(head('staff_support_inquiries', 'id').in('status', ['OPEN', 'IN_PROGRESS'])),
        count(head('questions').eq('source', 'AI_GENERATED').eq('review_status', 'REVIEW')),
        count(head('question_reports').in('status', ['OPEN', 'IN_REVIEW'])),
        count(head('refund_requests').eq('status', 'OPEN')),
        count(head('deletion_requests').in('status', ['REQUESTED', 'SCHEDULED'])),
        count(head('transactions').or(`status.eq.AMOUNT_MISMATCH,status.eq.FAILED,and(status.eq.PENDING,created_at.lt.${staleBefore})`)),
        count(head('mail_outbox').in('status', ['failed', 'bounced'])),
        count(head('questions').eq('review_status', 'REVIEW')),
        count(head('mock_tests').eq('status', 'DRAFT').eq('visibility', 'PUBLIC').is('owner_user_id', null)),
        countExpiringPaidSubscriptions().catch(() => null),
        supabase.rpc('admin_integrity_pending_count').then(({ data, error }) => (error ? null : Number(data ?? 0))),
      ]);
      return {
        badges: {
          'open-inquiries': support,
          'ai-review': ai,
          'question-reports': reports,
          refunds,
          deletions,
          reconciliation: recon,
          'failed-mail': mail,
          'expiring-subscriptions': expiring,
          'integrity-review': integrity,
        },
        reviewQuestions: review,
        draftTests: drafts,
        failed: [support, ai, reports, refunds, deletions, recon, mail, review, drafts, expiring, integrity].some((value) => value === null),
      };
    },
  });
}

export const ADMIN_QUEUE_LABEL: Record<AdminNavBadge, { label: string; action: string; to: string; urgent: boolean }> = {
  'open-inquiries': { label: 'Open support tickets', action: 'Reply', to: '/admin/support?status=OPEN', urgent: true },
  refunds: { label: 'Refund requests', action: 'Decide', to: '/admin/transactions?refunds=open', urgent: true },
  'integrity-review': { label: 'Integrity cases waiting', action: 'Review', to: '/admin/integrity', urgent: true },
  reconciliation: { label: 'Stuck or mismatched payments', action: 'Resolve', to: '/admin/reconciliation', urgent: true },
  deletions: { label: 'Account deletion requests', action: 'Review', to: '/admin/users/deletions', urgent: true },
  'failed-mail': { label: 'Failed or bounced emails', action: 'Inspect', to: '/admin/mail?status=failed', urgent: true },
  'question-reports': { label: 'Reported questions', action: 'Fix', to: '/admin/question-reports', urgent: false },
  'ai-review': { label: 'AI questions to review', action: 'Review', to: '/admin/ai', urgent: false },
  'expiring-subscriptions': { label: 'Paid plans ending soon', action: 'View', to: '/admin/user-subscriptions?filter=EXPIRING', urgent: false },
};

export function useMaintenanceMode() {
  return useQuery<boolean>({
    queryKey: ['admin-dashboard-maintenance'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'maintenance_mode')
        .maybeSingle();
      if (error) throw error;
      return data?.value?.enabled === true;
    },
  });
}

export interface AdminPaymentStatus { key_id: string; key_secret_set: boolean; webhook_secret_set: boolean }

export function useAdminPaymentStatus() {
  return useQuery<AdminPaymentStatus>({
    queryKey: ['admin-payment-settings'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_payment_settings_status');
      if (error) throw error;
      return data as AdminPaymentStatus;
    },
  });
}

export interface AdminMailStatus {
  resend_key_set: boolean;
  from_email: string;
  webhook_secret_set?: boolean;
  dispatch_secret_set?: boolean;
  dispatch_url?: string;
  webhook_url?: string;
}

export function useAdminMailStatus() {
  return useQuery<AdminMailStatus>({
    queryKey: ['admin-mail-settings'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_mail_settings_status');
      if (error) throw error;
      return data as AdminMailStatus;
    },
  });
}

export function useAdminContentStatus() {
  return useQuery({
    queryKey: ['admin-content-status'],
    staleTime: 60_000,
    queryFn: async () => {
      const publicMocks = () => head('mock_tests').eq('status', 'PUBLISHED').eq('visibility', 'PUBLIC').eq('kind', 'STANDARD').is('owner_user_id', null);
      const [chapters, questions, publishedQuestions, review, mocks, premium, series, pyq, students, attempts, today, site] = await Promise.all([
        count(head('chapters')),
        count(head('questions')),
        count(head('questions').eq('review_status', 'PUBLISHED')),
        count(head('questions').eq('review_status', 'REVIEW')),
        count(publicMocks()),
        count(publicMocks().eq('access', 'PREMIUM')),
        count(head('test_series').eq('status', 'PUBLISHED')),
        count(head('pyq_papers').eq('status', 'PUBLISHED')),
        count(head('profiles').eq('role', 'STUDENT')),
        count(head('attempts')),
        count(head('attempts').eq('status', 'SUBMITTED').gte('submitted_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())),
        supabase.from('platform_settings').select('value').eq('key', 'SITE_GLOBAL_PUBLISHED').maybeSingle(),
      ]);
      const siteValue = (site.data?.value ?? {}) as Record<string, unknown>;
      return {
        chapters, questions, publishedQuestions, review, mocks, premium, series, pyq, students, attempts, today,
        invoiceReady: Boolean(String(siteValue.legal_entity_name ?? '').trim() && String(siteValue.gstin ?? '').trim()),
        siteReady: Boolean(site.data),
      };
    },
  });
}

export function useAdminDailyOps() {
  return useQuery({
    queryKey: ['admin-daily-ops'],
    staleTime: 30_000,
    queryFn: async () => {
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const minorYear = new Date().getFullYear() - 18;
      const [pendingGuardian, suspended, inProgress, signupsToday, inactiveWeek, expiringSoon] = await Promise.all([
        count(head('profiles', 'id').eq('role', 'STUDENT').is('guardian_consent_at', null).gt('birth_year', minorYear)),
        count(head('profiles', 'id').eq('status', 'SUSPENDED')),
        count(head('attempts', 'id').eq('status', 'IN_PROGRESS')),
        count(head('profiles', 'id').eq('role', 'STUDENT').gte('created_at', dayAgo)),
        count(head('profiles', 'id').eq('role', 'STUDENT').eq('status', 'ACTIVE').or(`last_active_at.is.null,last_active_at.lt.${weekAgo}`)),
        countExpiringPaidSubscriptions().catch(() => null),
      ]);
      return { pendingGuardian, suspended, inProgress, signupsToday, inactiveWeek, expiringSoon };
    },
  });
}

export type WorkflowChecks = Partial<Record<AdminWorkflowCheck, boolean>>;

export function useWorkflowChecks() {
  const content = useAdminContentStatus();
  const payments = useAdminPaymentStatus();
  const mail = useAdminMailStatus();
  const runtime = useAdminAiRuntime();
  const schema = useSchemaOverview();
  const c = content.data;
  const p = payments.data;
  const m = mail.data;
  const r = runtime.data;
  const has = (value: number | null | undefined) => (value == null ? undefined : value > 0);
  const checks: WorkflowChecks = {
    schema: schema.data
      ? schema.data.failures.length === 0 && pendingMigrations(schema.data).length === 0
      : isMissingSchemaError(schema.error as { code?: string; message?: string } | null) ? false : undefined,
    chapters: has(c?.chapters),
    questions: has(c?.publishedQuestions),
    review: c?.review == null ? undefined : c.review === 0 && (c.publishedQuestions ?? 0) > 0,
    mocks: has(c?.mocks),
    premium: has(c?.premium),
    series: has(c?.series),
    pyq: has(c?.pyq),
    invoice: c ? c.invoiceReady : undefined,
    site: c ? c.siteReady : undefined,
    payments: p ? Boolean(p.key_id && p.key_secret_set && p.webhook_secret_set) : undefined,
    mail: m ? Boolean(m.resend_key_set) : undefined,
    mailDispatch: m ? Boolean(m.dispatch_secret_set) : undefined,
    ai: r ? Boolean(r.ready_provider && r.ready_model && !isLegacyGeminiModelId(r.ready_model)) : undefined,
  };
  return { checks, content, payments, mail, schema };
}
