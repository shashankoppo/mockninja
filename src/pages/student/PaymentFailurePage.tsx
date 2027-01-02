import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { XCircle, Ban, RotateCcw, ArrowLeft, LifeBuoy, Clock, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { refreshStudentPlan } from '@/lib/plan-refresh';

interface Transaction {
  id: string;
  invoice_number: string;
  amount_inr: number;
  status: string;
  payment_method: string;
  failure_reason: string | null;
}

export function PaymentFailurePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const txnId = searchParams.get('txn') || '';
  const isPendingRoute = location.pathname === '/payment/pending';
  const isCancelled = searchParams.get('state') === 'cancelled';
  const [pollCount, setPollCount] = useState(0);

  const { data: txn, refetch } = useQuery({
    queryKey: ['checkout-txn-fail', txnId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('transactions')
        .select('id, invoice_number, amount_inr, status, payment_method, failure_reason')
        .eq('id', txnId)
        .maybeSingle();
      if (error) throw error;
      return data as Transaction | null;
    },
    enabled: !!txnId,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      const waiting = isPendingRoute || status === 'PENDING' || status === 'CANCELLED';
      return waiting && pollCount < 20 ? 3000 : false;
    },
  });

  useEffect(() => {
    if (txn?.status === 'SUCCESS') {
      void refreshStudentPlan().then(() => {
        void queryClient.invalidateQueries({ queryKey: ['paid-access'] });
        void queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
      });
      navigate(`/payment/success?txn=${txnId}`, { replace: true });
    }
  }, [txn?.status, navigate, txnId, queryClient]);

  useEffect(() => {
    const waiting = isPendingRoute || txn?.status === 'PENDING' || txn?.status === 'CANCELLED';
    if (!waiting || pollCount >= 20) return;
    const timer = window.setTimeout(() => setPollCount((count) => count + 1), 3000);
    return () => window.clearTimeout(timer);
  }, [isPendingRoute, txn?.status, pollCount]);

  const isPending = isPendingRoute || txn?.status === 'PENDING';
  const cancelledView = (isCancelled || txn?.status === 'CANCELLED') && txn?.status !== 'SUCCESS';
  const Icon = cancelledView && !isPending ? Ban : isPending ? Clock : XCircle;
  const title = cancelledView && !isPending ? 'Payment Cancelled' : isPending ? 'Payment Pending' : 'Payment Failed';
  const message = cancelledView && !isPending
    ? 'Checkout was closed. If a payment was captured, this page will update after verification.'
    : isPending
      ? (pollCount >= 20
        ? 'We have not received payment confirmation yet. Open Billing or contact support with your invoice number if this continues.'
        : 'Your payment is being confirmed. This usually takes a few minutes. Do not pay again until Billing shows the result.')
      : txn?.failure_reason || 'Your payment could not be processed. This can happen due to insufficient funds, an expired card, or a network issue.';

  return (
    <StudentLayout>
      <div className="mx-auto max-w-lg py-8">
        <Card className="border-white/10 bg-[#11121c]">
          <CardContent className="p-8 text-center">
            <div className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full ${cancelledView && !isPending ? 'bg-white/10' : isPending ? 'bg-amber-500/15' : 'bg-vibe-500/15'}`}>
              <Icon className={`h-9 w-9 ${cancelledView && !isPending ? 'text-navy-400' : isPending ? 'text-amber-400' : 'text-vibe-400'}`} />
            </div>
            <h1 className="text-2xl font-bold text-white">{title}</h1>
            <p className="mt-2 text-sm text-navy-400">{message}</p>

            {isPending && pollCount < 20 && (
              <div className="mt-4 flex items-center justify-center gap-2 text-sm text-amber-300">
                <RefreshCw className="h-4 w-4 animate-spin" />
                <span>Checking for updates... ({Math.min(pollCount, 20)}/20)</span>
              </div>
            )}

            {txn && (
              <div className="mt-6 space-y-2 rounded-xl border border-white/10 bg-white/[.02] p-4 text-left text-sm">
                <div className="flex justify-between">
                  <span className="text-navy-400">Reference</span>
                  <span className="font-mono text-white">{txn.invoice_number}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-navy-400">Amount</span>
                  <span className="text-white">₹{txn.amount_inr}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-navy-400">Method</span>
                  <span className="text-white">{txn.payment_method}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-navy-400">Status</span>
                  <Badge variant={isPending ? 'warning' : 'error'}>
                    {cancelledView && !isPending ? 'CANCELLED' : isPending ? 'PENDING' : 'FAILED'}
                  </Badge>
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
              {cancelledView && !isPending ? (
                <>
                  <Button variant="primary" onClick={() => navigate('/subscription')}>
                    <RotateCcw className="h-4 w-4" /> Browse Plans
                  </Button>
                  <Button variant="outline" onClick={() => navigate('/dashboard')}>
                    <ArrowLeft className="h-4 w-4" /> Dashboard
                  </Button>
                </>
              ) : isPending ? (
                <>
                  <Button variant="primary" onClick={() => navigate('/billing')}>
                    <Clock className="h-4 w-4" /> View Billing
                  </Button>
                  <Button variant="outline" onClick={() => { void refetch(); }}>
                    <RefreshCw className="h-4 w-4" /> Refresh Status
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="primary" onClick={() => navigate('/subscription')}>
                    <RotateCcw className="h-4 w-4" /> Try Again
                  </Button>
                  <Button variant="outline" onClick={() => navigate('/contact')}>
                    <LifeBuoy className="h-4 w-4" /> Contact Support
                  </Button>
                </>
              )}
            </div>

            <div className="mt-4">
              <Link to="/dashboard" className="text-xs text-navy-400 underline">
                Back to dashboard
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </StudentLayout>
  );
}
