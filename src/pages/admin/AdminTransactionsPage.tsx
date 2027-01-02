import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { supabase } from '@/lib/supabase';
import { invokeRazorpayAdmin } from '@/lib/razorpay-admin';
import { useAuth } from '@/lib/auth';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { firstRelation } from '@/lib/nested';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { buildInvoiceHtml, downloadInvoiceHtml, invoiceBreakdown } from '@/lib/invoice';
import { usePublicSettings } from '@/lib/queries';
import { DEFAULT_SUPPORT_EMAIL, useSupportEmail } from '@/lib/site-settings';
import {
  Search, CheckCircle2, XCircle, AlertCircle,
  RotateCcw, TrendingUp, DollarSign, Receipt, X, Eye, RefreshCw, Download,
} from 'lucide-react';

interface Transaction {
  id: string;
  invoice_number: string;
  user_id: string;
  plan_id: string | null;
  amount_inr: number;
  original_amount_inr: number;
  discount_inr: number;
  referral_discount_inr?: number;
  status: string;
  payment_method: string | null;
  failure_reason: string | null;
  refund_amount_inr: number;
  refund_reason: string | null;
  refunded_at: string | null;
  created_at: string;
  razorpay_payment_id?: string | null;
  razorpay_order_id?: string | null;
  paid_at?: string | null;
  updated_at?: string | null;
  taxable_inr?: number | null;
  gst_inr?: number | null;
  plan?: { name: string } | null;
  user?: { email: string; full_name: string | null } | null;
  promo?: { code: string } | null;
}

interface RefundRequest {
  id: string;
  transaction_id: string;
  user_id: string;
  reason: string;
  status: string;
  admin_note: string | null;
  created_at: string;
  transaction?: { invoice_number: string; amount_inr: number } | null;
  user?: { email: string; full_name: string | null } | null;
}

type StatusFilter = 'ALL' | 'SUCCESS' | 'FAILED' | 'PENDING' | 'CANCELLED' | 'REFUND_PENDING' | 'REFUNDED' | 'AMOUNT_MISMATCH';

const statusConfig: Record<string, { label: string; variant: 'success' | 'error' | 'warning' | 'neutral' }> = {
  SUCCESS: { label: 'Success', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'error' },
  PENDING: { label: 'Pending', variant: 'warning' },
  CANCELLED: { label: 'Cancelled', variant: 'neutral' },
  REFUND_PENDING: { label: 'Refund Pending', variant: 'warning' },
  REFUNDED: { label: 'Refunded', variant: 'neutral' },
  AMOUNT_MISMATCH: { label: 'Amount mismatch', variant: 'error' },
};

