import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, ExternalLink, Settings2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { useAiGenerationPolicy } from '@/lib/use-ai-generation-policy';
import { cn } from '@/lib/utils';

type ProviderName = 'gemini' | 'openai' | 'litellm';

function parseProvider(value: unknown): { provider: ProviderName; model: string } {
  const v = (value ?? {}) as { provider?: string; model?: string };
  const provider = v.provider === 'openai' || v.provider === 'litellm' ? v.provider : 'gemini';
  return {
    provider,
    model: typeof v.model === 'string' && v.model.trim() ? v.model : 'gemini-3.5-flash-lite',
  };
}

export function AiOpsStatusCard() {
  const { data: policyData, isLoading: policyLoading, isError: policyError } = useAiGenerationPolicy();
  const policy = policyData?.policy;

  const { data: provider, isLoading: providerLoading } = useQuery({
    queryKey: ['admin-ai-provider-settings'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'AI_PROVIDER_SETTINGS')
        .maybeSingle();
      if (error) throw error;
      return parseProvider(data?.value);
    },
  });

  const { data: runtime, isError: runtimeError } = useQuery({
    queryKey: ['admin-ai-runtime'],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Sign in required');
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/generate-ai-questions`, {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
        },
      });
      if (!res.ok) throw new Error('AI runtime status is unavailable');
      return await res.json() as {
        selected_provider: string;
        selected_model: string;
        configured: { gemini: boolean; openai: boolean; litellm: boolean };
        ready_provider: string | null;
        ready_model: string | null;
      };
    },
    retry: false,
  });

  const { data: jobStats, isLoading: jobsLoading } = useQuery({
    queryKey: ['admin-ai-ops-stats'],
    queryFn: async () => {
      const since = new Date();
      since.setDate(since.getDate() - 7);
      const iso = since.toISOString();
      const [failed, running, review, studentMonth] = await Promise.all([
        supabase.from('ai_generation_jobs').select('*', { count: 'exact', head: true }).eq('status', 'FAILED').gte('created_at', iso),
        supabase.from('ai_generation_jobs').select('*', { count: 'exact', head: true }).eq('status', 'RUNNING'),
        supabase.from('questions').select('*', { count: 'exact', head: true }).eq('source', 'AI_GENERATED').eq('review_status', 'REVIEW'),
        supabase.from('ai_usage_ledger').select('*', { count: 'exact', head: true }).eq('purpose', 'STUDENT_DPP').gte('created_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()),
      ]);
      for (const result of [failed, running, review, studentMonth]) {
        if (result.error) throw result.error;
      }
      return {
        failedWeek: failed.count ?? 0,
        running: running.count ?? 0,
        reviewQueue: review.count ?? 0,
        studentDppMonth: studentMonth.count ?? 0,
      };
    },
    refetchInterval: 60_000,
  });

  const loading = policyLoading || providerLoading || jobsLoading;

  const checks = [
    {
      ok: Boolean(policy?.admin_studio_enabled),
      label: policy?.admin_studio_enabled ? 'Admin AI studio is on' : 'Admin AI studio is off',
    },
    {
      ok: Boolean(policy?.student_ai_dpp_enabled),
      label: policy?.student_ai_dpp_enabled ? 'Student AI DPPs are on' : 'Student AI DPPs are off',
    },
    {
      ok: Boolean(provider),
      label: provider ? `Provider: ${provider.provider} · ${provider.model}` : 'Provider not loaded',
    },
    {
      ok: runtimeError ? false : runtime ? Boolean(runtime.ready_provider) : true,
      label: runtimeError
        ? 'Could not check whether the server has an AI provider key'
        : runtime?.ready_provider
          ? `Server can generate with ${runtime.ready_provider} · ${runtime.ready_model}`
          : runtime
            ? 'No AI provider key is configured on the server'
            : 'Checking whether the server has an AI provider key',
    },
    {
      ok: (jobStats?.running ?? 0) === 0,
      label: (jobStats?.running ?? 0) > 0
        ? `${jobStats?.running} job(s) still marked running`
        : 'No stuck running jobs',
    },
    {
      ok: (jobStats?.failedWeek ?? 0) === 0,
      label: (jobStats?.failedWeek ?? 0) > 0
        ? `${jobStats?.failedWeek} failed job(s) in the last 7 days`
        : 'No failed jobs in the last 7 days',
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Activity className="h-4 w-4" aria-hidden /> Operations overview
        </CardTitle>
        <CardDescription>
          Live controls for generation, review, spend, and plan allowances. Secrets stay in Coolify; this page only shows what is safe for staff.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading && <Skeleton className="h-24 w-full" />}
        {policyError && (
          <p role="alert" className="text-sm text-amber-800">
            Generation rules could not be loaded. Defaults are used until the database update that adds AI_GENERATION_POLICY is applied.
          </p>
        )}
        {!loading && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Review queue" value={String(jobStats?.reviewQueue ?? 0)} hint="AI questions waiting" />
              <Stat label="Failed (7d)" value={String(jobStats?.failedWeek ?? 0)} hint="Generation jobs" />
              <Stat label="Running now" value={String(jobStats?.running ?? 0)} hint="Should stay near 0" />
              <Stat label="Student AI DPPs" value={String(jobStats?.studentDppMonth ?? 0)} hint="This calendar month" />
            </div>

            <ul className="space-y-2">
              {checks.map((check) => (
                <li key={check.label} className="flex items-start gap-2 text-sm text-navy-700">
                  {check.ok
                    ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                    : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />}
                  <span>{check.label}</span>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap gap-2">
              <Link to="/admin/questions?status=REVIEW&source=AI_GENERATED" className={linkClass}>
                Review AI questions <ExternalLink className="h-3.5 w-3.5" />
              </Link>
              <Link to="/admin/mocks" className={linkClass}>
                Publish AI drafts <ExternalLink className="h-3.5 w-3.5" />
              </Link>
              <Link to="/admin/subscriptions" className={linkClass}>
                Plan AI DPP quotas <ExternalLink className="h-3.5 w-3.5" />
              </Link>
              <a href="#ai-provider-settings" className={linkClass}>
                <Settings2 className="h-3.5 w-3.5" /> Provider settings
              </a>
              <a href="#ai-generation-rules" className={linkClass}>
                <Settings2 className="h-3.5 w-3.5" /> Generation rules
              </a>
            </div>

            {provider?.provider === 'litellm' && (
              <p className="text-sm text-navy-600">
                LiteLLM is selected. Set <code className="rounded bg-navy-100 px-1">LITELLM_BASE_URL</code> in Coolify
                (and <code className="rounded bg-navy-100 px-1">LITELLM_API_KEY</code> if needed). Vendor keys stay on the LiteLLM server.
              </p>
            )}
            {provider?.provider === 'gemini' && (
              <p className="text-sm text-navy-600">
                Gemini is selected. Set <code className="rounded bg-navy-100 px-1">GEMINI_API_KEY</code> in Coolify before generating.
              </p>
            )}
            {provider?.provider === 'openai' && (
              <p className="text-sm text-navy-600">
                OpenAI is selected. Set <code className="rounded bg-navy-100 px-1">OPENAI_API_KEY</code> in Coolify before generating.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

const linkClass = cn(
  'inline-flex h-10 items-center gap-1.5 rounded-lg border border-navy-200 bg-white px-3 text-sm font-semibold text-navy-800 hover:bg-navy-50',
);

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-navy-200 bg-navy-50/60 p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-navy-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-navy-900">{value}</p>
      <p className="text-xs text-navy-500">{hint}</p>
    </div>
  );
}
