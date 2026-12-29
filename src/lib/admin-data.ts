import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

export function useAdminRpc<T>(fn: string, args?: Record<string, unknown>, enabled = true) {
  return useQuery<T>({
    queryKey: ['admin-rpc', fn, args ?? null],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw error;
      return data as T;
    },
  });
}

export const fmtDate = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const fmtDateTime = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export const fmtInr = (value: number | null | undefined) => `₹${Number(value ?? 0).toLocaleString('en-IN')}`;

export const fmtBytes = (value: number) => {
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
};

export const searchTerm = (value: string) => value.trim().replace(/[%_,()*]/g, ' ').replace(/\s+/g, ' ').trim();

export interface PersonRef { id: string; email: string | null; full_name: string | null }

export async function lookupPeople(ids: (string | null | undefined)[]): Promise<Map<string, PersonRef>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const { data, error } = await supabase.from('profiles').select('id, email, full_name').in('id', unique);
  if (error) throw error;
  return new Map(((data || []) as PersonRef[]).map((p) => [p.id, p]));
}

export const personLabel = (p: PersonRef | undefined) => p?.full_name || p?.email || null;

export interface SchemaTable {
  name: string;
  kind: 'table' | 'view';
  rls: boolean;
  rows: number;
  bytes: number;
  columns: number;
  policies: number;
  indexes: number;
  triggers: number;
  has_pk: boolean;
  invoker: boolean;
  anon_read: boolean;
  user_read: boolean;
  user_write: boolean;
}

export interface SchemaFunction {
  name: string;
  args: string;
  returns: string;
  definer: boolean;
  pinned: boolean;
  anon: boolean;
  user: boolean;
}

export interface SchemaOverview {
  version: string;
  size_bytes: number;
  extensions: string[];
  jobs: { name: string; schedule: string; active: boolean; last_status: string | null; last_run: string | null; last_message: string | null }[];
  buckets: { id: string; public: boolean; files: number }[];
  migrations: { filename: string; applied_at: string; note: string | null }[];
  failures: { filename: string; error: string; failed_at: string }[];
  tables: SchemaTable[];
  functions: SchemaFunction[];
}

declare const __MIGRATIONS__: string[];
export const EXPECTED_MIGRATIONS: string[] = __MIGRATIONS__;

export function pendingMigrations(data: SchemaOverview): string[] {
  const applied = new Set(data.migrations.map((m) => m.filename));
  return EXPECTED_MIGRATIONS.filter((m) => !applied.has(m));
}

export function useSchemaOverview() {
  return useQuery<SchemaOverview>({
    queryKey: ['admin-schema-overview'],
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_schema_overview');
      if (error) throw error;
      return data as SchemaOverview;
    },
  });
}
