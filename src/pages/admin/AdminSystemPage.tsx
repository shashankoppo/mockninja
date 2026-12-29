import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Database, HardDrive, Layers, Play, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { AdminMetric, AdminPageHeader, AdminPanel, AdminTabs, AdminTag, errorMessage } from '@/components/admin/AdminUi';
import { AdminLoad, AdminSearch, AdminTable } from '@/components/admin/AdminData';
import { EXPECTED_MIGRATIONS, fmtBytes, fmtDateTime, pendingMigrations, useAdminRpc, useSchemaOverview, type SchemaOverview, type SchemaTable } from '@/lib/admin-data';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

type Tab = 'tables' | 'functions' | 'migrations' | 'jobs';
const TABS: Tab[] = ['tables', 'functions', 'migrations', 'jobs'];


const JOBS = [
  { id: 'daily-mock-generation', title: 'Create daily practice sets', detail: 'Builds today’s practice set for every student who does not have one.' },
  { id: 'mail-event-sweep', title: 'Run reminders and plan expiry', detail: 'Expires ended plans and queues reminders, weekly reports, and rank updates.' },
  { id: 'expire-checkouts', title: 'Close abandoned checkouts', detail: 'Marks checkouts left unpaid for over 45 minutes as failed.' },
  { id: 'refresh-mastery', title: 'Recalculate mastery', detail: 'Recomputes chapter mastery for every student with a submitted test.' },
  { id: 'integrity-event-purge', title: 'Purge old integrity events', detail: 'Deletes proctoring events older than the retention period.' },
];

function tableIssue(t: SchemaTable): string | null {
  if (t.kind === 'view') return t.invoker ? null : 'View bypasses row security';
  if (!t.rls) return 'Row security off';
  if (!t.has_pk) return 'No primary key';
  return null;
}

interface TableDetail {
  columns: { name: string; type: string; nullable: boolean; default: string | null }[];
  constraints: { name: string; type: string; definition: string; valid: boolean }[];
  indexes: { name: string; definition: string }[];
  policies: { name: string; command: string; roles: string[]; using: string | null; check: string | null }[];
  triggers: { name: string; definition: string; enabled: boolean }[];
}

function TableInspector({ name, onClose }: { name: string; onClose: () => void }) {
  const detail = useAdminRpc<TableDetail>('admin_schema_table', { p_table: name });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const section = (title: string, count: number, body: ReactNode) => (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{title} ({count})</h3>
      {count === 0 ? <p className="text-xs text-zinc-500">None</p> : body}
    </section>
  );
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <aside role="dialog" aria-label={`${name} schema`} className="h-full w-full max-w-2xl overflow-y-auto border-l border-white/10 bg-[#0c0c0e] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-mono text-base font-semibold text-white">{name}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-zinc-400 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        <AdminLoad query={detail}>
          {(d) => (
            <div className="space-y-5">
              {section('Columns', d.columns.length, (
                <AdminPanel flush>
                  <AdminTable rows={d.columns} rowKey={(c) => c.name} columns={[
                    { label: 'Column', render: (c) => <span className="font-mono text-xs">{c.name}</span> },
                    { label: 'Type', render: (c) => <span className="text-xs text-zinc-400">{c.type}</span> },
                    { label: 'Required', render: (c) => (c.nullable ? <span className="text-xs text-zinc-600">No</span> : <AdminTag>Yes</AdminTag>) },
                    { label: 'Default', render: (c) => <span className="break-all font-mono text-[11px] text-zinc-500">{c.default ?? ''}</span> },
                  ]} />
                </AdminPanel>
              ))}
              {section('Access policies', d.policies.length, d.policies.map((p) => (
                <div key={p.name} className="rounded-lg border border-white/10 p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-white">{p.name}</span><AdminTag tone="info">{p.command}</AdminTag><span className="text-zinc-500">{p.roles.join(', ')}</span></div>
                  {p.using && <code className="mt-2 block whitespace-pre-wrap break-all text-[11px] text-zinc-400">Using: {p.using}</code>}
                  {p.check && <code className="mt-1 block whitespace-pre-wrap break-all text-[11px] text-zinc-400">Check: {p.check}</code>}
                </div>
              )))}
              {section('Constraints', d.constraints.length, d.constraints.map((c) => (
                <div key={c.name} className="rounded-lg border border-white/10 p-2.5 text-xs">
                  <span className="font-medium text-white">{c.name}</span>{!c.valid && <AdminTag className="ml-2">New rows only</AdminTag>}
                  <code className="mt-1 block break-all text-[11px] text-zinc-400">{c.definition}</code>
                </div>
              )))}
              {section('Indexes', d.indexes.length, d.indexes.map((i) => <code key={i.name} className="block break-all rounded bg-white/[0.03] p-2 text-[11px] text-zinc-400">{i.definition}</code>))}
              {section('Triggers', d.triggers.length, d.triggers.map((t) => (
                <div key={t.name} className="rounded-lg border border-white/10 p-2.5 text-xs">
                  <span className="font-medium text-white">{t.name}</span> {!t.enabled && <AdminTag tone="bad">Disabled</AdminTag>}
                  <code className="mt-1 block break-all text-[11px] text-zinc-400">{t.definition}</code>
                </div>
              )))}
            </div>
          )}
        </AdminLoad>
      </aside>
    </div>
  );
}

