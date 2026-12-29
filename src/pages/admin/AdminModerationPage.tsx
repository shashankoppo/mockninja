import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { AdminPageHeader, AdminPanel, AdminTag, errorMessage } from '@/components/admin/AdminUi';
import { AdminLoad, AdminPager, AdminSearch, AdminTable, StudentLink } from '@/components/admin/AdminData';
import { fmtDate, lookupPeople, personLabel, searchTerm } from '@/lib/admin-data';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

const SIZE = 40;

export function AdminModerationPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'visible' | 'hidden'>('all');
  const [page, setPage] = useState(0);
  const [word, setWord] = useState('');
  const term = searchTerm(search);

  const handles = useQuery({
    queryKey: ['admin-handles', term, filter, page],
    queryFn: async () => {
      let q = supabase.from('public_profiles').select('user_id, handle, opt_in_leaderboard, hidden_by_admin, created_at')
        .order('created_at', { ascending: false }).range(page * SIZE, page * SIZE + SIZE - 1);
      if (term) q = q.ilike('handle', `%${term}%`);
      if (filter === 'hidden') q = q.eq('hidden_by_admin', true);
      if (filter === 'visible') q = q.eq('opt_in_leaderboard', true).or('hidden_by_admin.is.null,hidden_by_admin.eq.false');
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data || []) as { user_id: string; handle: string; opt_in_leaderboard: boolean; hidden_by_admin: boolean | null; created_at: string }[];
      const people = await lookupPeople(rows.map((r) => r.user_id));
      return rows.map((r) => ({ ...r, who: personLabel(people.get(r.user_id)) }));
    },
  });

  const blocked = useQuery({
    queryKey: ['admin-handle-blocklist'],
    queryFn: async () => {
      const { data, error } = await supabase.from('leaderboard_handle_blocklist').select('handle, created_at').order('handle');
      if (error) throw error;
      return (data || []) as { handle: string; created_at: string }[];
    },
  });

  const snapshots = useQuery({
    queryKey: ['admin-rank-snapshots'],
    queryFn: async () => {
      const { data: latest, error: e1 } = await supabase.from('leaderboard_rank_snapshots').select('week_start').order('week_start', { ascending: false }).limit(1);
      if (e1) throw e1;
      const week = latest?.[0]?.week_start as string | undefined;
      if (!week) return { week: null, rows: [] };
      const { data, error } = await supabase.from('leaderboard_rank_snapshots').select('user_id, rank, score').eq('week_start', week).order('rank').limit(20);
      if (error) throw error;
      const rows = (data || []) as { user_id: string; rank: number; score: number }[];
      const people = await lookupPeople(rows.map((r) => r.user_id));
      return { week, rows: rows.map((r) => ({ ...r, who: personLabel(people.get(r.user_id)) })) };
    },
  });

  const setHidden = async (userId: string, hidden: boolean) => {
    const { error } = await supabase.rpc('admin_set_profile_hidden', { p_user_id: userId, p_hidden: hidden });
    if (error) { toast.error(errorMessage(error)); return; }
    toast.success(hidden ? 'Handle hidden from the leaderboard' : 'Handle restored');
    void queryClient.invalidateQueries({ queryKey: ['admin-handles'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-top-attempts'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-leaderboard'] });
  };

  const setBlocked = async (handle: string, on: boolean) => {
    const { error } = await supabase.rpc('admin_set_handle_blocklist', { p_handle: handle, p_blocked: on });
    if (error) { toast.error(errorMessage(error)); return; }
    if (on) setWord('');
    void blocked.refetch();
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader title="Leaderboard moderation" description="Hide unsuitable handles and reserve names students cannot use." />
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <AdminPanel title="Public handles" flush>
            <div className="flex flex-wrap gap-2 border-b border-white/[0.06] p-3">
              <AdminSearch value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Find a handle" />
              <select aria-label="Filter handles" className="h-9 rounded-lg border px-2 text-sm" value={filter} onChange={(e) => { setFilter(e.target.value as typeof filter); setPage(0); }}>
                <option value="all">All</option><option value="visible">Visible</option><option value="hidden">Hidden by admin</option>
              </select>
            </div>
            <AdminLoad query={handles}>
              {(rows) => (
                <>
                  <AdminTable rows={rows} rowKey={(r) => r.user_id} empty="No handles found." columns={[
                    { label: 'Handle', render: (r) => <div><span className="font-medium text-white">@{r.handle}</span><p className="text-xs"><StudentLink id={r.user_id} label={r.who} /></p></div> },
                    { label: 'Status', render: (r) => (r.hidden_by_admin ? <AdminTag tone="bad">Hidden</AdminTag> : <AdminTag tone={r.opt_in_leaderboard ? 'good' : 'neutral'}>{r.opt_in_leaderboard ? 'Visible' : 'Opted out'}</AdminTag>) },
                    { label: 'Action', align: 'right', render: (r) => <Button size="sm" variant="outline" onClick={() => void setHidden(r.user_id, !r.hidden_by_admin)}>{r.hidden_by_admin ? 'Restore' : 'Hide'}</Button> },
                  ]} />
                  <AdminPager page={page} setPage={setPage} count={rows.length} size={SIZE} />
                </>
              )}
            </AdminLoad>
          </AdminPanel>
          <div className="space-y-4">
            <AdminPanel title="Blocked handles" description="Students cannot choose these names.">
              <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (word.trim()) void setBlocked(word.trim(), true); }}>
                <input aria-label="Handle to block" className="h-9 min-w-0 flex-1 rounded-lg border px-3 text-sm" value={word} maxLength={40} onChange={(e) => setWord(e.target.value)} placeholder="Handle to block" />
                <Button size="sm" type="submit" disabled={!word.trim()}>Block</Button>
              </form>
              <AdminLoad query={blocked} height="h-16">
                {(rows) => rows.length === 0 ? <p className="text-sm text-zinc-500">No blocked handles.</p> : (
                  <div className="flex flex-wrap gap-1.5">
                    {rows.map((r) => (
                      <AdminTag key={r.handle}>{r.handle}
                        <button type="button" aria-label={`Unblock ${r.handle}`} className="text-zinc-400 hover:text-white" onClick={() => void setBlocked(r.handle, false)}><X className="h-3 w-3" /></button>
                      </AdminTag>
                    ))}
                  </div>
                )}
              </AdminLoad>
            </AdminPanel>
            <AdminPanel title="Latest weekly snapshot" description={snapshots.data?.week ? `Week of ${fmtDate(snapshots.data.week)}` : undefined} flush>
              <AdminLoad query={snapshots} height="h-24">
                {(s) => (
                  <AdminTable rows={s.rows} rowKey={(r) => r.user_id} empty="No weekly snapshot yet." columns={[
                    { label: '#', render: (r) => r.rank },
                    { label: 'Student', render: (r) => <StudentLink id={r.user_id} label={r.who} /> },
                    { label: 'Score', align: 'right', render: (r) => Math.round(Number(r.score)) },
                  ]} />
                )}
              </AdminLoad>
            </AdminPanel>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
