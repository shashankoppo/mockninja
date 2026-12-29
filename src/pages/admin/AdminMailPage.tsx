import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, RefreshCw, Search } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { cn } from '@/lib/utils';

type MailStatus = 'ALL' | 'pending' | 'sending' | 'sent' | 'failed' | 'skipped' | 'bounced';

interface MailRow {
  id: string;
  to_email: string;
  subject: string;
  template_key: string | null;
  kind: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
  resend_id: string | null;
}

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
  sent: 'success',
  pending: 'warning',
  sending: 'warning',
  failed: 'error',
  skipped: 'neutral',
  bounced: 'error',
};

export function AdminMailPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<MailStatus>('ALL');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);

  const { data: rows, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-mail-outbox', status],
    queryFn: async () => {
      let query = supabase
        .from('mail_outbox')
        .select('id, to_email, subject, template_key, kind, status, attempts, last_error, created_at, sent_at, resend_id')
        .order('created_at', { ascending: false })
        .limit(100);
      if (status !== 'ALL') query = query.eq('status', status);
      const { data, error: loadError } = await query;
      if (loadError) throw loadError;
      return (data || []) as MailRow[];
    },
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (rows || []).filter((row) => {
      if (!term) return true;
      return row.to_email.toLowerCase().includes(term)
        || row.subject.toLowerCase().includes(term)
        || (row.template_key || '').toLowerCase().includes(term);
    });
  }, [rows, search]);

  const counts = useMemo(() => {
    const list = rows || [];
    return {
      pending: list.filter((row) => row.status === 'pending' || row.status === 'sending').length,
      sent: list.filter((row) => row.status === 'sent').length,
      failed: list.filter((row) => row.status === 'failed' || row.status === 'bounced').length,
    };
  }, [rows]);

  const dispatch = async (action: 'sweep' | 'retry', id?: string) => {
    setBusy(true);
    const { data: sessionData } = await supabase.auth.getSession();
    const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/mail-dispatch`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionData.session?.access_token || ''}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(action === 'retry' ? { action: 'retry', id } : { action: 'sweep' }),
    });
    const payload = await response.json().catch(() => ({})) as { error?: string; dispatch?: { sent?: number; failed?: number } };
    setBusy(false);
    if (!response.ok) {
      toast.error(payload.error || 'Could not process the mail queue.');
      return;
    }
    toast.success(`Mail queue processed. Sent ${payload.dispatch?.sent ?? 0}, failed ${payload.dispatch?.failed ?? 0}.`);
    void queryClient.invalidateQueries({ queryKey: ['admin-mail-outbox'] });
  };

  const { data: mailStatus } = useQuery({
    queryKey: ['admin-mail-dispatch-status'],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/mail-dispatch`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${sessionData.session?.access_token || ''}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
        },
      });
      const payload = await response.json().catch(() => ({})) as { resend_configured?: boolean; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Could not read mail status.');
      return payload;
    },
  });

  const schemaMissing = isError && isMissingSchemaError(error as { code?: string; message?: string });

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-navy-900">Mail outbox</h1>
            <p className="text-sm text-navy-500">In-app notifications enqueue here, then Resend delivers them with retries.</p>
            {mailStatus && (
              <p className={`mt-2 text-sm font-medium ${mailStatus.resend_configured ? 'text-emerald-700' : 'text-amber-700'}`}>
                {mailStatus.resend_configured
                  ? 'Resend is connected. Process the queue to send waiting mail.'
                  : 'Resend is not connected yet. Save the API key in Billing, then process this queue.'}
              </p>
            )}
          </div>
          <Button variant="primary" onClick={() => void dispatch('sweep')} disabled={busy}>
            <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} /> Process queue
          </Button>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card><CardContent className="p-5"><p className="text-xs text-navy-400">Waiting</p><p className="text-2xl font-bold text-navy-900">{counts.pending}</p></CardContent></Card>
          <Card><CardContent className="p-5"><p className="text-xs text-navy-400">Sent in this view</p><p className="text-2xl font-bold text-navy-900">{counts.sent}</p></CardContent></Card>
          <Card><CardContent className="p-5"><p className="text-xs text-navy-400">Failed or bounced in this view</p><p className="text-2xl font-bold text-navy-900">{counts.failed}</p></CardContent></Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Mail className="h-5 w-5 text-govt-600" /> Delivery log</CardTitle>
            <CardDescription>Search by recipient, subject, or template. Retry failed rows after Resend is configured.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap gap-2">
                {(['ALL', 'pending', 'sending', 'sent', 'failed', 'skipped', 'bounced'] as MailStatus[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setStatus(item)}
                    className={cn('rounded-full px-3 py-1.5 text-sm font-medium', status === item ? 'bg-govt-700 text-white' : 'bg-gray-100 text-navy-600')}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <label className="relative block max-w-sm flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search mail"
                  className="w-full rounded-lg border border-navy-200 py-2 pl-10 pr-3 text-sm"
                />
              </label>
            </div>

            {schemaMissing ? (
              <ErrorState
                title="Mail outbox is not on this database yet"
                description="Apply the latest migrations, then process the queue."
                action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>}
              />
            ) : isError ? (
              <ErrorState title="Could not load mail" description={error instanceof Error ? error.message : undefined} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
            ) : isLoading ? (
              <Skeleton className="h-48 w-full" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-navy-50 text-left text-xs uppercase text-navy-500">
                    <tr>
                      <th className="px-4 py-3">When</th>
                      <th className="px-4 py-3">To</th>
                      <th className="px-4 py-3">Subject</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Attempts</th>
                      <th className="px-4 py-3"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy-100">
                    {filtered.map((row) => (
                      <tr key={row.id}>
                        <td className="px-4 py-3 text-navy-500">{new Date(row.created_at).toLocaleString()}</td>
                        <td className="px-4 py-3">{row.to_email}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-navy-900">{row.subject}</p>
                          <p className="text-xs text-navy-400">{row.template_key || row.kind}</p>
                          {row.last_error && <p className="text-xs text-red-600">{row.last_error}</p>}
                        </td>
                        <td className="px-4 py-3"><Badge variant={STATUS_VARIANT[row.status] || 'neutral'}>{row.status}</Badge></td>
                        <td className="px-4 py-3">{row.attempts}</td>
                        <td className="px-4 py-3">
                          {(row.status === 'failed' || row.status === 'skipped' || row.status === 'sending') && (
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => void dispatch('retry', row.id)}>Retry</Button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {filtered.length === 0 && (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-navy-400">No mail rows match this filter.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
