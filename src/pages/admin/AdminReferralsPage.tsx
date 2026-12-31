import { useState } from 'react';
import { Gift, Tag, UserPlus, Wallet } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { AdminMetric, AdminPageHeader, AdminPanel, AdminTag } from '@/components/admin/AdminUi';
import { AdminLoad, AdminSearch, AdminTable, StudentLink } from '@/components/admin/AdminData';
import { fmtDate, fmtInr, useAdminRpc } from '@/lib/admin-data';

interface Referrals {
  codes: number; referred_students: number; paid_referrals: number; discount_inr: number; revenue_inr: number;
  referrers: { user_id: string; code: string; times_used: number; created_at: string; email: string | null; full_name: string | null; referred: number }[];
  recent: { id: string; email: string | null; created_at: string; referral_code_used: string | null; referrer_email: string | null; referrer_id: string; paid: boolean }[];
}

export function AdminReferralsPage() {
  const referrals = useAdminRpc<Referrals>('admin_referral_overview');
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  return (
    <AdminLayout>
      <div className="space-y-5">
        <AdminPageHeader title="Referrals" description="Track who invites students and how many of those invitations turn into paid plans." />
        <AdminLoad query={referrals} height="h-64">
          {(d) => (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <AdminMetric icon={Gift} label="Referral codes" value={d.codes} />
                <AdminMetric icon={UserPlus} label="Referred students" value={d.referred_students} />
                <AdminMetric icon={Wallet} label="Referred revenue" value={fmtInr(d.revenue_inr)} hint={`${d.paid_referrals} payments`} />
                <AdminMetric icon={Tag} label="Discounts given" value={fmtInr(d.discount_inr)} />
              </div>
              {d.codes === 0 && (
                <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
                  No referral codes are stored yet. Codes are created when a student account is created. If students already exist, apply the latest database migrations and refresh.
                </p>
              )}
              <AdminPanel title="Referrers" flush>
                <div className="border-b border-white/[0.06] p-3"><AdminSearch value={search} onChange={setSearch} placeholder="Find a code or student" /></div>
                <AdminTable
                  rows={d.referrers.filter((r) => `${r.code} ${r.email ?? ''} ${r.full_name ?? ''}`.toLowerCase().includes(needle))}
                  rowKey={(r) => r.user_id} empty={needle ? 'No referral codes match this search.' : 'No referral codes found.'} columns={[
                    { label: 'Student', render: (r) => <StudentLink id={r.user_id} label={r.full_name || r.email} /> },
                    { label: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
                    { label: 'Sign-ups', align: 'right', render: (r) => r.referred },
                    { label: 'Times used', align: 'right', render: (r) => r.times_used },
                    { label: 'Created', render: (r) => fmtDate(r.created_at) },
                  ]} />
              </AdminPanel>
              <AdminPanel title="Recently referred students" flush>
                <AdminTable rows={d.recent} rowKey={(r) => r.id} empty="No one has joined through a referral yet." columns={[
                  { label: 'New student', render: (r) => <StudentLink id={r.id} label={r.email} /> },
                  { label: 'Invited by', render: (r) => <StudentLink id={r.referrer_id} label={r.referrer_email} /> },
                  { label: 'Plan', render: (r) => <AdminTag tone={r.paid ? 'good' : 'neutral'}>{r.paid ? 'Paid' : 'Free'}</AdminTag> },
                  { label: 'Joined', render: (r) => fmtDate(r.created_at) },
                ]} />
              </AdminPanel>
            </>
          )}
        </AdminLoad>
      </div>
    </AdminLayout>
  );
}
