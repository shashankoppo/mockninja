import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { MailGatewayCard } from '@/components/admin/MailGatewayCard';
import {
  AdminInlineError, AdminMetric, AdminPageHeader, AdminPanel, AdminTabs, AdminTag, errorMessage, humanizeStatus, type AdminTone,
} from '@/components/admin/AdminUi';
import { useAdminMailStatus } from '@/lib/admin-status';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { cn } from '@/lib/utils';

type MailStatus = 'ALL' | 'pending' | 'sending' | 'sent' | 'failed' | 'skipped' | 'bounced';
const MAIL_STATUSES: MailStatus[] = ['ALL', 'pending', 'sending', 'sent', 'failed', 'skipped', 'bounced'];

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
  html: string | null;
}

const STATUS_TONE: Record<string, AdminTone> = {
  sent: 'good',
  pending: 'warn',
  sending: 'info',
  failed: 'bad',
  skipped: 'neutral',
  bounced: 'bad',
};

async function callDispatch(method: 'GET' | 'POST', body?: object) {
  const { data: sessionData } = await supabase.auth.getSession();
  return fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/mail-dispatch`, {
    method,
    headers: {
      Authorization: `Bearer ${sessionData.session?.access_token || ''}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function AdminMailPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab: 'log' | 'setup' = params.get('tab') === 'setup' ? 'setup' : 'log';
  const setTab = (next: 'log' | 'setup') => {
    const nextParams = new URLSearchParams(params);
    if (next === 'setup') nextParams.set('tab', 'setup');
    else nextParams.delete('tab');
    setParams(nextParams, { replace: true });
  };
  const { data: settings } = useAdminMailStatus();
  const urlStatus = params.get('status');
  const [status, setStatus] = useState<MailStatus>(MAIL_STATUSES.includes(urlStatus as MailStatus) ? urlStatus as MailStatus : 'ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => {
    const next = params.get('status');
    setStatus(MAIL_STATUSES.includes(next as MailStatus) ? next as MailStatus : 'ALL');
    setPage(0);
  }, [params]);
  const [busy, setBusy] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const MAIL_PAGE = 250;

  const { data: mailPage, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-mail-outbox', status, page, search],
    queryFn: async () => {
      const term = search.trim().replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      let query = supabase
        .from('mail_outbox')
        .select('id, to_email, subject, template_key, kind, status, attempts, last_error, created_at, sent_at, resend_id, html', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(page * MAIL_PAGE, page * MAIL_PAGE + MAIL_PAGE - 1);
      if (status === 'failed') query = query.in('status', ['failed', 'bounced']);
      else if (status !== 'ALL') query = query.eq('status', status);
      if (term) query = query.or(`to_email.ilike.%${term}%,subject.ilike.%${term}%,template_key.ilike.%${term}%`);
      const { data, error: loadError, count } = await query;
      if (loadError) throw loadError;
      return { rows: (data || []) as MailRow[], total: count ?? (data || []).length };
    },
  });

  const rows = mailPage?.rows;
  const total = mailPage?.total ?? 0;
  const olderExist = total > (page + 1) * MAIL_PAGE || ((rows || []).length === MAIL_PAGE && total > MAIL_PAGE);

  const filtered = rows || [];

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
    try {
      const response = await callDispatch('POST', action === 'retry' ? { action: 'retry', id } : { action: 'sweep' });
      const payload = await response.json().catch(() => ({})) as { error?: string; dispatch?: { sent?: number; failed?: number } };
      if (!response.ok) {
        toast.error(payload.error || 'Could not process the mail queue.');
        return;
      }
      toast.success(`Mail queue processed. Sent ${payload.dispatch?.sent ?? 0}, failed ${payload.dispatch?.failed ?? 0}.`);
      void queryClient.invalidateQueries({ queryKey: ['admin-mail-outbox'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-queue'] });
    } catch {
      toast.error('Could not reach the mail service.');
    } finally {
      setBusy(false);
    }
  };

  const { data: mailStatus } = useQuery({
    queryKey: ['admin-mail-dispatch-status'],
    queryFn: async () => {
      const response = await callDispatch('GET');
      const payload = await response.json().catch(() => ({})) as { resend_configured?: boolean; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Could not read mail status.');
      return payload;
    },
  });

  const schemaMissing = isError && isMissingSchemaError(error as { code?: string; message?: string });
  const connected = mailStatus?.resend_configured ?? settings?.resend_key_set;
  const setupDone = Boolean(connected && settings?.dispatch_secret_set);

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader
          title="Email delivery"
          description="See every email the platform sends and fix delivery problems."
          actions={(
            <>
              {connected !== undefined && <AdminTag tone={connected ? 'good' : 'warn'} dot>{connected ? 'Resend connected' : 'Resend not connected'}</AdminTag>}
              {tab === 'log' && (
                <Button variant="primary" size="sm" onClick={() => void dispatch('sweep')} disabled={busy}>
                  <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} /> Process queue
                </Button>
              )}
            </>
          )}
        />
        <AdminTabs
          label="Email sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'log', label: 'Delivery log' },
            { id: 'setup', label: 'Setup', mark: settings && !setupDone ? <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> : undefined },
          ]}
        />

        {tab === 'setup' ? <MailGatewayCard /> : (
          <>
            {connected === false && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/25 bg-amber-500/10 px-4 py-3">
                <p className="text-sm text-amber-100">Emails are being queued but cannot be sent until Resend is connected.</p>
                <button type="button" onClick={() => setTab('setup')} className="rounded-md bg-amber-400/20 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-400/30">
                  Set up email
                </button>
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <AdminMetric label="Waiting" value={counts.pending} hint="On this page" />
              <AdminMetric label="Sent" value={counts.sent} hint="On this page" />
              <AdminMetric label="Failed or bounced" value={counts.failed} hint="On this page" />
            </div>

            <AdminPanel flush>
              <div className="flex flex-col gap-3 border-b border-white/[0.06] p-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap gap-1">
                  {MAIL_STATUSES.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={status === item}
                      onClick={() => {
                        setStatus(item);
                        setPage(0);
                        setPreviewId(null);
                        const next = new URLSearchParams(params);
                        if (item === 'ALL') next.delete('status');
                        else next.set('status', item);
                        setParams(next, { replace: true });
                      }}
                      className={cn('rounded-md px-2.5 py-1 text-xs font-medium', status === item ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white')}
                    >
                      {humanizeStatus(item)}
                    </button>
                  ))}
                </div>
                <label className="relative block lg:w-64">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
                  <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search email, subject, or template" aria-label="Search email" className="h-8 w-full rounded-lg border pl-9 pr-3 text-sm" />
                </label>
              </div>

              {schemaMissing ? (
                <div className="p-4"><AdminInlineError message="The email outbox is not on this database yet. Apply the latest migrations." onRetry={() => { void refetch(); }} /></div>
              ) : isError ? (
                <div className="p-4"><AdminInlineError message={errorMessage(error)} onRetry={() => { void refetch(); }} /></div>
              ) : isLoading ? (
                <div className="p-4"><Skeleton className="h-48 w-full" /></div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-zinc-500">
                      <tr>
                        <th className="px-4 py-2 font-medium">When</th>
                        <th className="px-4 py-2 font-medium">To</th>
                        <th className="px-4 py-2 font-medium">Subject</th>
                        <th className="px-4 py-2 font-medium">Status</th>
                        <th className="px-4 py-2 font-medium">Tries</th>
                        <th className="px-4 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {filtered.map((row) => (
                        <tr key={row.id}>
                          <td className="whitespace-nowrap px-4 py-2.5 text-xs text-zinc-400">{new Date(row.created_at).toLocaleString('en-IN')}</td>
                          <td className="px-4 py-2.5 text-zinc-200">{row.to_email}</td>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-white">{row.subject}</p>
                            <p className="text-xs text-zinc-500">{humanizeStatus(row.template_key || row.kind)}</p>
                            {row.last_error && <p className="text-xs text-red-300">{row.last_error}</p>}
                          </td>
                          <td className="px-4 py-2.5"><AdminTag tone={STATUS_TONE[row.status] || 'neutral'} dot>{humanizeStatus(row.status)}</AdminTag></td>
                          <td className="px-4 py-2.5 tabular-nums text-zinc-300">{row.attempts}</td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="flex justify-end gap-2">
                              <Button size="sm" variant="outline" onClick={() => setPreviewId(previewId === row.id ? null : row.id)}>{previewId === row.id ? 'Hide' : 'Preview'}</Button>
                              {(row.status === 'failed' || row.status === 'skipped' || row.status === 'sending') && (
                                <Button size="sm" variant="outline" disabled={busy} onClick={() => void dispatch('retry', row.id)}>Retry</Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {filtered.length === 0 && (
                        <tr><td colSpan={6} className="px-4 py-8 text-center text-zinc-500">{search.trim() ? 'No emails on this page match that search.' : 'No emails match this filter.'}</td></tr>
                      )}
                    </tbody>
                  </table>
                  <div className="flex flex-col gap-2 border-t border-white/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-zinc-500">
                      Showing {rows?.length ?? 0} of {total} {total === 1 ? 'email' : 'emails'}
                      {olderExist ? '. Older emails exist on later pages.' : '.'}
                    </p>
                    {(page > 0 || (rows || []).length === MAIL_PAGE || olderExist) && (
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" disabled={page === 0} onClick={() => { setPage((p) => Math.max(0, p - 1)); setPreviewId(null); }}>Previous</Button>
                        <span className="text-xs text-zinc-500">Page {page + 1}</span>
                        <Button variant="outline" size="sm" disabled={!olderExist && (rows || []).length < MAIL_PAGE} onClick={() => { setPage((p) => p + 1); setPreviewId(null); }}>Next</Button>
                      </div>
                    )}
                  </div>
                  {previewId && (
                    <div className="border-t border-white/[0.06] p-4">
                      <p className="mb-2 text-xs text-zinc-500">Email body</p>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-black/20 p-3 text-xs text-zinc-200">
                        {(filtered.find((row) => row.id === previewId)?.html || 'No body stored.').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </AdminPanel>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
