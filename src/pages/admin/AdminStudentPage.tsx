import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bell, Copy, CreditCard, ListChecks, Target, Wallet } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { AdminLink, AdminMetric, AdminPageHeader, AdminPanel, AdminTabs, AdminTag, errorMessage, humanizeStatus, type AdminTone } from '@/components/admin/AdminUi';
import { AdminLoad, AdminTable } from '@/components/admin/AdminData';
import { NotificationComposer } from '@/pages/admin/AdminNotificationsPage';
import { fmtDate, fmtDateTime, fmtInr, useAdminRpc } from '@/lib/admin-data';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

interface Overview {
  profile: {
    id: string; email: string | null; full_name: string | null; role: string; status: string | null; phone: string | null;
    created_at: string; last_active_at: string | null; birth_year: number | null; entry_source: string | null;
    guardian_email: string | null; guardian_consent_at: string | null; guardian_declined_at: string | null;
    referred_by: string | null; referral_code_used: string | null; weekly_goal: number | null; daily_mock_size: number | null;
    email_nudges: boolean | null; suspended_at: string | null;
  };
  gate: string | null;
  handle: { handle: string; opt_in_leaderboard: boolean; hidden_by_admin: boolean | null } | null;
  referral: { code: string; times_used: number } | null;
  referrals_made: number;
  limits: { plan_name: string; ai_quota: number; bank_quota: number } | null;
  stats: Record<'attempts' | 'submitted' | 'paid_inr' | 'bookmarks' | 'daily_mocks' | 'custom_sets' | 'integrity_events' | 'push_devices', number> & { avg_pct: number | null };
  subscriptions: { id: string; status: string; started_at: string; expires_at: string | null; plan: string | null; price_inr: number | null }[];
  transactions: { id: string; invoice_number: string | null; amount_inr: number; status: string; created_at: string; plan: string | null }[];
  attempts: { id: string; status: string; score: number | null; started_at: string; integrity_outcome: string | null; title: string; total_marks: number | null; kind: string | null }[];
  mastery: { chapter: string; subject: string; belt: string; score: number; evidence_count: number }[];
  focus: string[];
  tickets: { id: string; subject: string; status: string; created_at: string }[];
  notifications: { id: string; type: string; title: string | null; read_at: string | null; created_at: string }[];
  mail: { id: string; subject: string; status: string; last_error: string | null; created_at: string }[];
  consent: { id: string; type: string; created_at: string }[];
}

type Tab = 'learning' | 'billing' | 'messages' | 'account';

const tone = (status: string): AdminTone => {
  const s = status.toUpperCase();
  if (['ACTIVE', 'SUCCESS', 'SUBMITTED', 'SENT', 'RESOLVED', 'CLOSED'].includes(s)) return 'good';
  if (['FAILED', 'BOUNCED', 'SUSPENDED'].includes(s)) return 'bad';
  if (['PENDING', 'IN_PROGRESS', 'OPEN'].includes(s)) return 'warn';
  return 'neutral';
};
const Status = ({ value }: { value: string }) => <AdminTag tone={tone(value)}>{humanizeStatus(value)}</AdminTag>;

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}><dt className="text-xs text-zinc-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-zinc-100">{v ?? '—'}</dd></div>
      ))}
    </dl>
  );
}

