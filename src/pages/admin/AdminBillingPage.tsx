import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, IndianRupee, Receipt, Sparkles, TrendingUp } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { PaymentGatewayCard } from '@/components/admin/PaymentGatewayCard';
import { AdminInlineError, AdminMetric, AdminPageHeader, AdminPanel, AdminTabs, AdminTag, errorMessage } from '@/components/admin/AdminUi';
import { supabase } from '@/lib/supabase';
import { useAdminPaymentStatus } from '@/lib/admin-status';

type Tab = 'overview' | 'setup';

const rupees = (value: number | undefined) => (value == null ? '—' : `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

const LINKS = [
  { to: '/admin/subscriptions', title: 'Plans and pricing', detail: 'Prices, duration, and practice limits' },
  { to: '/admin/transactions', title: 'Payments and refunds', detail: 'Find a payment or download an invoice' },
  { to: '/admin/user-subscriptions', title: 'Student plans', detail: 'Who is paid and when plans end' },
  { to: '/admin/reconciliation', title: 'Payment issues', detail: 'Fix stuck or mismatched payments' },
  { to: '/admin/promo-codes', title: 'Promo codes', detail: 'Discount codes and limits' },
  { to: '/admin/settings/site', title: 'Invoice details', detail: 'Legal name, GSTIN, and address' },
];

export function AdminBillingPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'setup' ? 'setup' : 'overview';
  const setTab = (next: Tab) => setParams(next === 'setup' ? { tab: 'setup' } : {}, { replace: true });
  const payment = useAdminPaymentStatus();
  const ready = Boolean(payment.data?.key_id && payment.data.key_secret_set && payment.data.webhook_secret_set);

  const sales = useQuery({
    queryKey: ['admin-billing-sales'],
    queryFn: async () => {
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      let total = 0;
      let month = 0;
      let count = 0;
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from('transactions')
          .select('id, amount_inr, created_at')
          .eq('status', 'SUCCESS')
          .order('id')
          .range(from, from + 999);
        if (error) throw new Error(error.message);
        for (const row of data ?? []) {
          const amount = Number(row.amount_inr || 0);
          total += amount;
          count += 1;
          if (new Date(row.created_at).getTime() >= monthStart.getTime()) month += amount;
        }
        if ((data ?? []).length < 1000) break;
      }
      return { total, month, count };
    },
  });

  const aiCost = useQuery({
    queryKey: ['admin-billing-ai-cost'],
    queryFn: async () => {
      const summary = await supabase.rpc('admin_report_summary');
      if (!summary.error && summary.data && typeof summary.data === 'object') {
        return Number((summary.data as { ai_cost_paise_month?: number }).ai_cost_paise_month ?? 0) / 100;
      }
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      let total = 0;
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('ai_usage_ledger').select('cost_paise').gte('created_at', monthStart.toISOString()).order('id').range(from, from + 999);
        if (error) throw new Error(error.message);
        total += (data ?? []).reduce((sum, row) => sum + Number(row.cost_paise || 0), 0);
        if ((data ?? []).length < 1000) break;
      }
      return total / 100;
    },
  });

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader
          title="Billing"
          description="Sales overview and payment gateway setup."
          actions={payment.data && <AdminTag tone={ready ? 'good' : 'warn'} dot>{ready ? 'Razorpay connected' : 'Razorpay setup needed'}</AdminTag>}
        />
        <AdminTabs
          label="Billing sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'overview', label: 'Overview' },
            { id: 'setup', label: 'Razorpay setup', mark: payment.data && !ready ? <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> : undefined },
          ]}
        />

        {tab === 'setup' ? <PaymentGatewayCard /> : (
          <>
            {payment.data && !ready && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/25 bg-amber-500/10 px-4 py-3">
                <p className="text-sm text-amber-100">Students cannot complete paid checkout until Razorpay keys are saved. Webhook confirmation stays closed until the webhook secret is saved.</p>
                <button type="button" onClick={() => setTab('setup')} className="rounded-md bg-amber-400/20 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-400/30">
                  Set up Razorpay
                </button>
              </div>
            )}
            {sales.isError && <AdminInlineError message={errorMessage(sales.error)} onRetry={() => { void sales.refetch(); }} />}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <AdminMetric icon={TrendingUp} label="Sales this month" value={rupees(sales.data?.month)} to="/admin/transactions" />
              <AdminMetric icon={IndianRupee} label="Total sales" value={rupees(sales.data?.total)} hint="Successful payments" to="/admin/transactions" />
              <AdminMetric icon={Receipt} label="Paid transactions" value={sales.data?.count ?? '—'} to="/admin/transactions" />
              <AdminMetric icon={Sparkles} label="AI cost this month" value={rupees(aiCost.data)} hint="Open AI studio for detail" to="/admin/ai?tab=jobs" />
            </div>
            <AdminPanel title="Manage revenue">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {LINKS.map((link) => (
                  <Link key={link.to} to={link.to} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2.5 hover:bg-white/[0.05]">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-white">{link.title}</span>
                      <span className="block truncate text-xs text-zinc-400">{link.detail}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
                  </Link>
                ))}
              </div>
            </AdminPanel>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
