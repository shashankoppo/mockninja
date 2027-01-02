import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { AiGenerateForm } from '@/components/admin/AiGenerateForm';
import { AiGenerationPolicyCard } from '@/components/admin/AiGenerationPolicyCard';
import { AiPromptSettingsCard } from '@/components/admin/AiPromptSettingsCard';
import { AiOpsStatusCard } from '@/components/admin/AiOpsStatusCard';
import { AiProviderSettingsCard } from '@/components/admin/AiProviderSettingsCard';
import { AiJobsTable } from '@/components/admin/AiJobsTable';
import { AiReviewQueue } from '@/components/admin/AiReviewQueue';
import { AiDraftTests } from '@/components/admin/AiDraftTests';
import { useAdminAiRuntime } from '@/lib/use-admin-ai-runtime';
import { cn } from '@/lib/utils';

interface LedgerRow {
  id: string;
  purpose: 'STUDIO' | 'DAILY_TOPUP' | 'STUDENT_DPP';
  tokens_in: number;
  tokens_out: number;
  cost_paise: number;
  created_at: string;
}

const TABS = [
  { id: 'generate', label: 'Generate', hint: 'Make a draft' },
  { id: 'pipeline', label: 'Pipeline', hint: 'Ready checks and next steps' },
  { id: 'rules', label: 'Rules', hint: 'Limits, switches, prompts' },
  { id: 'provider', label: 'Provider', hint: 'LiteLLM model' },
  { id: 'jobs', label: 'Jobs and spend', hint: 'History and cost' },
] as const;

type TabId = (typeof TABS)[number]['id'];

function useAiUsage() {
  return useQuery({
    queryKey: ['ai-usage-ledger'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ai_usage_ledger')
        .select('id, purpose, tokens_in, tokens_out, cost_paise, created_at')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as LedgerRow[];
    },
  });
}

function startOfMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function formatRupees(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function isTabId(value: string | null): value is TabId {
  return TABS.some((tab) => tab.id === value);
}

export function AdminAiPage() {
  const [params, setParams] = useSearchParams();
  const tab: TabId = isTabId(params.get('tab')) ? params.get('tab') as TabId : 'generate';
  const { data, isLoading, isError, refetch } = useAiUsage();
  const { data: runtime } = useAdminAiRuntime();
  const { data: reviewCount } = useQuery({
    queryKey: ['admin-ai-review-badge'],
    queryFn: async () => {
      const result = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('source', 'AI_GENERATED')
        .eq('review_status', 'REVIEW');
      if (result.error) throw new Error(result.error.message);
      return result.count ?? 0;
    },
  });

  const { data: monthUsage } = useQuery({
    queryKey: ['admin-ai-month-usage', data],
    queryFn: async () => {
      const summary = await supabase.rpc('admin_report_summary');
      if (!summary.error && summary.data && typeof summary.data === 'object') {
        const row = summary.data as { ai_cost_paise_month?: number; ai_tokens_month?: number };
        if (row.ai_cost_paise_month != null || row.ai_tokens_month != null) {
          return {
            spend: Number(row.ai_cost_paise_month ?? 0),
            tokens: Number(row.ai_tokens_month ?? 0),
          };
        }
      }
      const monthRows = (data ?? []).filter((r) => new Date(r.created_at).getTime() >= startOfMonth());
      return {
        spend: monthRows.reduce((sum, r) => sum + r.cost_paise, 0),
        tokens: monthRows.reduce((sum, r) => sum + r.tokens_in + r.tokens_out, 0),
      };
    },
  });
  const monthSpend = monthUsage?.spend ?? 0;
  const monthTokens = monthUsage?.tokens ?? 0;

  const setTab = (next: TabId) => {
    const nextParams = new URLSearchParams(params);
    if (next === 'generate') nextParams.delete('tab');
    else nextParams.set('tab', next);
    setParams(nextParams, { replace: true });
  };

  const usage = useMemo(() => data ?? [], [data]);

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="space-y-3">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-white">AI studio</h1>
            <p className="text-sm text-navy-300">
              Generate a draft, review the questions on this page, then publish the test.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-navy-200">
              <p className="text-[11px] uppercase tracking-wide text-navy-400">LiteLLM</p>
              <p className="font-semibold text-white">{runtime?.ready_model || 'Checking model…'}</p>
            </div>
            <button type="button" onClick={() => setTab('generate')} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-sm text-navy-200">
              <p className="text-[11px] uppercase tracking-wide text-navy-400">Waiting review</p>
              <p className="font-semibold text-white">{reviewCount ?? 0} questions</p>
            </button>
            <Link to="/admin/mocks" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-navy-200">
              <p className="text-[11px] uppercase tracking-wide text-navy-400">Next</p>
              <p className="font-semibold text-white">Publish the draft test</p>
            </Link>
          </div>
        </header>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="AI studio sections">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={cn(
                'rounded-xl border px-3 py-2 text-left text-sm transition-colors',
                tab === item.id
                  ? 'border-govt-400/50 bg-govt-500/15 text-white'
                  : 'border-white/10 bg-white/[0.03] text-navy-300 hover:bg-white/[0.06] hover:text-white',
              )}
            >
              <span className="block font-semibold">{item.label}</span>
              <span className="block text-[11px] text-navy-400">{item.hint}</span>
            </button>
          ))}
        </div>

        {tab === 'generate' && (
          <div className="space-y-6">
            <ErrorBoundary compact><AiGenerateForm /></ErrorBoundary>
            <div id="ai-review-queue">
              <ErrorBoundary compact><AiReviewQueue /></ErrorBoundary>
            </div>
            <ErrorBoundary compact><AiDraftTests /></ErrorBoundary>
          </div>
        )}
        {tab === 'pipeline' && <ErrorBoundary compact><AiOpsStatusCard /></ErrorBoundary>}
        {tab === 'rules' && (
          <div className="space-y-6">
            <ErrorBoundary compact><AiGenerationPolicyCard /></ErrorBoundary>
            <ErrorBoundary compact><AiPromptSettingsCard /></ErrorBoundary>
          </div>
        )}
        {tab === 'provider' && <ErrorBoundary compact><AiProviderSettingsCard /></ErrorBoundary>}
        {tab === 'jobs' && (
          <div className="space-y-6">
            <ErrorBoundary compact><AiJobsTable /></ErrorBoundary>
            {isLoading && <Skeleton className="h-32 w-full" />}
            {isError && (
              <ErrorState
                title="Could not load AI usage"
                action={<button className="text-sm font-medium text-govt-600 underline" onClick={() => refetch()}>Try again</button>}
              />
            )}
            {data && (
              <>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-sm font-medium text-navy-600">Spend this month</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-2xl font-bold tabular-nums text-white">{formatRupees(monthSpend)}</p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-sm font-medium text-navy-600">Tokens this month</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-2xl font-bold tabular-nums text-white">{monthTokens.toLocaleString('en-IN')}</p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-sm font-medium text-navy-600">Recent recorded calls</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-2xl font-bold tabular-nums text-white">{usage.length}</p>
                      <p className="mt-1 text-xs text-navy-400">Latest {usage.length === 200 ? '200' : usage.length} ledger rows</p>
                    </CardContent>
                  </Card>
                </div>

                {usage.length === 0 ? (
                  <EmptyState title="No AI usage yet" description="Usage appears here once AI work is recorded." />
                ) : (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">Recent usage</CardTitle>
                    </CardHeader>
                    <CardContent className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="text-left text-navy-500">
                          <tr>
                            <th className="py-2 pr-4 font-medium">When</th>
                            <th className="py-2 pr-4 font-medium">Purpose</th>
                            <th className="py-2 pr-4 text-right font-medium">Tokens in</th>
                            <th className="py-2 pr-4 text-right font-medium">Tokens out</th>
                            <th className="py-2 text-right font-medium">Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {usage.slice(0, 50).map((r) => (
                            <tr key={r.id} className="border-t border-navy-100 text-navy-800">
                              <td className="py-2 pr-4">{new Date(r.created_at).toLocaleString('en-IN')}</td>
                              <td className="py-2 pr-4">{r.purpose === 'STUDIO' ? 'Admin studio' : r.purpose === 'STUDENT_DPP' ? 'Student AI DPP' : 'Daily top-up'}</td>
                              <td className="py-2 pr-4 text-right tabular-nums">{r.tokens_in.toLocaleString('en-IN')}</td>
                              <td className="py-2 pr-4 text-right tabular-nums">{r.tokens_out.toLocaleString('en-IN')}</td>
                              <td className="py-2 text-right tabular-nums">{formatRupees(r.cost_paise)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </CardContent>
                  </Card>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
