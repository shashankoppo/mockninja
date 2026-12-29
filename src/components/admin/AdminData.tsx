import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { AdminInlineError, errorMessage } from '@/components/admin/AdminUi';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { cn } from '@/lib/utils';

export function AdminLoad<T>({ query, children, height = 'h-40' }: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
  height?: string;
}) {
  if (query.isLoading) return <Skeleton className={cn('w-full', height)} />;
  if (query.isError) {
    if (isMissingSchemaError(query.error as { code?: string; message?: string })) {
      return (
        <div role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-100">
          This feature needs a database update that has not been applied yet.{' '}
          <Link to="/admin/system?tab=migrations" className="font-semibold underline">Check database migrations</Link>
        </div>
      );
    }
    return <AdminInlineError message={errorMessage(query.error)} onRetry={() => { void query.refetch(); }} />;
  }
  if (query.data === undefined) return null;
  return <>{children(query.data)}</>;
}

export interface AdminColumn<T> {
  label: string;
  render: (row: T) => ReactNode;
  align?: 'right';
}

export function AdminTable<T>({ rows, columns, rowKey, empty = 'Nothing here yet.', onRow }: {
  rows: T[];
  columns: AdminColumn<T>[];
  rowKey: (row: T, index: number) => string;
  empty?: string;
  onRow?: (row: T) => void;
}) {
  if (rows.length === 0) return <p className="px-4 py-8 text-center text-sm text-zinc-500">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-zinc-500">
          <tr>{columns.map((c) => <th key={c.label} className={cn('whitespace-nowrap px-4 py-2 font-medium', c.align === 'right' && 'text-right')}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {rows.map((row, i) => (
            <tr
              key={rowKey(row, i)}
              onClick={onRow ? () => onRow(row) : undefined}
              onKeyDown={onRow ? (e) => { if (e.key === 'Enter') onRow(row); } : undefined}
              tabIndex={onRow ? 0 : undefined}
              className={cn(onRow && 'cursor-pointer hover:bg-white/[0.04] focus:bg-white/[0.04] focus:outline-none')}
            >
              {columns.map((c) => <td key={c.label} className={cn('px-4 py-2.5 align-top text-zinc-200', c.align === 'right' && 'text-right tabular-nums')}>{c.render(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative block w-full max-w-sm">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="h-9 w-full rounded-lg border pl-9 pr-3 text-sm" />
    </label>
  );
}

export function AdminPager({ page, setPage, count, size }: { page: number; setPage: (p: number) => void; count: number; size: number }) {
  if (page === 0 && count < size) return null;
  const cls = 'rounded-md border border-white/10 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40';
  return (
    <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] px-4 py-2">
      <button type="button" className={cls} disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
      <span className="text-xs text-zinc-500">Page {page + 1}</span>
      <button type="button" className={cls} disabled={count < size} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  );
}

export function StudentLink({ id, label }: { id: string | null | undefined; label: string | null | undefined }) {
  if (!id) return <span className="text-zinc-500">{label || 'Removed account'}</span>;
  return <Link to={`/admin/users/${id}`} onClick={(e) => e.stopPropagation()} className="text-sky-300 hover:underline">{label || 'Student'}</Link>;
}