export function AdminStudentPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('learning');
  const [busy, setBusy] = useState(false);
  const overview = useAdminRpc<Overview>('admin_student_overview', { p_user_id: id }, Boolean(id));

  const act = async (fn: string, args: Record<string, unknown>, done: string) => {
    setBusy(true);
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) { toast.error(errorMessage(error)); return; }
    toast.success(done);
    void overview.refetch();
    void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <Link to="/admin/users" className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"><ArrowLeft className="h-3.5 w-3.5" /> All students</Link>
        <AdminLoad query={overview} height="h-72">
          {(d) => {
            const p = d.profile;
            const suspended = p.status === 'SUSPENDED';
            return (
              <>
                <AdminPageHeader
                  title={p.full_name || p.email || 'Student'}
                  description={`${p.email ?? ''} · Joined ${fmtDate(p.created_at)} · Last active ${fmtDateTime(p.last_active_at)}`}
                  actions={(
                    <>
                      <Status value={p.status || 'ACTIVE'} />
                      <AdminTag tone="info">{d.limits?.plan_name || 'Free'}</AdminTag>
                      <Button size="sm" variant="outline" onClick={() => setTab('messages')}><Bell className="h-4 w-4" /> Message</Button>
                      {p.email && (
                        <Button size="sm" variant="outline" onClick={() => {
                          void navigator.clipboard.writeText(p.email || '').then(() => toast.success('Email copied')).catch(() => toast.error('Could not copy email'));
                        }}><Copy className="h-4 w-4" /> Copy email</Button>
                      )}
                      {p.email && p.role !== 'ADMIN' && (
                        <Link to={`/admin/user-subscriptions?email=${encodeURIComponent(p.email)}`} className="inline-flex h-8 items-center rounded-lg border border-white/15 px-3 text-xs font-medium text-white hover:bg-white/5">Grant plan</Link>
                      )}
                      {p.role !== 'ADMIN' && Number(p.birth_year) > 0 && new Date().getFullYear() - Number(p.birth_year) < 18 && !p.guardian_consent_at && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                            setBusy(true);
                            const { data, error } = await supabase.functions.invoke('guardian-consent', {
                              body: { user_id: p.id, guardian_email: p.guardian_email, admin_resend: true },
                            });
                            setBusy(false);
                            if (error || data?.error) toast.error(data?.error || error?.message || 'Could not resend consent email');
                            else toast.success(data?.emailed ? 'Consent email resent' : 'Consent request saved. Email was not sent.');
                          }}>Resend consent</Button>
                          <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                            setBusy(true);
                            const { error } = await supabase.rpc('admin_override_guardian_consent', { p_user_id: p.id, p_approve: true, p_note: 'Staff override' });
                            setBusy(false);
                            if (error) { toast.error(error.message); return; }
                            toast.success('Guardian approval recorded');
                            const notify = await supabase.functions.invoke('guardian-consent', { body: { action: 'notify_student', user_id: p.id, approved: true } });
                            if (notify.error || notify.data?.error) toast.error(notify.data?.error || notify.error?.message || 'Approval saved, but the student was not notified.');
                            void overview.refetch();
                          }}>Approve guardian</Button>
                          <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                            setBusy(true);
                            const { error } = await supabase.rpc('admin_override_guardian_consent', { p_user_id: p.id, p_approve: false, p_note: 'Staff override' });
                            setBusy(false);
                            if (error) { toast.error(error.message); return; }
                            toast.success('Guardian decline recorded');
                            const notify = await supabase.functions.invoke('guardian-consent', { body: { action: 'notify_student', user_id: p.id, approved: false } });
                            if (notify.error || notify.data?.error) toast.error(notify.data?.error || notify.error?.message || 'Decline saved, but the student was not notified.');
                            void overview.refetch();
                          }}>Decline guardian</Button>
                        </>
                      )}
                      {p.role !== 'ADMIN' && (
                        <Button size="sm" variant={suspended ? 'success' : 'outline'} disabled={busy} onClick={() => {
                          if (!window.confirm(suspended ? 'Restore this account?' : 'Suspend this account?')) return;
                          void act('suspend_user', { p_user_id: p.id, p_suspend: !suspended }, suspended ? 'Account restored' : 'Account suspended');
                        }}>{suspended ? 'Unsuspend' : 'Suspend'}</Button>
                      )}
                    </>
                  )}
                />
                {d.gate && <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">Access is blocked. The student sees: “{d.gate}”</div>}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <AdminMetric icon={ListChecks} label="Tests submitted" value={d.stats.submitted} hint={`${d.stats.attempts} started`} />
                  <AdminMetric icon={Target} label="Average score" value={d.stats.avg_pct == null ? '—' : `${d.stats.avg_pct}%`} hint={`${d.mastery.length} chapters tracked`} />
                  <AdminMetric icon={Wallet} label="Total paid" value={fmtInr(d.stats.paid_inr)} hint={`${d.transactions.length} recent payments`} />
                  <AdminMetric icon={CreditCard} label="Practice limits" value={`${d.limits?.ai_quota ?? 0} / ${d.limits?.bank_quota ?? 0}`} hint="AI / bank sets per month" to="/admin/user-subscriptions" />
                </div>
                <AdminTabs label="Student sections" value={tab} onChange={setTab} tabs={[
                  { id: 'learning', label: 'Learning' },
                  { id: 'billing', label: 'Plans and payments' },
                  { id: 'messages', label: 'Messages' },
                  { id: 'account', label: 'Account' },
                ]} />

                {tab === 'learning' && (
                  <div className="space-y-4">
                    <AdminPanel title="Recent attempts" flush action={<AdminLink to="/admin/attempts">All attempts</AdminLink>}>
                      <AdminTable rows={d.attempts} rowKey={(a) => a.id} empty="No attempts yet." columns={[
                        { label: 'Test', render: (a) => <div><Link to={`/admin/attempts/${a.id}`} className="text-sky-300 hover:underline">{a.title}</Link><p className="text-xs text-zinc-500">{humanizeStatus(a.kind)}</p></div> },
                        { label: 'Status', render: (a) => <Status value={a.status} /> },
                        { label: 'Score', align: 'right', render: (a) => (a.score == null ? '—' : `${a.score}/${a.total_marks ?? '—'}`) },
                        { label: 'Integrity', render: (a) => (a.integrity_outcome ? <AdminTag tone="warn">{humanizeStatus(a.integrity_outcome)}</AdminTag> : <span className="text-zinc-600">—</span>) },
                        { label: 'Started', render: (a) => fmtDateTime(a.started_at) },
                      ]} />
                    </AdminPanel>
                    <div className="grid items-start gap-4 lg:grid-cols-3">
                      <AdminPanel title="Chapter mastery" className="lg:col-span-2" flush>
                        <AdminTable rows={d.mastery} rowKey={(m) => `${m.subject}-${m.chapter}`} empty="No mastery recorded yet." columns={[
                          { label: 'Chapter', render: (m) => <div>{m.chapter}<p className="text-xs text-zinc-500">{m.subject}</p></div> },
                          { label: 'Belt', render: (m) => <AdminTag>{humanizeStatus(m.belt)}</AdminTag> },
                          { label: 'Score', align: 'right', render: (m) => Math.round(Number(m.score)) },
                          { label: 'Questions', align: 'right', render: (m) => m.evidence_count },
                        ]} />
                      </AdminPanel>
                      <div className="space-y-4">
                        <AdminPanel title="Focus topics">
                          {d.focus.length ? <div className="flex flex-wrap gap-1.5">{d.focus.map((f) => <AdminTag key={f} tone="info">{f}</AdminTag>)}</div> : <p className="text-sm text-zinc-500">None chosen.</p>}
                        </AdminPanel>
                        <AdminPanel title="Activity">
                          <Facts items={[
                            ['Daily sets', d.stats.daily_mocks], ['Custom sets', d.stats.custom_sets],
                            ['Bookmarks', d.stats.bookmarks], ['Integrity events', d.stats.integrity_events],
                            ['Weekly goal', p.weekly_goal], ['Daily set size', p.daily_mock_size],
                          ]} />
                        </AdminPanel>
                      </div>
                    </div>
                  </div>
                )}

                {tab === 'billing' && (
                  <div className="space-y-4">
                    <AdminPanel title="Plans" flush action={<AdminLink to={p.email ? `/admin/user-subscriptions?email=${encodeURIComponent(p.email)}` : '/admin/user-subscriptions'}>Grant or extend a plan</AdminLink>}>
                      <AdminTable rows={d.subscriptions} rowKey={(s) => s.id} empty="No plans yet." columns={[
                        { label: 'Plan', render: (s) => s.plan || 'Removed plan' },
                        { label: 'Status', render: (s) => <Status value={s.status} /> },
                        { label: 'Started', render: (s) => fmtDate(s.started_at) },
                        { label: 'Ends', render: (s) => (s.expires_at ? fmtDate(s.expires_at) : 'No end date') },
                      ]} />
                    </AdminPanel>
                    <AdminPanel title="Payments" flush action={<AdminLink to="/admin/transactions">All payments</AdminLink>}>
                      <AdminTable rows={d.transactions} rowKey={(t) => t.id} empty="No payments yet." columns={[
                        { label: 'Invoice', render: (t) => <span className="font-mono text-xs">{t.invoice_number || '—'}</span> },
                        { label: 'Plan', render: (t) => t.plan || '—' },
                        { label: 'Amount', align: 'right', render: (t) => fmtInr(t.amount_inr) },
                        { label: 'Status', render: (t) => <Status value={t.status} /> },
                        { label: 'Date', render: (t) => fmtDateTime(t.created_at) },
                      ]} />
                    </AdminPanel>
                  </div>
                )}

                {tab === 'messages' && (
                  <div className="grid items-start gap-4 lg:grid-cols-2">
                    <NotificationComposer key={p.id} student={{ id: p.id, email: p.email, full_name: p.full_name }} />
                    <div className="space-y-4">
                      <AdminPanel title="Support tickets" flush action={<AdminLink to="/admin/support">Inbox</AdminLink>}>
                        <AdminTable rows={d.tickets} rowKey={(t) => t.id} empty="No tickets." columns={[
                          { label: 'Subject', render: (t) => <Link to={`/admin/support?id=${t.id}`} className="text-sky-300 hover:underline">{t.subject}</Link> },
                          { label: 'Status', render: (t) => <Status value={t.status} /> },
                          { label: 'Opened', render: (t) => fmtDate(t.created_at) },
                        ]} />
                      </AdminPanel>
                      <AdminPanel title="Notifications" flush>
                        <AdminTable rows={d.notifications} rowKey={(n) => n.id} empty="No notifications." columns={[
                          { label: 'Notification', render: (n) => n.title || humanizeStatus(n.type) },
                          { label: 'Read', render: (n) => (n.read_at ? <AdminTag tone="good">Read</AdminTag> : <AdminTag>Unread</AdminTag>) },
                          { label: 'Sent', render: (n) => fmtDate(n.created_at) },
                        ]} />
                      </AdminPanel>
                      <AdminPanel title="Emails" flush action={<AdminLink to="/admin/mail">Delivery log</AdminLink>}>
                        <AdminTable rows={d.mail} rowKey={(m) => m.id} empty="No emails." columns={[
                          { label: 'Subject', render: (m) => <div>{m.subject}{m.last_error && <p className="text-xs text-red-300">{m.last_error}</p>}</div> },
                          { label: 'Status', render: (m) => <Status value={m.status} /> },
                          { label: 'Date', render: (m) => fmtDate(m.created_at) },
                        ]} />
                      </AdminPanel>
                    </div>
                  </div>
                )}

                {tab === 'account' && (
                  <div className="grid items-start gap-4 lg:grid-cols-2">
                    <AdminPanel title="Account details">
                      <Facts items={[
                        ['Role', humanizeStatus(p.role)], ['Phone', p.phone || '—'],
                        ['Birth year', p.birth_year], ['Signup source', p.entry_source || '—'],
                        ['Guardian', p.guardian_email || '—'],
                        ['Guardian consent', p.guardian_consent_at ? `Given ${fmtDate(p.guardian_consent_at)}` : p.guardian_declined_at ? 'Declined' : 'Not recorded'],
                        ['Engagement emails', p.email_nudges ? 'On' : 'Off'], ['Push devices', d.stats.push_devices],
                      ]} />
                    </AdminPanel>
                    <div className="space-y-4">
                      <AdminPanel title="Leaderboard" action={d.handle ? (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act('admin_set_profile_hidden', { p_user_id: p.id, p_hidden: !d.handle!.hidden_by_admin }, d.handle!.hidden_by_admin ? 'Handle restored' : 'Handle hidden')}>
                          {d.handle.hidden_by_admin ? 'Restore' : 'Hide'}
                        </Button>
                      ) : undefined}>
                        {d.handle ? (
                          <div className="flex flex-wrap items-center gap-2 text-sm text-white">
                            @{d.handle.handle}
                            {d.handle.hidden_by_admin ? <AdminTag tone="bad">Hidden by admin</AdminTag> : <AdminTag tone={d.handle.opt_in_leaderboard ? 'good' : 'neutral'}>{d.handle.opt_in_leaderboard ? 'Visible' : 'Opted out'}</AdminTag>}
                          </div>
                        ) : <p className="text-sm text-zinc-500">No public handle.</p>}
                      </AdminPanel>
                      <AdminPanel title="Referrals" action={<AdminLink to="/admin/referrals">Referrals</AdminLink>}>
                        <Facts items={[
                          ['Code', d.referral?.code || '—'], ['Students referred', d.referrals_made],
                          ['Referred by', p.referred_by ? <Link className="text-sky-300 hover:underline" to={`/admin/users/${p.referred_by}`}>{p.referral_code_used || 'View referrer'}</Link> : '—'],
                        ]} />
                      </AdminPanel>
                      <AdminPanel title="Consent history" flush>
                        <AdminTable rows={d.consent} rowKey={(c) => c.id} empty="No consent events." columns={[
                          { label: 'Event', render: (c) => humanizeStatus(c.type) },
                          { label: 'Date', render: (c) => fmtDateTime(c.created_at) },
                        ]} />
                      </AdminPanel>
                    </div>
                  </div>
                )}
              </>
            );
          }}
        </AdminLoad>
      </div>
    </AdminLayout>
  );
}
