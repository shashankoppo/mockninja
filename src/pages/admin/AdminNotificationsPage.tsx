import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { AdminPageHeader, AdminPanel, AdminTag, errorMessage, humanizeStatus } from '@/components/admin/AdminUi';
import { AdminLoad, AdminPager, AdminSearch, AdminTable, StudentLink } from '@/components/admin/AdminData';
import { fmtDateTime, lookupPeople, personLabel, searchTerm, type PersonRef } from '@/lib/admin-data';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

type Audience = 'ALL' | 'PAID' | 'FREE' | 'ONE';
const AUDIENCES: { id: Audience; label: string }[] = [
  { id: 'ONE', label: 'One student' },
  { id: 'PAID', label: 'Paid students' },
  { id: 'FREE', label: 'Free students' },
  { id: 'ALL', label: 'All students' },
];
const field = 'mt-1 w-full rounded-lg border px-3 py-2 text-sm';

export function NotificationComposer({ student }: { student?: PersonRef }) {
  const queryClient = useQueryClient();
  const [audience, setAudience] = useState<Audience>('ONE');
  const [picked, setPicked] = useState<PersonRef | null>(student ?? null);
  const [lookup, setLookup] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [email, setEmail] = useState(false);
  const [sending, setSending] = useState(false);
  const term = searchTerm(lookup);

  const matches = useQuery({
    queryKey: ['admin-student-lookup', term],
    enabled: !student && audience === 'ONE' && !picked && term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('id, email, full_name')
        .or(`full_name.ilike.%${term}%,email.ilike.%${term}%`).limit(6);
      if (error) throw error;
      return (data || []) as PersonRef[];
    },
  });

  const ready = title.trim().length >= 3 && body.trim().length >= 3 && (audience !== 'ONE' || Boolean(picked));
  const target = audience === 'ONE' ? personLabel(picked ?? undefined) ?? 'this student' : AUDIENCES.find((a) => a.id === audience)!.label.toLowerCase();
  const audienceCount = useQuery({
    queryKey: ['admin-notification-audience', audience, picked?.id ?? null],
    enabled: audience !== 'ONE' || Boolean(picked),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_notification_audience_count', {
        p_audience: audience,
        p_user_id: audience === 'ONE' ? picked?.id : null,
      });
      if (error) throw error;
      return Number(data ?? 0);
    },
  });

  const send = async () => {
    const countLabel = audienceCount.data == null ? target : `${audienceCount.data} ${audienceCount.data === 1 ? 'student' : 'students'}`;
    if (!window.confirm(`Send “${title.trim()}” to ${countLabel}${email ? ' in the app and by email' : ' in the app'}?`)) return;
    setSending(true);
    const { data, error } = await supabase.rpc('admin_send_notification', {
      p_audience: audience, p_title: title.trim(), p_body: body.trim(), p_email: email,
      p_user_id: audience === 'ONE' ? picked?.id : null,
    });
    setSending(false);
    if (error) { toast.error(errorMessage(error)); return; }
    const count = Number(data ?? 0);
    if (count === 0) { toast.error('No students matched that audience.'); return; }
    toast.success(`Sent to ${count} ${count === 1 ? 'student' : 'students'}.`);
    setTitle(''); setBody(''); setEmail(false);
    void queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-rpc', 'admin_student_overview'] });
  };

  return (
    <AdminPanel title="Send a notification" description="Students see this in their notification bell.">
      <div className="space-y-3">
        {!student && (
          <label className="block text-xs text-zinc-400">
            Audience
            <select className={field} value={audience} onChange={(e) => setAudience(e.target.value as Audience)}>
              {AUDIENCES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
        )}
        {!student && audience === 'ONE' && (
          picked ? (
            <div className="flex items-center justify-between rounded-lg border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-sm text-sky-100">
              <span>{picked.full_name || picked.email} <span className="text-xs text-sky-200/70">{picked.full_name ? picked.email : ''}</span></span>
              <button type="button" className="text-xs underline" onClick={() => setPicked(null)}>Change</button>
            </div>
          ) : (
            <div className="relative">
              <AdminSearch value={lookup} onChange={setLookup} placeholder="Find a student by name or email" />
              {matches.data && term.length >= 2 && (
                <ul className="mt-1 max-w-sm overflow-hidden rounded-lg border border-white/10">
                  {matches.data.length === 0 && <li className="px-3 py-2 text-xs text-zinc-500">No student found.</li>}
                  {matches.data.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="block w-full px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/5" onClick={() => { setPicked(p); setLookup(''); }}>
                        {p.full_name || p.email}{p.full_name && <span className="ml-2 text-xs text-zinc-500">{p.email}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        )}
        <label className="block text-xs text-zinc-400">
          Title
          <input className={field} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Short headline" />
        </label>
        <label className="block text-xs text-zinc-400">
          Message
          <textarea className={field} rows={4} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} placeholder="What students need to know" />
        </label>
        <label className="flex items-start gap-2 text-sm text-zinc-200">
          <input type="checkbox" className="mt-1" checked={email} onChange={(e) => setEmail(e.target.checked)} />
          <span>
            Also send by email
            <span className="block text-xs text-zinc-500">{audience === 'ONE' ? 'Delivered as an account message.' : 'Only students who allow engagement emails receive it.'}</span>
          </span>
        </label>
        {audienceCount.data != null && (
          <p className="text-xs text-zinc-400">This will reach {audienceCount.data} {audienceCount.data === 1 ? 'student' : 'students'}.</p>
        )}
        {audienceCount.isError && <p className="text-xs text-amber-300">Could not count the audience. Sending still checks who matches.</p>}
        <Button size="sm" disabled={!ready || sending} onClick={() => void send()}>
          <Send className="h-4 w-4" /> {sending ? 'Sending…' : 'Send notification'}
        </Button>
      </div>
    </AdminPanel>
  );
}

interface NotificationRow {
  id: string; user_id: string; type: string; title: string | null; body: string | null; message: string | null;
  read_at: string | null; created_at: string; person?: PersonRef;
}

const SIZE = 40;

export function AdminNotificationsPage() {
  const [filter, setFilter] = useState<'admin' | 'all'>('all');
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const term = searchTerm(search);
  const log = useQuery({
    queryKey: ['admin-notifications', filter, page, term],
    queryFn: async () => {
      let matchedIds: string[] | null = null;
      if (term.length >= 2) {
        const { data: profiles, error: profileError } = await supabase.from('profiles').select('id')
          .or(`full_name.ilike.%${term}%,email.ilike.%${term}%`).limit(40);
        if (profileError) throw profileError;
        matchedIds = (profiles || []).map((row) => row.id);
      }
      let q = supabase.from('notification_log').select('id, user_id, type, title, body, message, read_at, created_at')
        .order('created_at', { ascending: false }).range(page * SIZE, page * SIZE + SIZE - 1);
      if (filter === 'admin') q = q.in('type', ['ADMIN_NOTICE', 'ADMIN_BROADCAST', 'ADMIN_MESSAGE']);
      if (term) {
        const clauses = [`title.ilike.%${term}%`, `body.ilike.%${term}%`, `message.ilike.%${term}%`, `type.ilike.%${term}%`];
        if (matchedIds && matchedIds.length > 0) clauses.push(`user_id.in.(${matchedIds.join(',')})`);
        q = q.or(clauses.join(','));
      }
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data || []) as NotificationRow[];
      const people = await lookupPeople(rows.map((r) => r.user_id));
      return rows.map((r) => ({ ...r, person: people.get(r.user_id) }));
    },
  });

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader title="Notifications" description="Message students directly and see every notification the platform has sent." />
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <NotificationComposer />
          <AdminPanel title="Sent notifications" flush action={(
            <select aria-label="Filter notifications" className="rounded-md border px-2 py-1 text-xs" value={filter} onChange={(e) => { setFilter(e.target.value as 'admin' | 'all'); setPage(0); }}>
              <option value="admin">Sent by admins</option>
              <option value="all">All notifications</option>
            </select>
          )}>
            <div className="border-b border-white/[0.06] p-3">
              <AdminSearch value={search} onChange={(value) => { setSearch(value); setPage(0); }} placeholder="Search title, type, or student" />
            </div>
            <AdminLoad query={log}>
              {(rows) => {
                return (
                <>
                  <AdminTable rows={rows} rowKey={(r) => r.id} empty={term ? 'No notifications match this search.' : 'No notifications match this view.'} columns={[
                    { label: 'Notification', render: (r) => (
                      <div className="max-w-xs">
                        <p className="font-medium text-white">{r.title || humanizeStatus(r.type)}</p>
                        <p className="line-clamp-2 text-xs text-zinc-400">{r.body || r.message}</p>
                      </div>
                    ) },
                    { label: 'Student', render: (r) => <StudentLink id={r.user_id} label={personLabel(r.person)} /> },
                    { label: 'Status', render: (r) => <AdminTag tone={r.read_at ? 'good' : 'neutral'}>{r.read_at ? 'Read' : 'Unread'}</AdminTag> },
                    { label: 'Sent', render: (r) => <span className="whitespace-nowrap text-xs text-zinc-400">{fmtDateTime(r.created_at)}</span> },
                  ]} />
                  <AdminPager page={page} setPage={setPage} count={rows.length} size={SIZE} />
                </>
                );
              }}
            </AdminLoad>
          </AdminPanel>
        </div>
      </div>
    </AdminLayout>
  );
}
