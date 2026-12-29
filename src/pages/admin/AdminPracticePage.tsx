import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, CalendarDays, ListPlus, Play, Sparkles } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { AdminLink, AdminMetric, AdminPageHeader, AdminPanel, AdminTag, errorMessage, humanizeStatus } from '@/components/admin/AdminUi';
import { AdminLoad, AdminTable, StudentLink } from '@/components/admin/AdminData';
import { fmtDateTime, lookupPeople, personLabel, useAdminRpc } from '@/lib/admin-data';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

interface Practice {
  daily_created: number; daily_today: number; custom_created: number; study_plan_done: number;
  by_kind: { kind: string | null; started: number; submitted: number; students: number }[];
  belts: { belt: string; count: number }[];
  weak_chapters: { chapter: string; subject: string; avg_score: number; students: number }[];
  focus_topics: { chapter: string; subject: string; students: number }[];
  recent_sets: { id: string; user_id: string; email: string | null; title: string; difficulty: string | null; question_count: number; created_at: string }[];
}

const BELTS = ['UNRATED', 'WHITE', 'YELLOW', 'GREEN', 'BLUE', 'BROWN', 'BLACK'];

function PyqDownloads() {
  const downloads = useQuery({
    queryKey: ['admin-pyq-downloads'],
    queryFn: async () => {
      const { data, error } = await supabase.from('pyq_download_log').select('id, user_id, asset, created_at, paper:paper_id(title)')
        .order('created_at', { ascending: false }).limit(20);
      if (error) throw error;
      const rows = (data || []) as unknown as { id: string; user_id: string | null; asset: string; created_at: string; paper: { title: string } | null }[];
      const people = await lookupPeople(rows.map((r) => r.user_id));
      return rows.map((r) => ({ ...r, who: r.user_id ? personLabel(people.get(r.user_id)) : null }));
    },
  });
  return (
    <AdminPanel title="Recent PYQ downloads" flush action={<AdminLink to="/admin/pyq">PYQ library</AdminLink>}>
      <AdminLoad query={downloads} height="h-24">
        {(rows) => (
          <AdminTable rows={rows} rowKey={(r) => r.id} empty="No downloads yet." columns={[
            { label: 'Paper', render: (r) => r.paper?.title || '—' },
            { label: 'File', render: (r) => <AdminTag>{humanizeStatus(r.asset)}</AdminTag> },
            { label: 'Student', render: (r) => <StudentLink id={r.user_id} label={r.who} /> },
            { label: 'When', render: (r) => fmtDateTime(r.created_at) },
          ]} />
        )}
      </AdminLoad>
    </AdminPanel>
  );
}