function JobsPanel({ data }: { data: SchemaOverview }) {
  const queryClient = useQueryClient();
  const [running, setRunning] = useState<string | null>(null);
  const run = async (id: string, title: string) => {
    if (!window.confirm(`Run “${title}” now?`)) return;
    setRunning(id);
    const { data: result, error } = await supabase.rpc('admin_run_job', { p_job: id });
    setRunning(null);
    if (error) { toast.error(errorMessage(error)); return; }
    const summary = Object.entries((result ?? {}) as Record<string, unknown>).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v)}`).join(', ');
    toast.success(`${title} finished. ${summary}`);
    void queryClient.invalidateQueries({ queryKey: ['admin-schema-overview'] });
  };
  return (
    <div className="space-y-4">
      <AdminPanel title="Scheduled jobs" description="These run automatically inside the database." flush>
        {!data.extensions.includes('pg_cron') ? (
          <p className="p-4 text-sm text-amber-200">Scheduling is unavailable on this database. Use the manual jobs below.</p>
        ) : (
          <AdminTable rows={data.jobs} rowKey={(j) => j.name} empty="No scheduled jobs." columns={[
            { label: 'Job', render: (j) => <span className="font-mono text-xs">{j.name}</span> },
            { label: 'Schedule (UTC)', render: (j) => <span className="font-mono text-xs text-zinc-400">{j.schedule}</span> },
            { label: 'Last run', render: (j) => fmtDateTime(j.last_run) },
            { label: 'Result', render: (j) => (
              <div>
                <AdminTag tone={!j.active ? 'neutral' : j.last_status === 'failed' ? 'bad' : j.last_status ? 'good' : 'neutral'} dot>{!j.active ? 'Paused' : j.last_status ?? 'Not run yet'}</AdminTag>
                {j.last_status === 'failed' && <p className="mt-1 max-w-xs text-xs text-red-300">{j.last_message}</p>}
              </div>
            ) },
          ]} />
        )}
      </AdminPanel>
      <AdminPanel title="Run a job now" flush>
        <ul className="divide-y divide-white/[0.06]">
          {JOBS.map((job) => (
            <li key={job.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div><p className="text-sm font-medium text-white">{job.title}</p><p className="text-xs text-zinc-400">{job.detail}</p></div>
              <Button size="sm" variant="outline" disabled={running !== null} onClick={() => void run(job.id, job.title)}>
                <Play className="h-3.5 w-3.5" /> {running === job.id ? 'Running…' : 'Run'}
              </Button>
            </li>
          ))}
        </ul>
      </AdminPanel>
      <AdminPanel title="File storage" flush>
        <AdminTable rows={data.buckets} rowKey={(b) => b.id} empty="No storage buckets." columns={[
          { label: 'Bucket', render: (b) => <span className="font-mono text-xs">{b.id}</span> },
          { label: 'Access', render: (b) => <AdminTag tone={b.public ? 'warn' : 'good'}>{b.public ? 'Public' : 'Private'}</AdminTag> },
          { label: 'Files', align: 'right', render: (b) => b.files },
        ]} />
      </AdminPanel>
    </div>
  );
}

export function AdminSystemPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') as Tab;
  const tab: Tab = TABS.includes(requested) ? requested : 'tables';
  const overview = useSchemaOverview();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const needle = search.trim().toLowerCase();

  const pending = useMemo(() => {
    return overview.data ? pendingMigrations(overview.data) : [];
  }, [overview.data]);

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader
          title="Database and system"
          description="Inspect every table, function, migration, and background job."
          actions={<Button size="sm" variant="outline" onClick={() => void overview.refetch()}><RefreshCw className={overview.isFetching ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> Refresh</Button>}
        />
        <AdminLoad query={overview} height="h-64">
          {(data) => {
            const issues = data.tables.filter(tableIssue);
            const unpinned = data.functions.filter((f) => f.definer && !f.pinned);
            return (
              <>
                {data.failures.map((f) => (
                  <div key={f.filename} role="alert" className="rounded-lg border border-red-400/30 bg-red-500/10 p-4 text-sm text-red-100">
                    <p className="font-semibold">Database update failed: {f.filename}</p>
                    <pre className="mt-2 whitespace-pre-wrap break-all text-xs text-red-200">{f.error}</pre>
                    <p className="mt-2 text-xs">Later updates were held back. Fix this migration and redeploy.</p>
                  </div>
                ))}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <AdminMetric icon={Database} label="Tables" value={data.tables.length} hint={`Postgres ${data.version}`} />
                  <AdminMetric icon={HardDrive} label="Database size" value={fmtBytes(data.size_bytes)} hint={`${data.functions.length} functions`} />
                  <AdminMetric icon={Layers} label="Migrations" value={`${EXPECTED_MIGRATIONS.length - pending.length}/${EXPECTED_MIGRATIONS.length}`} hint={pending.length ? `${pending.length} pending` : 'Up to date'} to="/admin/system?tab=migrations" />
                  <AdminMetric icon={ShieldAlert} label="Schema warnings" value={issues.length + unpinned.length} hint={issues.length + unpinned.length ? 'Review marked rows' : 'All tables protected'} />
                </div>
                <AdminTabs label="System sections" value={tab} onChange={(next) => { setSearch(''); setParams(next === 'tables' ? {} : { tab: next }, { replace: true }); }} tabs={[
                  { id: 'tables', label: 'Tables' },
                  { id: 'functions', label: 'Functions' },
                  { id: 'migrations', label: 'Migrations', mark: pending.length ? <AdminTag tone="warn">{pending.length}</AdminTag> : undefined },
                  { id: 'jobs', label: 'Jobs and storage' },
                ]} />

                {tab === 'tables' && (
                  <AdminPanel flush>
                    <div className="border-b border-white/[0.06] p-3"><AdminSearch value={search} onChange={setSearch} placeholder="Find a table" /></div>
                    <AdminTable rows={data.tables.filter((t) => t.name.includes(needle))} rowKey={(t) => t.name} onRow={(t) => setOpen(t.name)} empty="No table matches." columns={[
                      { label: 'Table', render: (t) => <span className="font-mono text-xs text-white">{t.name}{t.kind === 'view' && <AdminTag className="ml-2">View</AdminTag>}</span> },
                      { label: 'Rows', align: 'right', render: (t) => (t.kind === 'view' ? '—' : t.rows.toLocaleString('en-IN')) },
                      { label: 'Size', align: 'right', render: (t) => (t.kind === 'view' ? '—' : fmtBytes(t.bytes)) },
                      { label: 'Columns', align: 'right', render: (t) => t.columns },
                      { label: 'Policies', align: 'right', render: (t) => t.policies },
                      { label: 'Security', render: (t) => {
                        const issue = tableIssue(t);
                        if (issue) return <AdminTag tone="bad" dot>{issue}</AdminTag>;
                        if (!t.user_read || (t.kind === 'table' && t.policies === 0)) return <AdminTag tone="info" dot>Server only</AdminTag>;
                        return <AdminTag tone="good" dot>Protected</AdminTag>;
                      } },
                    ]} />
                  </AdminPanel>
                )}

                {tab === 'functions' && (
                  <AdminPanel flush>
                    <div className="border-b border-white/[0.06] p-3"><AdminSearch value={search} onChange={setSearch} placeholder="Find a function" /></div>
                    <AdminTable rows={data.functions.filter((f) => f.name.includes(needle))} rowKey={(f) => `${f.name}(${f.args})`} empty="No function matches." columns={[
                      { label: 'Function', render: (f) => <span className="font-mono text-xs"><span className="text-white">{f.name}</span><span className="text-zinc-500">({f.args})</span></span> },
                      { label: 'Callable by', render: (f) => (
                        f.returns === 'trigger' ? <AdminTag>Trigger</AdminTag>
                          : f.anon ? <AdminTag tone="warn">Everyone</AdminTag>
                            : f.user ? <AdminTag tone="info">Signed-in users</AdminTag>
                              : <AdminTag tone="good">Server only</AdminTag>
                      ) },
                      { label: 'Mode', render: (f) => (f.definer ? <AdminTag tone={f.pinned ? 'neutral' : 'bad'}>{f.pinned ? 'Elevated' : 'Unpinned path'}</AdminTag> : <span className="text-xs text-zinc-500">Caller</span>) },
                    ]} />
                  </AdminPanel>
                )}

                {tab === 'migrations' && (
                  <div className="space-y-4">
                    {pending.length > 0 && (
                      <AdminPanel title="Waiting to be applied" description="Redeploy the full stack, including the database, to apply these." flush>
                        <ul className="divide-y divide-white/[0.06]">{pending.map((m) => <li key={m} className="flex items-center justify-between px-4 py-2 font-mono text-xs text-zinc-200">{m}<AdminTag tone="warn">Pending</AdminTag></li>)}</ul>
                      </AdminPanel>
                    )}
                    <AdminPanel title="Applied" flush>
                      <AdminTable rows={data.migrations} rowKey={(m) => m.filename} columns={[
                        { label: 'Migration', render: (m) => <span className="font-mono text-xs">{m.filename}</span> },
                        { label: 'Applied', render: (m) => fmtDateTime(m.applied_at) },
                        { label: 'Status', render: (m) => <AdminTag tone={m.note ? 'neutral' : 'good'}>{m.note ? 'Superseded' : 'Applied'}</AdminTag> },
                      ]} />
                    </AdminPanel>
                  </div>
                )}

                {tab === 'jobs' && <JobsPanel data={data} />}
              </>
            );
          }}
        </AdminLoad>
      </div>
      {open && <TableInspector name={open} onClose={() => setOpen(null)} />}
    </AdminLayout>
  );
}
