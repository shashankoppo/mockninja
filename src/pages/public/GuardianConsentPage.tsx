import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { PublicLayout } from '@/layouts/PublicLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { supabase } from '@/lib/supabase';

interface ConsentPreview {
  student_name: string;
  guardian_email: string;
  status: string;
  expires_at: string;
}

export function GuardianConsentPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() || '';
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'approve' | 'decline' | null>(null);
  const [done, setDone] = useState<'APPROVED' | 'DECLINED' | null>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['guardian-consent-preview', token],
    enabled: Boolean(token),
    queryFn: async () => {
      const { data: rows, error: previewError } = await supabase.rpc('preview_guardian_consent', { p_token: token });
      if (previewError) {
        const message = previewError.message || '';
        if (/function|schema cache|Could not find|PGRST202|404/i.test(message) || previewError.code === 'PGRST202') {
          throw new Error('Guardian approval is temporarily unavailable because the consent service is not on this server yet. Try again after the latest database update, or contact support.');
        }
        throw previewError;
      }
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row) throw new Error('This consent link is invalid.');
      return row as ConsentPreview;
    },
  });

  const approve = async () => {
    setBusy('approve');
    setActionError(null);
    const { error: approveError } = await supabase.rpc('approve_guardian_consent', { p_token: token });
    setBusy(null);
    if (approveError) {
      setActionError(approveError.message);
      return;
    }
    void supabase.functions.invoke('guardian-consent', { body: { action: 'notify_decision', token } });
    setDone('APPROVED');
    void refetch();
  };

  const decline = async () => {
    setBusy('decline');
    setActionError(null);
    const { error: declineError } = await supabase.rpc('decline_guardian_consent', { p_token: token });
    setBusy(null);
    if (declineError) {
      setActionError(declineError.message);
      return;
    }
    void supabase.functions.invoke('guardian-consent', { body: { action: 'notify_decision', token } });
    setDone('DECLINED');
    void refetch();
  };

  const status = done || data?.status;

  return (
    <PublicLayout>
      <div className="container-app flex min-h-[70vh] items-center justify-center py-16">
        <Card className="w-full max-w-lg border-white/10 bg-[#11121c]">
          <CardContent className="space-y-5 p-8">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-govt-500/15 text-govt-300">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-white">Guardian approval</h1>
                <p className="text-sm text-navy-300">Students under 18 need a parent or guardian to approve this account.</p>
              </div>
            </div>

            {!token && <p className="text-sm text-red-300">This approval link is missing its token.</p>}
            {token && isLoading && <p className="text-sm text-navy-300">Checking this approval link…</p>}
            {token && isError && (
              <p className="text-sm text-red-300">{error instanceof Error ? error.message : 'This consent link is invalid.'}</p>
            )}

            {data && (
              <div className="space-y-3 rounded-xl border border-white/10 bg-white/[.03] p-4 text-sm text-navy-200">
                <p><span className="text-navy-400">Student:</span> {data.student_name}</p>
                <p><span className="text-navy-400">Guardian email:</span> {data.guardian_email}</p>
                <p><span className="text-navy-400">Link expires:</span> {new Date(data.expires_at).toLocaleString()}</p>
              </div>
            )}

            {status === 'APPROVED' && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4 text-sm text-emerald-100">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                Consent is approved. The student can now use Mock Ninja.
              </div>
            )}
            {status === 'DECLINED' && (
              <div className="flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-500/10 p-4 text-sm text-red-100">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                This request was declined. The student cannot use the product until a new request is approved.
              </div>
            )}
            {status === 'EXPIRED' && (
              <p className="text-sm text-amber-200">This link has expired. Ask the student to send a new guardian request.</p>
            )}

            {actionError && <p className="text-sm text-red-300">{actionError}</p>}

            {data?.status === 'PENDING' && !done && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="primary" fullWidth loading={busy === 'approve'} onClick={() => void approve()}>
                  Approve this account
                </Button>
                <Button variant="outline" fullWidth loading={busy === 'decline'} onClick={() => void decline()}>
                  Decline
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PublicLayout>
  );
}
