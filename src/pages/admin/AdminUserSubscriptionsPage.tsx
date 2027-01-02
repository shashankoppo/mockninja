import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { countExpiringPaidSubscriptions, EXPIRY_ALERT_DAYS } from '@/lib/subscription-expiry';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { RefreshCw, Search, XCircle } from 'lucide-react';
import { searchTerm, type PersonRef } from '@/lib/admin-data';

type StatusFilter = 'ALL' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED' | 'EXPIRING';

interface SubscriptionRow {
  id: string;
  user_id: string;
  status: string;
  started_at: string;
  expires_at: string | null;
  plan: { name: string; price_inr: number; billing_period?: string | null } | null;
  profile: { email: string; full_name: string | null } | null;
}

interface RawSubscriptionRow extends Omit<SubscriptionRow, 'plan' | 'profile'> {
  plan: { name: string; price_inr: number; billing_period?: string | null } | { name: string; price_inr: number; billing_period?: string | null }[] | null;
}

interface ProfileRow {
  id: string;
  email: string;
  full_name: string | null;
}

const statusVariant: Record<string, 'success' | 'error' | 'warning' | 'neutral'> = {
  ACTIVE: 'success',
  CANCELLED: 'error',
  EXPIRED: 'neutral',
};

const dateFormatter = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

function formatDate(value: string | null) {
  return value ? dateFormatter.format(new Date(value)) : '—';
}

const DAY_MS = 24 * 60 * 60 * 1000;

function daysUntil(value: string | null, now: number): number | null {
  if (!value) return null;
  return Math.ceil((new Date(value).getTime() - now) / DAY_MS);
}

function ExpiryBadge({ days }: { days: number | null }) {
  if (days === null) return null;
  if (days < 0) return <Badge variant="error">Expired</Badge>;
  if (days === 0) return <Badge variant="error">Expires today</Badge>;
  const label = `${days} ${days === 1 ? 'day' : 'days'} left`;
  if (days <= EXPIRY_ALERT_DAYS) return <Badge variant="warning">{label}</Badge>;
  return <Badge variant="neutral">{label}</Badge>;
}

export function AdminUserSubscriptionsPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(searchParams.get('filter') === 'EXPIRING' ? 'EXPIRING' : 'ALL');
  const [search, setSearch] = useState(searchParams.get('email') || '');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [grantEmail, setGrantEmail] = useState(searchParams.get('email') || '');
  const [grantPlanId, setGrantPlanId] = useState('');
  const [grantLookup, setGrantLookup] = useState(searchParams.get('email') || '');
  const [grantPicked, setGrantPicked] = useState<PersonRef | null>(null);
  const [granting, setGranting] = useState(false);
  const grantTerm = searchTerm(grantLookup);
  useEffect(() => {
    const email = searchParams.get('email') || '';
    if (email) {
      setGrantEmail(email);
      setGrantLookup(email);
      setSearch(email);
    }
    const filter = searchParams.get('filter');
    if (filter === 'EXPIRING' || filter === 'ACTIVE' || filter === 'CANCELLED' || filter === 'EXPIRED') setStatusFilter(filter);
    else setStatusFilter('ALL');
  }, [searchParams]);
  const [extendingId, setExtendingId] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  const { data: rows, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin-user-subscriptions', statusFilter, page, search],
    queryFn: async (): Promise<SubscriptionRow[]> => {
      const term = search.trim().replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      let matchedIds: string[] | null = null;
      if (term) {
        const { data: profiles, error: profileSearchError } = await supabase
          .from('profiles')
          .select('id')
          .or(`full_name.ilike.%${term}%,email.ilike.%${term}%`)
          .limit(100);
        if (profileSearchError) throw profileSearchError;
        matchedIds = (profiles || []).map((row) => row.id);
        if (matchedIds.length === 0) return [];
      }
      let query = supabase
        .from('user_subscriptions')
        .select(statusFilter === 'EXPIRING'
          ? 'id, user_id, status, started_at, expires_at, plan:plan_id!inner(name, price_inr, billing_period)'
          : 'id, user_id, status, started_at, expires_at, plan:plan_id(name, price_inr, billing_period)')
        .order('started_at', { ascending: false })
        .range(page * 50, page * 50 + 49);
      if (statusFilter === 'EXPIRING') {
        const nowIso = new Date().toISOString();
        const soonIso = new Date(Date.now() + EXPIRY_ALERT_DAYS * DAY_MS).toISOString();
        query = query.eq('status', 'ACTIVE').gte('expires_at', nowIso).lte('expires_at', soonIso).gt('plan.price_inr', 0);
      } else if (statusFilter !== 'ALL') {
        query = query.eq('status', statusFilter);
      }
      if (matchedIds) query = query.in('user_id', matchedIds);
      const { data, error } = await query;
      if (error) throw error;

      const raw = (data ?? []) as unknown as RawSubscriptionRow[];
      const userIds = [...new Set(raw.map((row) => row.user_id))];
      const profilesById = new Map<string, ProfileRow>();
      if (userIds.length > 0) {
        const { data: profiles, error: profileError } = await supabase
          .from('profiles')
          .select('id, email, full_name')
          .in('id', userIds);
        if (profileError) throw profileError;
        for (const profile of (profiles ?? []) as ProfileRow[]) profilesById.set(profile.id, profile);
      }

      return raw.map((row) => {
        const plan = Array.isArray(row.plan) ? row.plan[0] ?? null : row.plan;
        const profile = profilesById.get(row.user_id);
        return {
          ...row,
          plan,
          profile: profile ? { email: profile.email, full_name: profile.full_name } : null,
        };
      });
    },
  });

  const filtered = rows ?? [];

  const now = Date.now();
  const { data: expiringCount = 0 } = useQuery({
    queryKey: ['admin-expiring-paid-subscriptions'],
    queryFn: countExpiringPaidSubscriptions,
  });

  const grantMatches = useQuery({
    queryKey: ['admin-grant-student-lookup', grantTerm],
    enabled: !grantPicked && grantTerm.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, email, full_name')
        .or(`full_name.ilike.%${grantTerm}%,email.ilike.%${grantTerm}%`)
        .limit(8);
      if (error) throw error;
      return (data || []) as PersonRef[];
    },
  });

  const { data: plans = [] } = useQuery({
    queryKey: ['admin-subscription-plans-grant'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('subscription_plans')
        .select('id, name, billing_period, price_inr')
        .eq('is_active', true)
        .order('sort_order');
      if (error) throw error;
      return data || [];
    },
  });

  const expiryForPeriod = (period: string | null | undefined) => {
    const now = Date.now();
    if (period === 'YEARLY') return new Date(now + 365 * DAY_MS).toISOString();
    if (period === 'QUARTERLY') return new Date(now + 90 * DAY_MS).toISOString();
    if (period === 'LIFETIME' || period === 'ONE_TIME') return null;
    return new Date(now + 30 * DAY_MS).toISOString();
  };

  const grantPlan = async () => {
    const email = (grantPicked?.email || grantEmail).trim().toLowerCase();
    if (!email || !grantPlanId) {
      toast.error('Pick a student and choose a plan.');
      return;
    }
    setGranting(true);
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, email')
      .ilike('email', email)
      .maybeSingle();
    if (profileError || !profile) {
      setGranting(false);
      toast.error(profileError?.message || 'No student matches that email.');
      return;
    }
    const granted = await supabase.rpc('admin_grant_plan', { p_email: email, p_plan_id: grantPlanId });
    if (granted.error && !isMissingSchemaError(granted.error)) {
      setGranting(false);
      toast.error(granted.error.message);
      return;
    }
    if (granted.error) {
      const plan = plans.find((item) => item.id === grantPlanId);
      const { error: expireError } = await supabase.from('user_subscriptions').update({ status: 'EXPIRED' }).eq('user_id', profile.id).eq('status', 'ACTIVE');
      if (expireError) {
        setGranting(false);
        toast.error(expireError.message);
        return;
      }
      const { error } = await supabase.from('user_subscriptions').insert({
        user_id: profile.id,
        plan_id: grantPlanId,
        status: 'ACTIVE',
        started_at: new Date().toISOString(),
        expires_at: expiryForPeriod(plan?.billing_period),
      });
      setGranting(false);
      if (error) {
        toast.error(error.message);
        return;
      }
    } else {
      setGranting(false);
    }
    toast.success('Plan granted.');
    setGrantEmail('');
    setGrantLookup('');
    setGrantPicked(null);
    await queryClient.invalidateQueries({ queryKey: ['admin-user-subscriptions'] });
  };

  const extendSubscription = async (row: SubscriptionRow) => {
    setExtendingId(row.id);
    const period = row.plan?.billing_period;
    if (period === 'LIFETIME' || period === 'ONE_TIME' || !row.expires_at) {
      setExtendingId(null);
      toast.error('Lifetime plans stay undated and cannot be extended.');
      return;
    }
    const base = row.expires_at && new Date(row.expires_at).getTime() > Date.now()
      ? new Date(row.expires_at).getTime()
      : Date.now();
    const extra = period === 'YEARLY' ? 365 : period === 'QUARTERLY' ? 90 : 30;
    const extended = await supabase.rpc('admin_extend_plan', { p_subscription_id: row.id });
    if (extended.error && !isMissingSchemaError(extended.error)) {
      setExtendingId(null);
      toast.error(extended.error.message);
      return;
    }
    if (extended.error) {
      const { error } = await supabase
        .from('user_subscriptions')
        .update({ status: 'ACTIVE', expires_at: new Date(base + extra * DAY_MS).toISOString() })
        .eq('id', row.id);
      setExtendingId(null);
      if (error) {
        toast.error(error.message);
        return;
      }
    } else {
      setExtendingId(null);
    }
    toast.success(`Subscription extended by ${extra} days.`);
    await queryClient.invalidateQueries({ queryKey: ['admin-user-subscriptions'] });
  };

  const cancelSubscription = async (row: SubscriptionRow) => {
    setCancellingId(row.id);
    const { data, error } = await supabase
      .from('user_subscriptions')
      .update({ status: 'CANCELLED', expires_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'ACTIVE')
      .select('id');
    setCancellingId(null);
    setConfirmingId(null);
    if (error) {
      toast.error('Could not cancel this subscription. Please try again.');
      return;
    }
    if (!data || data.length === 0) {
      toast.error('This subscription was already changed. Refresh the list and check again.');
      return;
    }
    toast.success('Subscription cancelled.');
    await queryClient.invalidateQueries({ queryKey: ['admin-user-subscriptions'] });
  };

  const filters: { value: StatusFilter; label: string }[] = [
    { value: 'ALL', label: 'All' },
    { value: 'ACTIVE', label: 'Active' },
    { value: 'CANCELLED', label: 'Cancelled' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'EXPIRING', label: 'Ending in 7 days' },
  ];

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-govt-300">Admin</p>
          <h1 className="mt-1 text-2xl font-bold govt-heading">Student plans</h1>
          <p className="mt-1 text-sm text-navy-300">Grant a plan, extend expiry, or cancel an active grant when needed.</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Grant a plan</CardTitle>
            <CardDescription>Search for a student, then grant a plan after payment is confirmed outside checkout.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {grantPicked ? (
              <div className="flex items-center justify-between rounded-lg border border-govt-200 bg-govt-50 px-3 py-2 text-sm text-navy-800">
                <span>
                  {grantPicked.full_name || grantPicked.email}
                  {grantPicked.full_name && grantPicked.email && (
                    <span className="ml-2 text-xs text-navy-500">{grantPicked.email}</span>
                  )}
                </span>
                <button
                  type="button"
                  className="text-xs font-semibold text-govt-700 underline"
                  onClick={() => { setGrantPicked(null); setGrantEmail(''); }}
                >
                  Change
                </button>
              </div>
            ) : (
              <div>
                <label className="relative block">
                  <span className="sr-only">Find a student by name or email</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
                  <input
                    type="search"
                    value={grantLookup}
                    onChange={(event) => {
                      setGrantLookup(event.target.value);
                      setGrantEmail(event.target.value);
                    }}
                    placeholder="Find a student by name or email"
                    className="input pl-9"
                  />
                </label>
                {grantTerm.length >= 2 && (
                  <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-navy-200">
                    {grantMatches.isLoading && <li className="px-3 py-2 text-xs text-navy-400">Searching students…</li>}
                    {grantMatches.isError && <li className="px-3 py-2 text-xs text-red-600">Could not search students. Try the email field below.</li>}
                    {grantMatches.data && grantMatches.data.length === 0 && (
                      <li className="px-3 py-2 text-xs text-navy-400">No student found. You can still grant by exact email.</li>
                    )}
                    {(grantMatches.data || []).map((person) => (
                      <li key={person.id}>
                        <button
                          type="button"
                          className="block w-full px-3 py-2 text-left text-sm text-navy-800 hover:bg-navy-50"
                          onClick={() => {
                            setGrantPicked(person);
                            setGrantEmail(person.email || '');
                            setGrantLookup('');
                          }}
                        >
                          {person.full_name || person.email}
                          {person.full_name && person.email && <span className="ml-2 text-xs text-navy-400">{person.email}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <input
                type="email"
                value={grantEmail}
                onChange={(event) => {
                  setGrantEmail(event.target.value);
                  if (grantPicked && event.target.value.trim().toLowerCase() !== (grantPicked.email || '').toLowerCase()) {
                    setGrantPicked(null);
                  }
                }}
                placeholder="Student email"
                className="input"
              />
              <select
                value={grantPlanId}
                onChange={(event) => setGrantPlanId(event.target.value)}
                className="input"
              >
                <option value="">Choose a plan</option>
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>{plan.name}</option>
                ))}
              </select>
              <Button variant="primary" loading={granting} onClick={() => void grantPlan()}>Grant plan</Button>
            </div>
          </CardContent>
        </Card>

        {expiringCount > 0 && (
          <div role="status" className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm text-amber-100">
            {expiringCount} paid {expiringCount === 1 ? 'subscription expires' : 'subscriptions expire'} within {EXPIRY_ALERT_DAYS} days.
          </div>
        )}

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Subscriptions</CardTitle>
                <CardDescription>Newest first, 50 rows per page.</CardDescription>
              </div>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                <RefreshCw className="h-4 w-4" /> Refresh
              </Button>
            </div>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-2">
                {filters.map((filter) => (
                  <button
                    key={filter.value}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === filter.value}
                    onClick={() => {
                      setStatusFilter(filter.value);
                      setPage(0);
                      const next = new URLSearchParams(searchParams);
                      if (filter.value === 'ALL') next.delete('filter');
                      else next.set('filter', filter.value);
                      setSearchParams(next, { replace: true });
                    }}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      statusFilter === filter.value
                        ? 'border-govt-500 bg-govt-500 text-white'
                        : 'border-navy-200 text-navy-600 hover:border-govt-400'
                    }`}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
              <label className="relative sm:ml-auto sm:w-72">
                <span className="sr-only">Search by name or email</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                  placeholder="Search name or email"
                  className="input pl-9"
                />
              </label>
            </div>
          </CardHeader>

          <CardContent>
            {isLoading && (
              <div className="space-y-3">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            )}

            {isError && (
              <div className="rounded-xl border border-red-400/30 bg-red-500/10 p-4 text-sm text-red-100">
                Subscriptions could not be loaded. Refresh the page to try again.
              </div>
            )}

            {!isLoading && !isError && filtered.length === 0 && (
              <p className="py-8 text-center text-sm text-navy-300">No subscriptions match this view.</p>
            )}

            {!isLoading && !isError && filtered.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-navy-200 text-xs uppercase tracking-wide text-navy-400">
                      <th className="py-3 pr-4 font-semibold">Student</th>
                      <th className="py-3 pr-4 font-semibold">Plan</th>
                      <th className="py-3 pr-4 font-semibold">Status</th>
                      <th className="py-3 pr-4 font-semibold">Started</th>
                      <th className="py-3 pr-4 font-semibold">Expires</th>
                      <th className="py-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((row) => {
                      const paid = row.status === 'ACTIVE';
                      const confirming = confirmingId === row.id;
                      const busy = cancellingId === row.id;
                      return (
                        <tr key={row.id} className="border-b border-navy-100 align-middle transition-colors hover:bg-navy-50/60">
                          <td className="py-3 pr-4">
                            <p className="font-medium text-navy-900">{row.profile?.full_name || 'No name'}</p>
                            <p className="text-xs text-navy-400">{row.profile?.email || row.user_id}</p>
                          </td>
                          <td className="py-3 pr-4 text-navy-700">
                            {row.plan ? `${row.plan.name}${row.plan.price_inr > 0 ? ` (Rs ${row.plan.price_inr})` : ''}` : 'Unknown plan'}
                          </td>
                          <td className="py-3 pr-4">
                            <Badge variant={statusVariant[row.status] ?? 'neutral'}>{row.status}</Badge>
                          </td>
                          <td className="py-3 pr-4 text-navy-600">{formatDate(row.started_at)}</td>
                          <td className="py-3 pr-4">
                            <p className="text-navy-600">{formatDate(row.expires_at)}</p>
                            {row.status === 'ACTIVE' && <div className="mt-1"><ExpiryBadge days={daysUntil(row.expires_at, now)} /></div>}
                          </td>
                          <td className="py-3 text-right">
                            <div className="flex flex-wrap justify-end gap-2">
                            {row.status === 'ACTIVE' && (
                              <Button variant="outline" size="sm" disabled={extendingId === row.id} onClick={() => void extendSubscription(row)}>
                                {extendingId === row.id ? 'Extending...' : 'Extend'}
                              </Button>
                            )}
                            {paid && !confirming && (
                              <Button variant="outline" size="sm" onClick={() => setConfirmingId(row.id)}>
                                <XCircle className="h-4 w-4" /> Cancel grant
                              </Button>
                            )}
                            {paid && confirming && (
                              <div className="flex justify-end gap-2">
                                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmingId(null)}>
                                  Keep
                                </Button>
                                <Button size="sm" disabled={busy} onClick={() => cancelSubscription(row)}>
                                  {busy ? 'Cancelling...' : 'Confirm cancel'}
                                </Button>
                              </div>
                            )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</Button>
              <span className="text-xs text-navy-400">Page {page + 1}</span>
              <Button variant="outline" size="sm" disabled={(rows || []).length < 50} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
