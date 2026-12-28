import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, Loader2, Receipt, RefreshCw, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { toast } from '@/lib/toast';
import { PlanCard, type Plan } from '@/components/student/subscription/PlanCard';
import { PlanComparisonTable } from '@/components/student/subscription/PlanComparisonTable';
import { PlanFaq } from '@/components/student/subscription/PlanFaq';
import { StudentLayout } from '@/layouts/StudentLayout';
import { isFreePlan } from '@/lib/plans';
import { refreshStudentPlan } from '@/lib/plan-refresh';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { fallbackBankQuota } from '@/lib/plan-features';

interface UserSubscription {
  id: string;
  plan_id: string | null;
  status: string;
  expires_at: string | null;
  cancel_at_period_end?: boolean;
}

export function SubscriptionPlansPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [confirmPlanId, setConfirmPlanId] = useState<string | null>(null);

  const {
    data: plans,
    isLoading: plansLoading,
    isError: plansError,
    refetch: refetchPlans,
  } = useQuery({
    queryKey: ['subscription-plans'],
    queryFn: async () => {
      const columns = 'id, name, slug, description, price_inr, billing_period, features_json, is_active, sort_order, pricing_model, mock_quota, ai_dpp_monthly_quota, bank_dpp_monthly_quota';
      const first = await supabase.from('subscription_plans').select(columns).eq('is_active', true).order('sort_order');
      if (!first.error) return (first.data || []) as Plan[];
      const fallback = await supabase
        .from('subscription_plans')
        .select('id, name, slug, description, price_inr, billing_period, features_json, is_active, sort_order, pricing_model, mock_quota, ai_dpp_monthly_quota')
        .eq('is_active', true)
        .order('sort_order');
      if (fallback.error) throw fallback.error;
      return (fallback.data || []).map((row) => ({
        ...row,
        bank_dpp_monthly_quota: fallbackBankQuota(row.slug, row.price_inr),
      })) as Plan[];
    },
  });

  useEffect(() => {
    if (!user) return;
    void refreshStudentPlan().then(() => {
      queryClient.invalidateQueries({ queryKey: ['my-subscription', user.id] });
    });
  }, [user, queryClient]);

  const { data: currentSub } = useQuery({
    queryKey: ['my-subscription', user?.id],
    queryFn: async () => {
      if (!user) return null;
      const preferred = await supabase
        .from('user_subscriptions')
        .select('id, plan_id, status, expires_at, cancel_at_period_end')
        .eq('user_id', user.id)
        .eq('status', 'ACTIVE')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!preferred.error) return preferred.data as UserSubscription | null;
      if (!isMissingSchemaError(preferred.error)) throw preferred.error;
      const fallback = await supabase
        .from('user_subscriptions')
        .select('id, plan_id, status, expires_at')
        .eq('user_id', user.id)
        .eq('status', 'ACTIVE')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (fallback.error) throw fallback.error;
      return fallback.data as UserSubscription | null;
    },
    enabled: !!user,
  });

  const planList = plans ?? [];
  const freePlan = planList.find((p) => isFreePlan(p));
  const currentPlan = currentSub
    ? planList.find((p) => p.id === currentSub.plan_id)
    : freePlan;
  const currentPlanId = currentPlan?.id;
  const isPaidCurrent = !!currentPlan && !isFreePlan(currentPlan);

  const switchToFreeMutation = useMutation({
    mutationFn: async (plan: Plan) => {
      const { data, error } = await supabase.rpc('switch_to_free_plan', { p_plan_id: plan.id });
      if (error) throw error;
      if (typeof data !== 'string') throw new Error('Unexpected response');
    },
    onSuccess: (_, plan) => {
      setConfirmPlanId(null);
      toast.success(isPaidCurrent
        ? (currentSub?.expires_at
          ? `Paid features stay until the current period ends, then ${plan.name} starts.`
          : `You're now on the ${plan.name} plan.`)
        : `You're now on the ${plan.name} plan.`);
      queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
    },
    onError: () => {
      toast.error('Could not change your plan. Please try again.');
    },
  });

  const handleSelect = (plan: Plan) => {
    if (!isFreePlan(plan)) {
      navigate(`/checkout?plan=${plan.slug}`);
      return;
    }
    if (isPaidCurrent) {
      setConfirmPlanId(plan.id);
      return;
    }
    switchToFreeMutation.mutate(plan);
  };

  const getCtaLabel = (plan: Plan) => {
    if (isFreePlan(plan)) return 'Switch to Free after this period';
    if (!currentPlan || isFreePlan(currentPlan)) return `Choose ${plan.name}`;
    if (plan.id === currentPlan.id) return `Renew ${plan.name}`;
    return plan.price_inr > currentPlan.price_inr ? `Upgrade to ${plan.name}` : `Available after ${currentPlan.name} ends`;
  };

  const pendingPlanId = switchToFreeMutation.isPending ? switchToFreeMutation.variables?.id : undefined;

  return (
    <StudentLayout>
      <div className="mx-auto max-w-6xl space-y-10 pb-8">
      <header className="text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-govt-300">Plans</p>
        <h1 className="mt-2 text-3xl font-bold text-white sm:text-4xl">Choose your prep plan</h1>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-navy-300">
          Free includes 5 question-bank DPPs and 2 AI DPPs each month. Paid plans raise those allowances and unlock premium mocks, analytics, and downloads. Payments are one-time for each period.
        </p>
      </header>

      {plansLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-govt-300" aria-label="Loading plans" />
        </div>
      ) : plansError ? (
        <div className="mx-auto flex max-w-xl flex-col items-center gap-4 rounded-2xl border border-red-400/30 bg-red-500/10 px-6 py-10 text-center">
          <AlertCircle className="h-8 w-8 text-red-300" aria-hidden />
          <div>
            <p className="font-semibold text-white">We could not load the plans</p>
            <p className="mt-1 text-sm text-navy-300">Check your connection and try again.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => refetchPlans()}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Try again
          </Button>
        </div>
      ) : planList.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 px-6 py-12 text-center text-sm text-navy-300">
          No plans are available right now. Please check back soon.
        </div>
      ) : (
        <>
          <p className="text-sm text-navy-400">Paid plan prices are shown before GST. GST 18% is added at checkout.</p>
          <section aria-label="Available plans" className="grid items-stretch gap-6 md:grid-cols-3">
            {planList.map((plan) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                isCurrent={plan.id === currentPlanId}
                isLocked={!isFreePlan(plan) && !isPaidCurrent}
                ctaLabel={getCtaLabel(plan)}
                isConfirming={confirmPlanId === plan.id}
                currentPlanName={currentPlan?.name ?? null}
                isPending={pendingPlanId === plan.id}
                onSelect={handleSelect}
                onConfirm={(p) => switchToFreeMutation.mutate(p)}
                onCancelConfirm={() => setConfirmPlanId(null)}
              />
            ))}
          </section>
        </>
      )}

      {planList.length > 0 && (
        <PlanComparisonTable plans={planList} currentPlanId={currentPlanId} />
      )}

      {/* Subscription management: validity, cancel */}
      {isPaidCurrent && currentSub && (
        <Card className="border-white/10 bg-[#11121c]">
          <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-govt-500/15 text-govt-300">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Current plan: {currentPlan?.name}
                </p>
                <p className="text-xs text-navy-400">
                  Status: Active
                  {currentSub.expires_at
                    ? ` · Valid until ${new Date(currentSub.expires_at).toLocaleDateString()}`
                    : ' · No expiry'}
                  {currentSub.cancel_at_period_end ? ' · Cancels at period end' : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {currentPlan && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => navigate(`/checkout?plan=${currentPlan.slug}`)}
                >
                  Renew
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate('/billing')}
              >
                <Receipt className="h-4 w-4" /> Billing
              </Button>
              {freePlan && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmPlanId(freePlan.id)}
                  className="text-vibe-300 hover:text-vibe-200"
                >
                  Return to Free after expiry
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardContent className="flex items-center gap-4 p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-govt-500/15 text-govt-300">
              <Receipt className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">Billing history</p>
              <p className="text-xs text-navy-300">View past payments and invoices</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => navigate('/billing')}>
              View <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
              <ShieldCheck className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">Secure payments</p>
              <p className="text-xs text-navy-300">UPI, cards, and net banking via encrypted gateway</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <PlanFaq />
      </div>
    </StudentLayout>
  );
}