export function AdminTransactionsPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { data: supportEmail = DEFAULT_SUPPORT_EMAIL } = useSupportEmail();
  const { data: publicSettings } = usePublicSettings();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [selectedTxn, setSelectedTxn] = useState<Transaction | null>(null);
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [refundView, setRefundView] = useState<RefundRequest | null>(null);
  const [refundNote, setRefundNote] = useState('');
  const [page, setPage] = useState(0);
  const [searchParams] = useSearchParams();
  const refundsRef = useRef<HTMLDivElement>(null);

  const { data: transactions, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-transactions', statusFilter, page, search],
    queryFn: async () => {
      const term = search.trim().replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      let searchIds: string[] = [];
      if (term) {
        const { data: matchedUsers, error: userError } = await supabase.from('profiles').select('id').or(`email.ilike.%${term}%,full_name.ilike.%${term}%`).limit(80);
        if (userError) throw userError;
        searchIds = (matchedUsers || []).map((row) => row.id as string);
      }
      const searchClauses = term
        ? [`invoice_number.ilike.%${term}%`, `razorpay_payment_id.ilike.%${term}%`, `razorpay_order_id.ilike.%${term}%`, ...(searchIds.length > 0 ? [`user_id.in.(${searchIds.join(',')})`] : []), ...(/^[0-9a-f-]{8,}$/i.test(term) ? [`id.eq.${term}`] : [])]
        : [];
      let preferredQuery = supabase
        .from('transactions')
        .select('id, invoice_number, user_id, plan_id, amount_inr, original_amount_inr, discount_inr, referral_discount_inr, status, payment_method, failure_reason, refund_amount_inr, refund_reason, refunded_at, created_at, updated_at, paid_at, taxable_inr, gst_inr, razorpay_payment_id, razorpay_order_id, plan:plan_id(name), user:user_id(email, full_name), promo:promo_code_id(code)')
        .order('created_at', { ascending: false })
        .range(page * 50, page * 50 + 49);
      if (statusFilter !== 'ALL') preferredQuery = preferredQuery.eq('status', statusFilter);
      if (searchClauses.length > 0) preferredQuery = preferredQuery.or(searchClauses.join(','));
      const preferred = await preferredQuery;
      let data = preferred.data as Array<Record<string, unknown>> | null;
      let error = preferred.error;
      if (error && isMissingSchemaError(error)) {
        let fallbackQuery = supabase
          .from('transactions')
          .select('id, invoice_number, user_id, plan_id, amount_inr, original_amount_inr, discount_inr, referral_discount_inr, status, payment_method, failure_reason, refund_amount_inr, refund_reason, refunded_at, created_at, razorpay_payment_id, razorpay_order_id, plan:plan_id(name), user:user_id(email, full_name), promo:promo_code_id(code)')
          .order('created_at', { ascending: false })
          .range(page * 50, page * 50 + 49);
        if (statusFilter !== 'ALL') fallbackQuery = fallbackQuery.eq('status', statusFilter);
        if (searchClauses.length > 0) fallbackQuery = fallbackQuery.or(searchClauses.join(','));
        const fallback = await fallbackQuery;
        data = fallback.data as Array<Record<string, unknown>> | null;
        error = fallback.error;
      }
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        plan: firstRelation(row.plan as Transaction['plan'] | Transaction['plan'][] | null),
        user: firstRelation(row.user as Transaction['user'] | Transaction['user'][] | null),
        promo: firstRelation(row.promo as Transaction['promo'] | Transaction['promo'][] | null),
      })) as Transaction[];
    },
  });

  const { data: refundRequests } = useQuery({
    queryKey: ['admin-refund-requests'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('refund_requests')
        .select('id, transaction_id, user_id, reason, status, admin_note, created_at, transaction:transaction_id(invoice_number, amount_inr), user:user_id(email, full_name)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        transaction: firstRelation(row.transaction as RefundRequest['transaction'] | RefundRequest['transaction'][] | null),
        user: firstRelation(row.user as RefundRequest['user'] | RefundRequest['user'][] | null),
      })) as RefundRequest[];
    },
  });

  useEffect(() => {
    if (searchParams.get('refunds') === 'open') refundsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [searchParams, refundRequests]);

  const filtered = transactions || [];

  const { data: paymentStats, isError: statsError, refetch: refetchStats } = useQuery({
    queryKey: ['admin-transaction-stats'],
    queryFn: async () => {
      const totals = await supabase.rpc('admin_payment_totals');
      if (totals.error) throw totals.error;
      if (!totals.data || typeof totals.data !== 'object') {
        throw new Error('Payment totals could not be loaded.');
      }
      const row = totals.data as { revenue?: number; success_count?: number; failed_count?: number; refund_pending?: number };
      return {
        revenue: Number(row.revenue ?? 0),
        successCount: Number(row.success_count ?? 0),
        failedCount: Number(row.failed_count ?? 0),
        refundPending: Number(row.refund_pending ?? 0),
      };
    },
  });

  const totalRevenue = paymentStats?.revenue;
  const successCount = paymentStats?.successCount;
  const failedCount = paymentStats?.failedCount;
  const refundPending = paymentStats?.refundPending;
  const openRefunds = (refundRequests || []).filter((r) => r.status === 'OPEN').length;

  const approveRefund = async (rr: RefundRequest) => {
    setActioningId(rr.id);
    try {
      const data = await invokeRazorpayAdmin({
        action: 'refund',
        transaction_id: rr.transaction_id,
        refund_request_id: rr.id,
        admin_note: refundNote || null,
      });
      setActioningId(null);
      toast.success(data.local_only
        ? 'Refund recorded on the ledger. This payment had no Razorpay id, so no gateway refund was sent.'
        : 'Refund sent to Razorpay and the ledger was updated.');
    } catch (refundError) {
      setActioningId(null);
      toast.error(refundError instanceof Error ? refundError.message : 'Could not refund this payment.');
      return;
    }
    setRefundView(null);
    setRefundNote('');
    queryClient.invalidateQueries({ queryKey: ['admin-refund-requests'] });
    queryClient.invalidateQueries({ queryKey: ['admin-transactions'] });
  };

  const rejectRefund = async (rr: RefundRequest) => {
    setActioningId(rr.id);
    const { error } = await supabase.from('refund_requests').update({
      status: 'REJECTED',
      admin_note: refundNote || null,
      processed_by: user?.id,
      processed_at: new Date().toISOString(),
    }).eq('id', rr.id);
    setActioningId(null);
    if (error) { toast.error(error.message); return; }
    toast.success('Refund request rejected');
    setRefundView(null);
    setRefundNote('');
    queryClient.invalidateQueries({ queryKey: ['admin-refund-requests'] });
  };

  const refundTxn = async (txn: Transaction) => {
    setActioningId(txn.id);
    try {
      const data = await invokeRazorpayAdmin({
        action: 'refund',
        transaction_id: txn.id,
        admin_note: 'Admin refund from transactions',
      });
      toast.success(data.local_only
        ? 'Refund recorded on the ledger. This payment had no Razorpay id, so no gateway refund was sent.'
        : 'Refund sent to Razorpay and the ledger was updated.');
    } catch (refundError) {
      toast.error(refundError instanceof Error ? refundError.message : 'Could not refund this payment.');
    }
    setActioningId(null);
    queryClient.invalidateQueries({ queryKey: ['admin-transactions'] });
    queryClient.invalidateQueries({ queryKey: ['admin-refund-requests'] });
  };

  const syncTxn = async (txn: Transaction) => {
    setActioningId(txn.id);
    try {
      const data = await invokeRazorpayAdmin({ action: 'sync', transaction_id: txn.id });
      toast.success(data.paid ? 'Payment confirmed and the plan is active.' : 'Razorpay has no captured payment for this order yet.');
    } catch (syncError) {
      toast.error(syncError instanceof Error ? syncError.message : 'Could not check this payment with Razorpay.');
    }
    setActioningId(null);
    queryClient.invalidateQueries({ queryKey: ['admin-transactions'] });
  };

  const markFailed = async (txn: Transaction) => {
    setActioningId(txn.id);
    const { error } = await supabase.rpc('admin_set_transaction_status', {
      p_transaction_id: txn.id,
      p_status: 'FAILED',
      p_reason: 'Marked as failed by admin',
    });
    setActioningId(null);
    if (error) { toast.error(error.message); return; }
    toast.success('Transaction marked as failed');
    queryClient.invalidateQueries({ queryKey: ['admin-transactions'] });
  };

  const statusFilters: StatusFilter[] = ['ALL', 'SUCCESS', 'FAILED', 'PENDING', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'AMOUNT_MISMATCH'];

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Payments and refunds</h1>
          <p className="text-sm text-navy-400">Full visibility into payments, coupon redemptions, revenue, and refund requests.</p>
        </div>

        {/* Stats */}
        {statsError ? (
          <ErrorState title="Payment totals could not load" action={<Button variant="outline" size="sm" onClick={() => { void refetchStats(); }}>Try again</Button>} />
        ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Card className="border-white/10 bg-[#11121c]"><CardContent className="p-5"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-300"><DollarSign className="h-5 w-5" /></div><div><p className="text-2xl font-bold text-white">{totalRevenue == null ? '—' : `₹${totalRevenue}`}</p><p className="text-xs text-navy-400">Revenue</p></div></div></CardContent></Card>
          <Card className="border-white/10 bg-[#11121c]"><CardContent className="p-5"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-govt-500/10 text-govt-300"><TrendingUp className="h-5 w-5" /></div><div><p className="text-2xl font-bold text-white">{successCount ?? '—'}</p><p className="text-xs text-navy-400">Successful</p></div></div></CardContent></Card>
          <Card className="border-white/10 bg-[#11121c]"><CardContent className="p-5"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-vibe-500/10 text-vibe-300"><XCircle className="h-5 w-5" /></div><div><p className="text-2xl font-bold text-white">{failedCount ?? '—'}</p><p className="text-xs text-navy-400">Failed</p></div></div></CardContent></Card>
          <Card className="border-white/10 bg-[#11121c]"><CardContent className="p-5"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-300"><RotateCcw className="h-5 w-5" /></div><div><p className="text-2xl font-bold text-white">{refundPending ?? '—'}</p><p className="text-xs text-navy-400">Refund Pending</p></div></div></CardContent></Card>
          <Card className="border-white/10 bg-[#11121c]"><CardContent className="p-5"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-500/10 text-rose-300"><AlertCircle className="h-5 w-5" /></div><div><p className="text-2xl font-bold text-white">{openRefunds}</p><p className="text-xs text-navy-400">Open Requests</p></div></div></CardContent></Card>
        </div>
        )}

        {/* Refund requests section */}
        <div ref={refundsRef} />
        {(searchParams.get('refunds') === 'open' || (refundRequests || []).filter((r) => r.status === 'OPEN').length > 0) && (
          <Card className="border-amber-500/20 bg-amber-500/[.03]">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base text-white">
                <AlertCircle className="h-5 w-5 text-amber-400" />
                Pending Refund Requests ({(refundRequests || []).filter((r) => r.status === 'OPEN').length})
              </CardTitle>
              <CardDescription className="text-navy-400">Review and approve or reject student refund requests</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {(refundRequests || []).filter((r) => r.status === 'OPEN').length === 0 && (
                <p className="text-sm text-navy-400">No open refund requests.</p>
              )}
              {(refundRequests || []).filter((r) => r.status === 'OPEN').map((rr) => (
                <div key={rr.id} className="rounded-xl border border-white/10 bg-white/[.02] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-white">{(rr.user as { full_name?: string })?.full_name || 'Student'}</span>
                        <span className="text-xs text-navy-400">{(rr.user as { email?: string })?.email}</span>
                        <span className="text-xs text-navy-500">· {(rr.transaction as { invoice_number?: string })?.invoice_number}</span>
                        <span className="text-xs text-navy-500">· ₹{(rr.transaction as { amount_inr?: number })?.amount_inr}</span>
                      </div>
                      <p className="mt-2 text-sm text-navy-200">{rr.reason}</p>
                      <p className="mt-1 text-xs text-navy-500">Submitted: {new Date(rr.created_at).toLocaleString()}</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => { setRefundView(rr); setRefundNote(''); }}>
                      <Eye className="h-4 w-4" /> Review
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Transactions table */}
        <Card className="border-white/10 bg-[#11121c]">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base text-white">All Transactions</CardTitle>
                <CardDescription className="text-navy-400">{filtered.length} transactions</CardDescription>
              </div>
              <div className="relative max-w-xs">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-500" />
                <input
                  type="text"
                  placeholder="Search invoice, email, or payment id..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                  className="w-full rounded-lg border border-white/15 bg-white/[.04] py-2 pl-10 pr-3 text-sm text-white placeholder:text-navy-500 focus:border-govt-400 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {statusFilters.map((s) => (
                <button
                  key={s}
                  onClick={() => setStatusFilter(s)}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-xs font-semibold transition-colors',
                    statusFilter === s ? 'bg-govt-500 text-white' : 'bg-white/5 text-navy-300 hover:bg-white/10',
                  )}
                >
                  {s === 'ALL' ? 'All' : statusConfig[s]?.label || s}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {isError ? (
              <ErrorState title="Could not load transactions" description={error instanceof Error ? error.message : undefined} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
            ) : isLoading ? (
              <Skeleton className="h-64 w-full" />
            ) : filtered.length === 0 ? (
              <div className="py-12 text-center">
                <Receipt className="mx-auto h-10 w-10 text-navy-600" />
                <p className="mt-3 text-sm text-navy-400">No transactions found.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-left text-xs uppercase text-navy-400">
                      <th className="px-4 py-3">Invoice</th>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Plan</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Promo</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filtered.map((txn) => {
                      const sc = statusConfig[txn.status] || statusConfig.PENDING;
                      return (
                        <tr key={txn.id} className="hover:bg-white/[.02]">
                          <td className="px-4 py-3 font-mono text-xs text-navy-200">{txn.invoice_number}</td>
                          <td className="px-4 py-3">
                            <p className="text-sm text-white">{(txn.user as { full_name?: string })?.full_name || '—'}</p>
                            <p className="text-xs text-navy-500">{(txn.user as { email?: string })?.email || ''}</p>
                          </td>
                          <td className="px-4 py-3 text-navy-200">{(txn.plan as { name?: string })?.name || '—'}</td>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-white">₹{txn.amount_inr}</span>
                            {txn.discount_inr > 0 && <span className="ml-1 text-xs text-emerald-300">(-₹{txn.discount_inr})</span>}
                          </td>
                          <td className="px-4 py-3 text-xs text-navy-300">{(txn.promo as { code?: string })?.code || '—'}</td>
                          <td className="px-4 py-3"><Badge variant={sc.variant}>{sc.label}</Badge></td>
                          <td className="px-4 py-3 text-xs text-navy-400">{new Date(txn.created_at).toLocaleDateString()}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="sm" onClick={() => setSelectedTxn(txn)}>
                                <Eye className="h-4 w-4" />
                              </Button>
                              {(txn.status === 'PENDING' || txn.status === 'AMOUNT_MISMATCH') && (
                                <>
                                  <Button variant="ghost" size="sm" onClick={() => void syncTxn(txn)} loading={actioningId === txn.id} title="Check Razorpay and resolve">
                                    <RefreshCw className="h-4 w-4 text-emerald-300" />
                                  </Button>
                                  <Button variant="ghost" size="sm" onClick={() => markFailed(txn)} loading={actioningId === txn.id} title="Mark as failed">
                                    <XCircle className="h-4 w-4 text-vibe-300" />
                                  </Button>
                                </>
                              )}
                              {txn.status === 'SUCCESS' && (
                                <Button variant="ghost" size="sm" onClick={() => void refundTxn(txn)} loading={actioningId === txn.id} title="Refund payment">
                                  <RotateCcw className="h-4 w-4" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</Button>
              <span className="text-xs text-navy-400">Page {page + 1}</span>
              <Button variant="outline" size="sm" disabled={(transactions || []).length < 50} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </CardContent>
        </Card>

        {/* Transaction detail modal */}
        {selectedTxn && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <Card className="w-full max-w-lg border-white/15 bg-[#15161f]">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg text-white">Transaction Details</CardTitle>
                  <button onClick={() => setSelectedTxn(null)} className="text-navy-400 hover:text-white"><X className="h-5 w-5" /></button>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <DetailRow label="Invoice" value={selectedTxn.invoice_number} />
                <DetailRow label="Student" value={`${(selectedTxn.user as { full_name?: string })?.full_name || '—'} (${(selectedTxn.user as { email?: string })?.email || ''})`} />
                <DetailRow label="Plan" value={(selectedTxn.plan as { name?: string })?.name || '—'} />
                <DetailRow label="Original Amount" value={`₹${selectedTxn.original_amount_inr}`} />
                <DetailRow label="Discount" value={`₹${selectedTxn.discount_inr}`} />
                <DetailRow label="Final Amount" value={`₹${selectedTxn.amount_inr}`} />
                <DetailRow label="Payment Method" value={selectedTxn.payment_method || '—'} />
                <DetailRow label="Status" value={selectedTxn.status} />
                {selectedTxn.promo && <DetailRow label="Promo Code" value={(selectedTxn.promo as { code?: string })?.code || '—'} />}
                {selectedTxn.failure_reason && <DetailRow label="Failure Reason" value={selectedTxn.failure_reason} />}
                {selectedTxn.refund_reason && <DetailRow label="Refund Reason" value={selectedTxn.refund_reason} />}
                {selectedTxn.refunded_at && <DetailRow label="Refunded At" value={new Date(selectedTxn.refunded_at).toLocaleString()} />}
                <DetailRow label="Razorpay order" value={selectedTxn.razorpay_order_id || '—'} />
                <DetailRow label="Razorpay payment" value={selectedTxn.razorpay_payment_id || '—'} />
                {typeof selectedTxn.taxable_inr === 'number' && <DetailRow label="Taxable" value={`₹${selectedTxn.taxable_inr}`} />}
                {typeof selectedTxn.gst_inr === 'number' && <DetailRow label="GST" value={`₹${selectedTxn.gst_inr}`} />}
                <DetailRow label="Created" value={new Date(selectedTxn.created_at).toLocaleString()} />
                {selectedTxn.paid_at && <DetailRow label="Paid at" value={new Date(selectedTxn.paid_at).toLocaleString()} />}
                {selectedTxn.updated_at && <DetailRow label="Updated" value={new Date(selectedTxn.updated_at).toLocaleString()} />}
                {(selectedTxn.status === 'SUCCESS' || selectedTxn.status === 'REFUND_PENDING' || selectedTxn.status === 'REFUNDED') && (
                  <div className="pt-3">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const { gst, taxable } = invoiceBreakdown(selectedTxn);
                        downloadInvoiceHtml(selectedTxn.invoice_number, buildInvoiceHtml({
                          invoiceNumber: selectedTxn.invoice_number,
                          createdAt: selectedTxn.created_at,
                          status: selectedTxn.status,
                          billedTo: selectedTxn.user?.email || 'Customer',
                          planName: selectedTxn.plan?.name || 'Subscription',
                          originalAmount: selectedTxn.original_amount_inr,
                          discount: selectedTxn.discount_inr,
                          referralDiscount: selectedTxn.referral_discount_inr ?? 0,
                          paymentMethod: selectedTxn.payment_method,
                          amountInr: selectedTxn.amount_inr,
                          taxable,
                          gst,
                          seller: {
                            legal_entity_name: publicSettings?.legal_entity_name,
                            gstin: publicSettings?.gstin,
                            billing_address: publicSettings?.billing_address,
                            support_email: supportEmail,
                          },
                        }));
                      }}
                    >
                      <Download className="h-4 w-4" /> Download invoice
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {/* Refund review modal */}
        {refundView && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <Card className="w-full max-w-lg border-white/15 bg-[#15161f]">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg text-white">Review Refund Request</CardTitle>
                  <button onClick={() => setRefundView(null)} className="text-navy-400 hover:text-white"><X className="h-5 w-5" /></button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2 text-sm">
                  <DetailRow label="Student" value={(refundView.user as { full_name?: string })?.full_name || '—'} />
                  <DetailRow label="Email" value={(refundView.user as { email?: string })?.email || ''} />
                  <DetailRow label="Invoice" value={(refundView.transaction as { invoice_number?: string })?.invoice_number || ''} />
                  <DetailRow label="Amount" value={`₹${(refundView.transaction as { amount_inr?: number })?.amount_inr || 0}`} />
                  <div>
                    <p className="text-xs font-medium text-navy-400">Reason</p>
                    <p className="mt-1 rounded-lg bg-white/[.03] p-3 text-sm text-white">{refundView.reason}</p>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-navy-400">Admin Note (optional)</label>
                  <textarea
                    value={refundNote}
                    onChange={(e) => setRefundNote(e.target.value)}
                    rows={3}
                    placeholder="Add a note for internal reference..."
                    className="mt-1 w-full rounded-lg border border-white/15 bg-white/[.04] px-3 py-2 text-sm text-white placeholder:text-navy-500 focus:border-govt-400 focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setRefundView(null)}>Cancel</Button>
                  <Button variant="destructive" onClick={() => rejectRefund(refundView)} loading={actioningId === refundView.id}>
                    <XCircle className="h-4 w-4" /> Reject
                  </Button>
                  <Button variant="success" onClick={() => approveRefund(refundView)} loading={actioningId === refundView.id}>
                    <CheckCircle2 className="h-4 w-4" /> Approve Refund
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-navy-400">{label}</span>
      <span className="text-right text-white">{value}</span>
    </div>
  );
}
