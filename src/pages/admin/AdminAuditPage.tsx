import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Button } from '@/components/ui/button';
import { AdminPageHeader, AdminPanel, AdminTag, humanizeStatus } from '@/components/admin/AdminUi';
import { AdminLoad, AdminPager, AdminSearch, AdminTable, StudentLink } from '@/components/admin/AdminData';
import { fmtDateTime, lookupPeople, personLabel, searchTerm, type PersonRef } from '@/lib/admin-data';
import { supabase } from '@/lib/supabase';

interface AuditRow {
  id: string; actor_id: string | null; action: string; target: string | null;
  before_value: unknown; after_value: unknown; created_at: string; actor?: PersonRef;
}

const SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const show = (v: unknown) => (v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v));

function Changes({ row }: { row: AuditRow }) {
  const asObj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : v == null ? {} : { value: v });
  const before = asObj(row.before_value);
  const after = asObj(row.after_value);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  if (!keys.length) return <p className="text-sm text-zinc-500">No details recorded.</p>;
  return (
    <AdminTable rows={keys} rowKey={(k) => k} columns={[
      { label: 'Field', render: (k) => <span className="font-mono text-xs">{k}</span> },
      { label: 'Before', render: (k) => <span className="break-all text-xs text-zinc-400">{show(before[k])}</span> },
      { label: 'After', render: (k) => <span className="break-all text-xs text-white">{show(after[k])}</span> },
    ]} />
  );
}

export function AdminAuditPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const term = searchTerm(search);

  const log = useQuery({
    queryKey: ['admin-audit', term, page],
    queryFn: async () => {
      let q = supabase.from('audit_log').select('id, actor_id, action, target, before_value, after_value, created_at')
        .order('created_at', { ascending: false }).range(page * SIZE, page * SIZE + SIZE - 1);
      if (term) q = q.or(`action.ilike.%${term.replace(/ /g, '_')}%,target.ilike.%${term}%`);
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data || []) as AuditRow[];
      const people = await lookupPeople(rows.map((r) => r.actor_id));
      return rows.map((r) => ({ ...r, actor: r.actor_id ? people.get(r.actor_id) : undefined }));
    },
  });

  const exportCsv = () => {
    const cell = (v: unknown) => {
      const s = v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
      return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const lines = [['time', 'actor', 'action', 'target', 'before', 'after'].join(','),
      ...(log.data || []).map((r) => [r.created_at, r.actor?.email ?? r.actor_id, r.action, r.target, r.before_value, r.after_value].map(cell).join(','))];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader title="Audit log" description="A record of changes made by admins and the system."
          actions={<Button size="sm" variant="outline" disabled={!log.data?.length} onClick={exportCsv}><Download className="h-4 w-4" /> Export page</Button>} />
        <AdminSearch value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Search action or target" />
        {selected && (
          <AdminPanel title={humanizeStatus(selected.action)} description={`${selected.target ?? ''} · ${fmtDateTime(selected.created_at)}`} flush
            action={<button type="button" className="text-xs text-zinc-400 hover:text-white" onClick={() => setSelected(null)}>Close</button>}>
            <Changes row={selected} />
          </AdminPanel>
        )}
        <AdminPanel flush>
          <AdminLoad query={log}>
            {(rows) => (
              <>
                <AdminTable rows={rows} rowKey={(r) => r.id} onRow={setSelected} empty="No audit entries found." columns={[
                  { label: 'When', render: (r) => <span className="whitespace-nowrap text-xs text-zinc-400">{fmtDateTime(r.created_at)}</span> },
                  { label: 'Action', render: (r) => <AdminTag tone={/DELETE|REMOVE|SUSPEND/.test(r.action) ? 'bad' : /CREATE/.test(r.action) ? 'good' : 'info'}>{humanizeStatus(r.action)}</AdminTag> },
                  { label: 'By', render: (r) => (r.actor ? <StudentLink id={r.actor.id} label={personLabel(r.actor)} /> : <span className="text-zinc-500">{r.actor_id ? 'Removed account' : 'System'}</span>) },
                  { label: 'Target', render: (r) => <span className="font-mono text-xs text-zinc-400">{r.target && UUID.test(r.target) ? r.target.slice(0, 8) : r.target || '—'}</span> },
                ]} />
                <AdminPager page={page} setPage={setPage} count={rows.length} size={SIZE} />
              </>
            )}
          </AdminLoad>
        </AdminPanel>
      </div>
    </AdminLayout>
  );
}
