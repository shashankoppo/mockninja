import { useEffect, useState, useMemo, useRef } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Check, Lock, ShieldCheck, ArrowLeft, Loader2, Tag, CreditCard,
  AlertCircle, Sparkles, Zap, Crown, Gift,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from '@/lib/toast';
import { bankDppAllowanceLabel, displayPlanFeatures, fallbackBankQuota } from '@/lib/plan-features';
import { isFreePlan } from '@/lib/plans';
import { useAuth } from '@/lib/auth';
import { refreshStudentPlan } from '@/lib/plan-refresh';

interface Plan {
  id: string;
  name: string;
  slug: string;
  description: string;
  price_inr: number;
  billing_period: string;
  features_json: string[];
  ai_dpp_monthly_quota?: number | null;
  bank_dpp_monthly_quota?: number | null;
}

const planIcons: Record<string, typeof Crown> = { free: Sparkles, pro: Zap, elite: Crown };

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill: { name: string; email: string };
  theme: { color: string };
  handler: (response: RazorpayResponse) => void;
  modal: { ondismiss: () => void };
}

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, handler: (data: unknown) => void) => void;
}

export function CheckoutPage() {
  const [searchParams] = useSearchParams();
  const planSlug = searchParams.get('plan') || 'pro';
  const { user } = useAuth();

  const [promoCode, setPromoCode] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<{ code: string; discount: number; promoId: string } | null>(null);
  const [validating, setValidating] = useState(false);
  const [referralCode, setReferralCode] = useState('');
  const [appliedReferral, setAppliedReferral] = useState<{ code: string; discount: number } | null>(null);
  const [referralLoading, setReferralLoading] = useState(false);
  const [referralAvailable, setReferralAvailable] = useState(true);
  const [referralDismissed, setReferralDismissed] = useState(false);
  const [paying, setPaying] = useState(false);
  const [gatewayDown, setGatewayDown] = useState(false);
  const scriptLoadedRef = useRef(false);

  const { data: plan, isLoading, isError: planError, error: planLoadError, refetch: refetchPlan } = useQuery({
    queryKey: ['checkout-plan', planSlug],
    queryFn: async () => {
      const preferred = await supabase
        .from('subscription_plans')
        .select('id, name, slug, description, price_inr, billing_period, features_json, ai_dpp_monthly_quota, bank_dpp_monthly_quota')
        .eq('slug', planSlug)
        .eq('is_active', true)
        .maybeSingle();
      if (!preferred.error) return preferred.data as Plan | null;
      const fallback = await supabase
        .from('subscription_plans')
        .select('id, name, slug, description, price_inr, billing_period, features_json, ai_dpp_monthly_quota')
        .eq('slug', planSlug)
        .eq('is_active', true)
        .maybeSingle();
      if (fallback.error) throw fallback.error;
      return fallback.data as Plan | null;
    },
  });

  const { data: currentSub } = useQuery({
    queryKey: ['checkout-current-plan', user?.id],
    queryFn: async () => {
      if (!user) return null;
      await refreshStudentPlan();
      const { data, error } = await supabase
        .from('user_subscriptions')
        .select('expires_at, plan:plan_id(name, slug, price_inr)')
        .eq('user_id', user.id)
        .eq('status', 'ACTIVE')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });
  const currentPlan = (() => {
    const raw = currentSub?.plan as { name?: string; slug?: string; price_inr?: number } | { name?: string; slug?: string; price_inr?: number }[] | null | undefined;
    return Array.isArray(raw) ? raw[0] ?? null : raw ?? null;
  })();
  const currentActive = !!currentSub && (!currentSub.expires_at || new Date(currentSub.expires_at).getTime() > Date.now());
  const renewingSame = currentActive && currentPlan?.slug === planSlug && (currentPlan?.price_inr ?? 0) > 0;
  const downgradeBlocked = currentActive && (currentPlan?.price_inr ?? 0) > (plan?.price_inr ?? 0);

  useEffect(() => {
    if (!user) return;
    void refreshStudentPlan();
  }, [user]);

  const { data: gatewayStatus, isError: gatewayError } = useQuery({
    queryKey: ['payment-gateway-status'],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) return null;
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/razorpay-order`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
        },
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || 'Could not check whether the payment gateway is configured.');
      }
      const payload = await response.json().catch(() => ({})) as { configured?: boolean; webhook_configured?: boolean };
      return {
        configured: typeof payload.configured === 'boolean' ? payload.configured : null,
        webhookConfigured: typeof payload.webhook_configured === 'boolean' ? payload.webhook_configured : null,
      };
    },
  });
  const gatewayConfigured = gatewayStatus?.configured ?? null;
  const gatewayPending = gatewayConfigured === null && !gatewayError;
  const paymentsOffline = gatewayConfigured === false || gatewayDown;
  const webhookMissing = gatewayStatus?.webhookConfigured === false;

  const originalAmount = plan?.price_inr || 0;

  useEffect(() => {
    if (!user) return;
    void supabase.rpc('preview_referral_discount', { p_code: 'PROBE', p_amount: 100 }).then(({ error }) => {
      if (error && /function|schema cache|Could not find|PGRST202/i.test(error.message || '')) {
        setReferralAvailable(false);
      }
    });
  }, [user]);

  useEffect(() => {
    if (!user || !originalAmount || !referralAvailable || referralDismissed) return;
    const remaining = Math.max(0, originalAmount - (appliedPromo?.discount || 0));
    void supabase.from('profiles').select('referral_code_used').eq('id', user.id).maybeSingle().then(async ({ data }) => {
      const stored = (appliedReferral?.code || data?.referral_code_used || '').trim();
      if (!stored || remaining <= 0) {
        if (remaining <= 0) setAppliedReferral(null);
        return;
      }
      const { data: preview, error } = await supabase.rpc('preview_referral_discount', {
        p_code: stored,
        p_amount: remaining,
      });
      if (error) {
        toast.error('Saved referral code could not be applied. Enter it again if you want the discount.');
        return;
      }
      const row = Array.isArray(preview) ? preview[0] : preview;
      if (row?.valid) {
        setReferralCode(stored.toUpperCase());
        setAppliedReferral({ code: stored.toUpperCase(), discount: row.discount_inr });
      }
    });
  }, [user, originalAmount, appliedPromo?.discount, referralAvailable, appliedReferral?.code, referralDismissed]);

  const promoDiscount = appliedPromo?.discount || 0;
  const referralDiscount = appliedReferral?.discount || 0;
  const totalDiscount = promoDiscount + referralDiscount;
  const finalAmount = useMemo(() => Math.max(0, originalAmount - totalDiscount), [originalAmount, totalDiscount]);
  const gstAmount = Math.round(finalAmount * 0.18);
  const totalAmount = finalAmount + gstAmount;

  const validatePromo = async () => {
    if (!promoCode.trim()) {
      toast.error('Enter a promo code first');
      return;
    }
    setValidating(true);
    try {
      const { data, error } = await supabase.rpc('validate_promo_code', {
        p_code: promoCode.trim(),
        p_plan_slug: planSlug,
        p_amount: originalAmount,
      });
      if (error) throw error;
      const row = data?.[0];
      if (row?.valid) {
        setAppliedPromo({ code: promoCode.trim().toUpperCase(), discount: row.discount_inr, promoId: row.promo_code_id });
        toast.success(row.message || 'Promo code applied!');
      } else {
        setAppliedPromo(null);
        toast.error(row?.message || 'Invalid promo code');
      }
    } catch {
      toast.error('Could not validate promo code');
    }
    setValidating(false);
  };

  const removePromo = () => {
    setAppliedPromo(null);
    setPromoCode('');
  };

  const validateReferral = async () => {
    if (!referralCode.trim()) {
      toast.error('Enter a referral code first');
      return;
    }
    setReferralLoading(true);
    try {
      const remaining = Math.max(0, originalAmount - (appliedPromo?.discount || 0));
      const { data, error } = await supabase.rpc('preview_referral_discount', {
        p_code: referralCode.trim(),
        p_amount: remaining,
      });
      if (error) throw error;
      const row = data?.[0];
      if (row?.valid) {
        setReferralDismissed(false);
        setAppliedReferral({ code: referralCode.trim().toUpperCase(), discount: row.discount_inr });
        toast.success(`Referral applied. You save ₹${row.discount_inr}.`);
      } else {
        setAppliedReferral(null);
        toast.error('Invalid or expired referral code');
      }
    } catch {
      toast.error('Could not validate referral code');
    }
    setReferralLoading(false);
  };

  const removeReferral = () => {
    setReferralDismissed(true);
    setAppliedReferral(null);
    setReferralCode('');
  };

  const loadRazorpayScript = (): Promise<boolean> => {
    if (scriptLoadedRef.current && window.Razorpay) return Promise.resolve(true);
    return new Promise((resolve) => {
      const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
      if (existing) {
        if (window.Razorpay) {
          scriptLoadedRef.current = true;
          resolve(true);
          return;
        }
        existing.addEventListener('load', () => { scriptLoadedRef.current = true; resolve(Boolean(window.Razorpay)); });
        existing.addEventListener('error', () => resolve(false));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = () => { scriptLoadedRef.current = true; resolve(true); };
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const handlePayment = async () => {
    if (!plan || isFreePlan(plan)) return;
    if (downgradeBlocked) {
      toast.error(`You are on ${currentPlan?.name}. A lower plan can start after the current paid period ends.`);
      return;
    }
    const zeroCheckout = totalAmount === 0;
    if (!zeroCheckout && gatewayError) {
      toast.error('Could not check the payment gateway. Please try again.');
      return;
    }
    if (!zeroCheckout && gatewayPending) {
      toast.error('Checking whether payments are available. Try again in a moment.');
      return;
    }
    if (!zeroCheckout && paymentsOffline) {
      toast.error('Payment gateway key is not configured.');
      return;
    }
    setPaying(true);
    try {
      if (!zeroCheckout) {
        const scriptOk = await loadRazorpayScript();
        if (!scriptOk || !window.Razorpay) {
          toast.error('Could not load payment gateway. Please check your connection and try again.');
          setPaying(false);
          return;
        }
      }

      const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/razorpay-order`;
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) {
        toast.error('Your session has expired. Please sign in again.');
        setPaying(false);
        return;
      }
      const orderResponse = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
        },
        body: JSON.stringify({
          planSlug,
          promoCode: appliedPromo?.code,
          referralCode: appliedReferral?.code,
        }),
      });

      if (!orderResponse.ok) {
        const errData = await orderResponse.json().catch(() => ({}));
        if (orderResponse.status === 503) setGatewayDown(true);
        toast.error(errData.error || 'Could not initiate payment. Please try again.');
        setPaying(false);
        return;
      }

      const order = await orderResponse.json();
      if (order.activated) {
        window.location.href = `/payment/success?txn=${order.txnId}`;
        return;
      }

      if (!window.Razorpay) {
        toast.error('Could not load payment gateway. Please check your connection and try again.');
        setPaying(false);
        return;
      }

      const rzp = new window.Razorpay({
        key: order.razorpayKeyId,
        amount: order.amount * 100,
        currency: order.currency,
        name: 'Mock Ninja',
        description: `${order.planName} Plan`,
        order_id: order.orderId,
        prefill: {
          name: order.studentName,
          email: order.studentEmail,
        },
        theme: { color: '#0f766e' },
        handler: async (response) => {
          try {
            const verifyResponse = await fetch(apiUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
                apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
              },
              body: JSON.stringify({
                action: 'verify',
                txn_id: order.txnId,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const verifyPayload = await verifyResponse.json().catch(() => ({})) as { error?: string; verified?: boolean; pending?: boolean };
            if (!verifyResponse.ok || verifyPayload.pending || verifyPayload.verified !== true) {
              toast.error(verifyPayload.error || 'Payment was received but could not be verified yet. Check billing in a minute.');
              window.location.href = `/payment/pending?txn=${order.txnId}`;
              return;
            }
            window.location.href = `/payment/success?txn=${order.txnId}`;
          } catch {
            toast.error('Payment was received but verification failed. Check billing shortly.');
            window.location.href = `/payment/pending?txn=${order.txnId}`;
          }
        },
        modal: {
          ondismiss: () => {
            setPaying(false);
            void fetch(apiUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
                apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
              },
              body: JSON.stringify({ action: 'cancel', txn_id: order.txnId }),
            });
            window.location.href = `/payment/failure?txn=${order.txnId}&state=cancelled`;
          },
        },
      });

      rzp.on('payment.failed', (data: unknown) => {
        const failData = data as { error?: { description?: string } };
        toast.error(failData.error?.description || 'Payment failed. Please try again.');
        window.location.href = `/payment/failure?txn=${order.txnId}`;
      });

      rzp.open();
    } catch {
      toast.error('Something went wrong. Please try again.');
      setPaying(false);
    }
  };

  if (isLoading) {
    return (
      <StudentLayout>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-govt-400" />
        </div>
      </StudentLayout>
    );
  }

  if (planError) {
    return (
      <StudentLayout>
        <div className="mx-auto max-w-md py-20 text-center">
          <AlertCircle className="mx-auto h-12 w-12 text-navy-500" />
          <h2 className="mt-4 text-lg font-semibold text-white">Could not load this plan</h2>
          <p className="mt-2 text-sm text-navy-400">{planLoadError instanceof Error ? planLoadError.message : 'Please try again.'}</p>
          <Button variant="outline" className="mt-4" onClick={() => { void refetchPlan(); }}>Try again</Button>
        </div>
      </StudentLayout>
    );
  }

  if (!plan) {
    return (
      <StudentLayout>
        <div className="mx-auto max-w-md py-20 text-center">
          <AlertCircle className="mx-auto h-12 w-12 text-navy-500" />
          <h2 className="mt-4 text-lg font-semibold text-white">Plan not found</h2>
          <p className="mt-2 text-sm text-navy-400">This plan may have been deactivated. Please choose another plan.</p>
          <Link to="/subscription" className="mt-4 inline-block">
            <Button variant="outline">Back to plans</Button>
          </Link>
        </div>
      </StudentLayout>
    );
  }

  const Icon = planIcons[plan.slug] || Sparkles;
  const periodLabel = plan.billing_period === 'YEARLY'
    ? 'year'
    : plan.billing_period === 'QUARTERLY'
      ? 'quarter'
      : plan.billing_period === 'LIFETIME' || plan.billing_period === 'ONE_TIME'
        ? 'one-time'
        : 'month';
  const bankQuota = plan.bank_dpp_monthly_quota ?? fallbackBankQuota(plan.slug, plan.price_inr);

  return (
    <StudentLayout>
      <div className="mx-auto max-w-5xl space-y-4 sm:space-y-6">
        <div className="flex items-center gap-3">
          <Link to="/subscription">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-white">Checkout</h1>
            <p className="text-sm text-navy-400">
              {renewingSame ? 'Renew this plan for another billing period' : 'Review your order and complete payment'}
            </p>
          </div>
        </div>

        {gatewayError && (
          <div className="flex items-start gap-3 rounded-xl border border-red-400/30 bg-red-500/10 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
            <div>
              <p className="text-sm font-semibold text-red-100">Could not check the payment gateway</p>
              <p className="mt-1 text-sm text-red-100/80">Checkout stayed closed because the gateway status request failed. Refresh this page and try again.</p>
            </div>
          </div>
        )}
        {downgradeBlocked && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div>
              <p className="text-sm font-semibold text-amber-100">Lower plan starts after expiry</p>
              <p className="mt-1 text-sm text-amber-100/80">
                You are on {currentPlan?.name}
                {currentSub?.expires_at ? ` until ${new Date(currentSub.expires_at).toLocaleDateString('en-IN')}` : ''}.
                Paid privileges stay until then. Choose this plan after the current period ends.
              </p>
            </div>
          </div>
        )}
        {renewingSame && currentSub?.expires_at && (
          <div className="rounded-xl border border-govt-400/30 bg-govt-500/10 p-4 text-sm text-govt-100">
            Renewing keeps {currentPlan?.name} and extends access from {new Date(currentSub.expires_at).toLocaleDateString('en-IN')}. Unused days are not lost.
          </div>
        )}
        {currentActive && (currentPlan?.price_inr ?? 0) > 0 && (plan?.price_inr ?? 0) > (currentPlan?.price_inr ?? 0) && (
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-sm text-emerald-100">
            Upgrading from {currentPlan?.name} starts the new plan now and carries unused days from the current period.
          </div>
        )}
        {webhookMissing && !paymentsOffline && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div>
              <p className="text-sm font-semibold text-amber-100">Payment confirmation may take a little longer</p>
              <p className="mt-1 text-sm text-amber-100/80">Checkout can start, but the webhook secret is not saved yet. If you close the payment window, open Billing and refresh before paying again.</p>
            </div>
          </div>
        )}
        {paymentsOffline && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div>
              <p className="text-sm font-semibold text-amber-100">Paid checkout is not open yet</p>
              <p className="mt-1 text-sm text-amber-100/80">Payments will start as soon as Razorpay is connected. Your selected plan and promo stay ready on this page.</p>
            </div>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          {/* Left: Payment info */}
          <div className="space-y-5">
            {/* Payment methods info */}
            <Card className="border-white/10 bg-[#11121c]">
              <CardHeader>
                <CardTitle className="text-base text-white">Payment Method</CardTitle>
                <CardDescription className="text-navy-400">{gatewayPending ? 'Checking whether Razorpay is connected' : paymentsOffline ? 'Payments are paused until the gateway is connected' : 'Pay securely via Razorpay'}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[.02] p-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-govt-500/15 text-govt-300">
                    <CreditCard className="h-5 w-5" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-white">UPI, Card, Net Banking, Wallets</p>
                    <p className="text-xs text-navy-400">All major payment methods supported</p>
                  </div>
                  <Check className="h-5 w-5 text-govt-400" />
                </div>
              </CardContent>
            </Card>

            {/* Security notice */}
            <div className="flex items-center gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4">
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400" />
              <div>
                <p className="text-sm font-medium text-emerald-200">Secure Payment</p>
                <p className="text-xs text-emerald-200/70">Your payment is processed through Razorpay's encrypted gateway. We never store your card details. This is a one-time charge for the selected period, so renew before expiry to keep paid privileges.</p>
              </div>
            </div>
          </div>

          {/* Right: Order summary */}
          <div className="space-y-4">
            <Card className="border-white/10 bg-[#11121c]">
              <CardHeader>
                <CardTitle className="text-base text-white">Order Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Plan info */}
                <div className="flex items-center gap-3 rounded-xl bg-white/[.03] p-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-govt-500/15 text-govt-300">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-white">{plan.name} Plan</p>
                    <p className="text-xs text-navy-400">{plan.description}</p>
                  </div>
                  <Badge variant="neutral">{plan.billing_period}</Badge>
                </div>

                {/* Promo code */}
                <div>
                  <label className="text-xs font-medium text-navy-300">Promo Code</label>
                  {appliedPromo ? (
                    <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-govt-400/30 bg-govt-500/10 px-3 py-2">
                      <Tag className="h-4 w-4 text-govt-300" />
                      <span className="flex-1 text-sm font-semibold text-govt-200">{appliedPromo.code}</span>
                      <span className="text-xs text-govt-300">-₹{appliedPromo.discount}</span>
                      <button onClick={removePromo} className="text-navy-400 hover:text-white">
                        <span className="text-lg">×</span>
                      </button>
                    </div>
                  ) : (
                    <div className="mt-1.5 flex gap-2">
                      <input
                        type="text"
                        value={promoCode}
                        onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                        placeholder="Enter code"
                        className="flex-1 rounded-lg border border-white/15 bg-white/[.04] px-3 py-2 text-sm text-white placeholder:text-navy-500 focus:border-govt-400 focus:outline-none"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={validatePromo}
                        loading={validating}
                      >
                        Apply
                      </Button>
                    </div>
                  )}
                </div>

                {/* Referral code */}
                {referralAvailable && (
                <div>
                  <label className="text-xs font-medium text-navy-300">Referral Code (20% off)</label>
                  {appliedReferral ? (
                    <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2">
                      <Gift className="h-4 w-4 text-emerald-300" />
                      <span className="flex-1 text-sm font-semibold text-emerald-200">{appliedReferral.code}</span>
                      <span className="text-xs text-emerald-300">-₹{appliedReferral.discount}</span>
                      <button onClick={removeReferral} className="text-navy-400 hover:text-white">
                        <span className="text-lg">×</span>
                      </button>
                    </div>
                  ) : (
                    <div className="mt-1.5 flex gap-2">
                      <input
                        type="text"
                        value={referralCode}
                        onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                        placeholder="Enter referral code"
                        className="flex-1 rounded-lg border border-white/15 bg-white/[.04] px-3 py-2 text-sm text-white placeholder:text-navy-500 focus:border-emerald-400 focus:outline-none"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={validateReferral}
                        loading={referralLoading}
                      >
                        Apply
                      </Button>
                    </div>
                  )}
                </div>
                )}

                {/* Price breakdown */}
                <div className="space-y-2 border-t border-white/10 pt-3 text-sm">
                  <div className="flex justify-between text-navy-300">
                    <span>Plan price ({periodLabel})</span>
                    <span className="text-white">₹{originalAmount}</span>
                  </div>
                  {promoDiscount > 0 && (
                    <div className="flex justify-between text-emerald-300">
                      <span>Promo discount</span>
                      <span>-₹{promoDiscount}</span>
                    </div>
                  )}
                  {referralDiscount > 0 && (
                    <div className="flex justify-between text-emerald-300">
                      <span>Referral discount (20%)</span>
                      <span>-₹{referralDiscount}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-navy-300">
                    <span>GST (18%)</span>
                    <span>₹{gstAmount}</span>
                  </div>
                  <div className="flex justify-between border-t border-white/10 pt-2 text-base font-bold">
                    <span className="text-white">Total</span>
                    <span className="text-white">₹{totalAmount}</span>
                  </div>
                </div>

                <Button variant="primary" fullWidth size="lg" onClick={handlePayment} loading={paying} disabled={(paymentsOffline || gatewayError || gatewayPending) && totalAmount > 0 || downgradeBlocked}>
                  <Lock className="h-4 w-4" />
                  {totalAmount === 0 ? (paying ? 'Activating...' : 'Activate with promo') : gatewayPending ? 'Checking payment gateway' : gatewayError ? 'Gateway check failed' : paymentsOffline ? 'Payments open after Razorpay is connected' : downgradeBlocked ? 'Available after current plan ends' : paying ? 'Processing...' : renewingSame ? `Renew for ₹${totalAmount}` : `Pay ₹${totalAmount}`}
                </Button>

                <p className="text-center text-xs text-navy-500">
                  By proceeding, you agree to our <Link to="/terms" className="text-govt-300 underline">Terms</Link>
                </p>
              </CardContent>
            </Card>

            {/* Features included */}
            <Card className="border-white/10 bg-[#11121c]">
              <CardHeader>
                <CardTitle className="text-sm text-white">What's included</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  <li className="flex items-start gap-2 text-sm text-navy-200">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-govt-400" />
                    <span>{bankDppAllowanceLabel(bankQuota)}</span>
                  </li>
                  {typeof plan.ai_dpp_monthly_quota === 'number' && (
                    <li className="flex items-start gap-2 text-sm text-navy-200">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-govt-400" />
                      <span>{plan.ai_dpp_monthly_quota} AI-generated DPPs each month</span>
                    </li>
                  )}
                  {displayPlanFeatures(plan.features_json).map((feat, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-navy-200">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-govt-400" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </StudentLayout>
  );
}