export function AdminPracticePage() {
  const [days, setDays] = useState(30);
  const [running, setRunning] = useState(false);
  const practice = useAdminRpc<Practice>('admin_practice_overview', { p_days: days });

  const generate = async () => {
    setRunning(true);
    const { error } = await supabase.rpc('admin_run_job', { p_job: 'daily-mock-generation' });
    setRunning(false);
    if (error) { toast.error(errorMessage(error)); return; }
    toast.success('Today’s daily practice sets are ready.');
    void practice.refetch();
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader title="Practice and mastery" description="See how students use daily practice and custom sets, and where they struggle."
          actions={(
            <>
              <select aria-label="Period" className="h-9 rounded-lg border px-2 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
              </select>
              <Button size="sm" variant="outline" disabled={running} onClick={() => void generate()}><Play className="h-4 w-4" /> {running ? 'Creating…' : 'Create today’s sets'}</Button>
            </>
          )} />
        <AdminLoad query={practice} height="h-64">
          {(d) => {
            const belts = [...d.belts].sort((a, b) => BELTS.indexOf(a.belt) - BELTS.indexOf(b.belt));
            const peak = Math.max(1, ...belts.map((b) => b.count));
            return (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <AdminMetric icon={Sparkles} label="Daily sets today" value={d.daily_today} />
                  <AdminMetric icon={CalendarDays} label="Daily sets" value={d.daily_created} hint={`Last ${days} days`} />
                  <AdminMetric icon={ListPlus} label="Custom sets" value={d.custom_created} hint={`Last ${days} days`} />
                  <AdminMetric icon={CalendarCheck} label="Study plan tasks done" value={d.study_plan_done} hint={`Last ${days} days`} />
                </div>
                <div className="grid items-start gap-4 lg:grid-cols-2">
                  <AdminPanel title="Attempts by test type" flush>
                    <AdminTable rows={d.by_kind} rowKey={(k, i) => k.kind ?? String(i)} empty="No attempts in this period." columns={[
                      { label: 'Type', render: (k) => humanizeStatus(k.kind) },
                      { label: 'Students', align: 'right', render: (k) => k.students },
                      { label: 'Started', align: 'right', render: (k) => k.started },
                      { label: 'Finished', align: 'right', render: (k) => `${Math.round((k.submitted / Math.max(1, k.started)) * 100)}%` },
                    ]} />
                  </AdminPanel>
                  <AdminPanel title="Mastery belts" description="Chapter mastery across all students.">
                    {belts.length === 0 ? <p className="text-sm text-zinc-500">No mastery recorded yet.</p> : (
                      <div className="space-y-2">
                        {belts.map((b) => (
                          <div key={b.belt} className="flex items-center gap-3 text-xs">
                            <span className="w-16 text-zinc-300">{humanizeStatus(b.belt)}</span>
                            <div className="h-2 flex-1 rounded bg-white/5"><div className="h-2 rounded bg-sky-400" style={{ width: `${(b.count / peak) * 100}%` }} /></div>
                            <span className="w-12 text-right tabular-nums text-zinc-400">{b.count}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </AdminPanel>
                  <AdminPanel title="Weakest chapters" flush action={<AdminLink to="/admin/content">Add notes</AdminLink>}>
                    <AdminTable rows={d.weak_chapters} rowKey={(c) => `${c.subject}-${c.chapter}`} empty="No data yet." columns={[
                      { label: 'Chapter', render: (c) => <div>{c.chapter}<p className="text-xs text-zinc-500">{c.subject}</p></div> },
                      { label: 'Mastery', align: 'right', render: (c) => <AdminTag tone={c.avg_score < 45 ? 'bad' : c.avg_score < 60 ? 'warn' : 'good'}>{c.avg_score}</AdminTag> },
                      { label: 'Students', align: 'right', render: (c) => c.students },
                    ]} />
                  </AdminPanel>
                  <AdminPanel title="Most chosen focus topics" flush action={<AdminLink to="/admin/ai">Generate questions</AdminLink>}>
                    <AdminTable rows={d.focus_topics} rowKey={(c) => `${c.subject}-${c.chapter}`} empty="No focus topics chosen yet." columns={[
                      { label: 'Chapter', render: (c) => <div>{c.chapter}<p className="text-xs text-zinc-500">{c.subject}</p></div> },
                      { label: 'Students', align: 'right', render: (c) => c.students },
                    ]} />
                  </AdminPanel>
                </div>
                <AdminPanel title="Recent custom practice sets" flush>
                  <AdminTable rows={d.recent_sets} rowKey={(s) => s.id} empty="No custom sets yet." columns={[
                    { label: 'Set', render: (s) => s.title },
                    { label: 'Student', render: (s) => <StudentLink id={s.user_id} label={s.email} /> },
                    { label: 'Difficulty', render: (s) => <AdminTag>{s.difficulty ? humanizeStatus(s.difficulty) : 'Mixed'}</AdminTag> },
                    { label: 'Questions', align: 'right', render: (s) => s.question_count },
                    { label: 'Created', render: (s) => fmtDateTime(s.created_at) },
                  ]} />
                </AdminPanel>
              </>
            );
          }}
        </AdminLoad>
        <PyqDownloads />
      </div>
    </AdminLayout>
  );
}
