import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import { PortalOrPublicLayout } from '@/layouts/PortalOrPublicLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useSubscriptionPlans } from '@/features/home/services/queries';
import { useAuth } from '@/lib/auth';
import { bankDppAllowanceLabel, displayPlanFeatures } from '@/lib/plan-features';
import { isFreePlan } from '@/lib/plans';

interface SubPlan {
  id: string;
  name: string;
  slug: string;
  description: string;
  price_inr: number;
  billing_period: string;
  features_json: string[];
  is_active: boolean;
  sort_order: number;
  mock_quota?: number | null;
  ai_dpp_monthly_quota?: number | null;
  bank_dpp_monthly_quota?: number | null;
}

const FALLBACK_PLANS: SubPlan[] = [
  { id: 'f', name: 'Free', slug: 'free', description: 'Start building your practice habit.', price_inr: 0, billing_period: 'MONTHLY', features_json: ['Daily practice set', '5 question-bank DPPs each month', 'Chapter practice within the monthly DPP allowance', 'Free mock tests', '2 AI DPPs each month'], is_active: true, sort_order: 0, mock_quota: null, ai_dpp_monthly_quota: 2, bank_dpp_monthly_quota: 5 },
  { id: 'p', name: 'Pro', slug: 'pro', description: 'Go deeper with complete JEE practice tools.', price_inr: 499, billing_period: 'MONTHLY', features_json: ['Everything in Free', '30 question-bank DPPs each month', 'Premium mock tests', 'Full performance analytics', 'Rank predictor and revision vault', 'Previous-year paper downloads', '15 AI DPPs each month'], is_active: true, sort_order: 1, mock_quota: null, ai_dpp_monthly_quota: 15, bank_dpp_monthly_quota: 30 },
  { id: 'e', name: 'Elite', slug: 'elite', description: 'Maximum prep with everything unlocked.', price_inr: 999, billing_period: 'MONTHLY', features_json: ['Everything in Pro', 'Unlimited question-bank DPPs', '40 AI DPPs each month', 'Personalised study plan', 'Priority support'], is_active: true, sort_order: 2, mock_quota: null, ai_dpp_monthly_quota: 40, bank_dpp_monthly_quota: null },
];

function periodLabel(billing: string): string {
  if (billing === 'YEARLY') return '/year';
  if (billing === 'QUARTERLY') return '/quarter';
  if (billing === 'ONE_TIME') return 'one-time';
  if (billing === 'LIFETIME') return 'lifetime';
  return '/month';
}

export function PricingPage() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const { data: plans, isLoading } = useSubscriptionPlans();
  const activePlans = (plans && plans.length > 0 ? plans : FALLBACK_PLANS) as SubPlan[];
  const popularSlug = 'pro';

  return (
    <PortalOrPublicLayout>
      <div className="container-app py-10">
        <div className="mb-10 text-center">
          <p className="text-sm font-semibold uppercase tracking-[.18em] text-govt-300">Simple plans</p>
          <h1 className="mt-3 text-3xl font-bold text-navy-900 govt-heading sm:text-4xl">{t('pricing.title')}</h1>
          <p className="mx-auto mt-3 max-w-xl text-navy-500">{t('pricing.subtitle')}</p>
          {isLoading && <p className="mt-2 text-xs text-navy-400">Loading the latest plan details…</p>}
        </div>

        <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-2 lg:grid-cols-3">
          {activePlans.map((plan) => {
            const isFree = isFreePlan(plan);
            const isPopular = plan.slug === popularSlug;
            const features = displayPlanFeatures(plan.features_json);
            return (
              <Card
                key={plan.id || plan.slug}
                className={cn(
                  'group relative flex flex-col transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-card-hover',
                  isPopular && 'border-govt-300/50 shadow-glow-vibe ring-1 ring-govt-300/20',
                )}
              >
                {isPopular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <Badge variant="default" className="bg-gradient-to-r from-govt-500 to-vibe-500 text-white">
                      <Sparkles className="h-3 w-3" /> {t('plans.mostPopular')}
                    </Badge>
                  </div>
                )}
                <CardHeader>
                  <CardTitle className="text-2xl govt-heading">{plan.name}</CardTitle>
                  <CardDescription>{plan.description}</CardDescription>
                  <div className="mt-4">
                    {isFree ? (
                      <span className="text-4xl font-bold text-navy-900">Free</span>
                    ) : (
                      <>
                        <span className="text-4xl font-bold text-navy-900">₹{plan.price_inr}</span>
                        <span className="ml-2 text-sm text-navy-500">{periodLabel(plan.billing_period)}</span>
                        <p className="mt-1 text-xs text-navy-500">GST 18% is added at checkout.</p>
                      </>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col">
                  {plan.mock_quota !== null && plan.mock_quota !== undefined && (
                    <p className="mb-1 text-sm font-semibold text-navy-900">{plan.mock_quota} mock tests included</p>
                  )}
                  <p className="mb-1 text-sm font-semibold text-navy-900">{bankDppAllowanceLabel(plan.bank_dpp_monthly_quota ?? (isFreePlan(plan) ? 5 : plan.slug === 'pro' ? 30 : plan.slug === 'elite' ? null : 20))}</p>
                  {typeof plan.ai_dpp_monthly_quota === 'number' && (
                    <p className="mb-4 text-sm font-semibold text-navy-900">{plan.ai_dpp_monthly_quota} AI-generated DPPs each month</p>
                  )}
                  <ul className="mb-6 space-y-3">
                    {features.map((feat) => (
                      <li key={feat} className="flex items-center gap-2 text-sm">
                        <Check className="h-4 w-4 shrink-0 text-teal-300" />
                        <span className="text-navy-200">{feat}</span>
                      </li>
                    ))}
                  </ul>
                  <Link to={session ? '/subscription' : '/signup'} className="mt-auto">
                    <Button variant={isPopular ? 'primary' : 'outline'} fullWidth size="lg">
                      {isFree ? 'Start Free' : `Go ${plan.name}`}
                    </Button>
                  </Link>
                  <p className="mt-3 text-center text-xs text-navy-400">
                    {isFree ? t('plans.noCardRequired') : t('plans.cancelAnytime')}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </PortalOrPublicLayout>
  );
}
