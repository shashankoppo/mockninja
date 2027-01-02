import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { CreditCard, Gift, LifeBuoy, Calendar, Copy, Check, Award, TrendingUp, Target, Camera, ChevronRight, Shield, BookOpen, Flame, Zap } from 'lucide-react';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PersonalDetailsDialog } from '@/components/student/PersonalDetailsDialog';
import { GradCapAvatar } from '@/components/common/GradCapAvatar';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { refreshStudentPlan } from '@/lib/plan-refresh';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { firstRelation } from '@/lib/nested';
import { ErrorState } from '@/components/common/ErrorState';

export function AccountPage() {
  const { t } = useTranslation();
  const { profile, user } = useAuth();
  const [copied, setCopied] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const { data: attempts, isError: attemptsError, refetch: refetchAttempts } = useQuery({
    queryKey: ['account-attempts', user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from('attempts')
        .select('id, score, submitted_at, mock_test_id, mock_test:mock_test_id(title, total_marks)')
        .eq('user_id', user.id)
        .eq('status', 'SUBMITTED')
        .order('submitted_at', { ascending: false })
        .limit(5);
      if (error) throw error;
      return data || [];
    },
    enabled: !!user,
  });

  const { data: referralCount, isError: referralError } = useQuery({
    queryKey: ['referral-count', user?.id],
    queryFn: async () => {
      if (!user) return 0;
      const rpc = await supabase.rpc('student_referral_count');
      if (!rpc.error && rpc.data != null && Number.isFinite(Number(rpc.data))) return Number(rpc.data);
      const redemptions = await supabase
        .from('referral_redemptions')
        .select('id', { count: 'exact', head: true })
        .eq('referrer_id', user.id);
      if (!redemptions.error && (redemptions.count ?? 0) > 0) return redemptions.count ?? 0;
      const ownCode = await supabase
        .from('referral_codes')
        .select('times_used')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!ownCode.error && (ownCode.data?.times_used ?? 0) > 0) return ownCode.data?.times_used ?? 0;
      if (!redemptions.error) return redemptions.count ?? 0;
      throw rpc.error || redemptions.error || ownCode.error || new Error('Could not load referral count');
    },
    enabled: !!user,
  });

  const { data: masteryCount, isError: masteryError } = useQuery({
    queryKey: ['mastery-count-account', user?.id],
    queryFn: async () => {
      if (!user) return { rated: 0, black: 0 };
      const { data, error } = await supabase
        .from('mastery_scores')
        .select('belt')
        .eq('user_id', user.id);
      if (error) throw error;
      const rated = (data || []).filter((m: { belt: string }) => m.belt !== 'UNRATED').length;
      const black = (data || []).filter((m: { belt: string }) => m.belt === 'BLACK').length;
      return { rated, black };
    },
    enabled: !!user,
  });

  useEffect(() => {
    if (!user) return;
    void refreshStudentPlan();
  }, [user]);

  const { data: currentSub } = useQuery({
    queryKey: ['account-subscription', user?.id],
    queryFn: async () => {
      if (!user) return null;
      await refreshStudentPlan();
      const preferred = await supabase
        .from('user_subscriptions')
        .select('id, status, expires_at, cancel_at_period_end, plan:plan_id(name, slug, mock_quota, ai_dpp_monthly_quota, price_inr)')
        .eq('user_id', user.id)
        .eq('status', 'ACTIVE')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!preferred.error) return preferred.data;
      if (!isMissingSchemaError(preferred.error)) throw preferred.error;
      const fallback = await supabase
        .from('user_subscriptions')
        .select('id, status, expires_at, plan:plan_id(name, slug, mock_quota, ai_dpp_monthly_quota, price_inr)')
        .eq('user_id', user.id)
        .eq('status', 'ACTIVE')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (fallback.error) throw fallback.error;
      return fallback.data;
    },
    enabled: !!user,
  });

  const { data: aiQuota } = useQuery({
    queryKey: ['ai-dpp-quota', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('student_ai_dpp_quota');
      if (error) throw error;
      return data as { quota: number; used: number; remaining: number; plan_name: string };
    },
    enabled: !!user,
  });

  const { data: streakData } = useQuery({
    queryKey: ['account-streak', user?.id],
    queryFn: async () => {
      if (!user) return { streak: 0, thisWeek: 0 };
      const { data } = await supabase
        .from('attempts')
        .select('submitted_at')
        .eq('user_id', user.id)
        .eq('status', 'SUBMITTED')
        .order('submitted_at', { ascending: false })
        .limit(30);
      const attemptDates = new Set((data || []).filter((a) => a.submitted_at).map((a) => new Date(a.submitted_at).toLocaleDateString('en-CA')));
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const thisWeek = (data || []).filter((a) => a.submitted_at && new Date(a.submitted_at) >= weekAgo).length;
      let streak = 0;
      const today = new Date();
      for (let i = 0; i < 365; i++) {
        const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
        if (attemptDates.has(d.toLocaleDateString('en-CA'))) {
          streak++;
        } else if (i > 0) {
          break;
        }
      }
      return { streak, thisWeek };
    },
    enabled: !!user,
  });

  const planRow = (() => {
    const raw = currentSub?.plan as
      | { name?: string; slug?: string; mock_quota?: number | null; ai_dpp_monthly_quota?: number | null; price_inr?: number }
      | { name?: string; slug?: string; mock_quota?: number | null; ai_dpp_monthly_quota?: number | null; price_inr?: number }[]
      | null
      | undefined;
    const plan = Array.isArray(raw) ? raw[0] : raw;
    const expired = Boolean(currentSub?.expires_at && new Date(currentSub.expires_at).getTime() <= Date.now());
    if (expired) return { name: 'Free Plan', slug: 'free', price_inr: 0, mock_quota: null, ai_dpp_monthly_quota: 2 };
    return plan;
  })();

  const scoredAttempts = (attempts || []).map((a: { score?: number; mock_test: { total_marks?: number } | { total_marks?: number }[] | null }) => {
    const mt = firstRelation(a.mock_test);
    return mt?.total_marks ? Math.round(((a.score ?? 0) / mt.total_marks) * 100) : 0;
  });
  const totalAttempts = (attempts || []).length;
  const avgScore = totalAttempts > 0
    ? Math.round(scoredAttempts.reduce((s: number, pct: number) => s + pct, 0) / totalAttempts)
    : 0;
  const bestScore = totalAttempts > 0
    ? Math.max(...scoredAttempts)
    : 0;

  const referralCode = profile?.referral_code || '';
  const copyReferral = () => {
    navigator.clipboard.writeText(referralCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const stats = [
    { icon: Target, label: 'Tests Taken', value: totalAttempts, color: 'text-govt-300', bg: 'bg-govt-500/15' },
    { icon: TrendingUp, label: 'Avg Score', value: `${avgScore}%`, color: 'text-emerald-300', bg: 'bg-emerald-500/15' },
    { icon: Award, label: 'Best Score', value: `${bestScore}%`, color: 'text-amber-300', bg: 'bg-amber-500/15' },
    { icon: Award, label: 'Chapters Rated', value: masteryError ? '—' : ((masteryCount as { rated: number })?.rated ?? 0), color: 'text-navy-200', bg: 'bg-white/10' },
  ];

  const quickLinks = [
    { icon: Shield, label: 'Settings', desc: 'Profile, preferences, notifications', to: '/settings', color: 'bg-govt-500/15 text-govt-300' },
    { icon: BookOpen, label: 'Mastery', desc: 'Belt levels and chapter progress', to: '/mastery', color: 'bg-white/10 text-navy-100' },
    { icon: Target, label: 'Study Plan', desc: 'Your weekly schedule', to: '/study-plan', color: 'bg-emerald-500/15 text-emerald-300' },
    { icon: Zap, label: 'Daily Practice', desc: "Today's practice set", to: '/dpp', color: 'bg-amber-500/15 text-amber-300' },
  ];

  return (
    <StudentLayout>
      <div className="space-y-4 sm:space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('accountTitle')}</h1>
          <p className="text-sm text-navy-300">{t('accountDesc')}</p>
        </div>

        {/* Profile card with avatar */}
        <Card className="overflow-hidden">
          <div className="h-20 bg-gradient-to-r from-govt-700 via-govt-600 to-govt-800" />
          <CardContent className="-mt-10 p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex items-end gap-4">
                <GradCapAvatar name={profile?.full_name || 'Student'} avatarUrl={profile?.avatar_url} size="lg" className="border-4 border-white shadow-lg" />
                <div className="pb-1">
                  <p className="text-lg font-bold text-white">{profile?.full_name || 'Student'}</p>
                  <p className="text-sm text-navy-300">{user?.email}</p>
                  <div className="mt-1 flex items-center gap-3 text-xs text-navy-400">
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      Joined {new Date(user?.created_at || Date.now()).toLocaleDateString()}
                    </span>
                    {profile?.entry_source && (
                      <Badge variant="neutral">{profile.entry_source}</Badge>
                    )}
                  </div>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
                <Camera className="h-4 w-4" />
                Edit Profile
              </Button>
              {editOpen && <PersonalDetailsDialog onClose={() => setEditOpen(false)} />}
            </div>
          </CardContent>
        </Card>

        {/* Streak + this week banner */}
        {(streakData as { streak: number })?.streak ? (
          <div className="flex items-center gap-4 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500 text-white">
              <Flame className="h-6 w-6" />
            </div>
            <div className="flex-1">
              <p className="font-bold text-amber-200">
                {(streakData as { streak: number })?.streak} day streak!
              </p>
              <p className="text-xs text-amber-300">
                {(streakData as { thisWeek: number })?.thisWeek} tests completed this week. Keep it up!
              </p>
            </div>
          </div>
        ) : null}

        {/* Quick stats */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {stats.map((s) => {
            const Icon = s.icon;
            return (
              <Card key={s.label} className="transition-shadow hover:shadow-md">
                <CardContent className="p-4">
                  <div className={cn('mb-2 flex h-9 w-9 items-center justify-center rounded-lg', s.bg)}>
                    <Icon className={cn('h-5 w-5', s.color)} />
                  </div>
                  <div className="text-2xl font-bold text-white">{s.value}</div>
                  <div className="text-xs text-navy-300">{s.label}</div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* Quick links */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {quickLinks.map((link) => {
            const Icon = link.icon;
            return (
              <Link key={link.label} to={link.to}>
                <Card className="group h-full cursor-pointer transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-card">
                  <CardContent className="flex flex-col items-center gap-2 p-4 text-center">
                    <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl ring-1 transition-transform group-hover:scale-110', link.color)}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-white">{link.label}</p>
                      <p className="text-xs text-navy-400">{link.desc}</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>

        {/* Referral card */}
        <Card className="border-govt-400/30 bg-govt-500/10">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Gift className="h-5 w-5 text-govt-300" />
              <CardTitle className="text-lg">Referral Program</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm text-navy-200">
                  Share your referral code. Friends get 20% off their first paid checkout. This is a discount, not wallet credits.
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <code className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-sm font-mono font-medium text-white">
                    {referralCode || '—'}
                  </code>
                  {referralCode && (
                    <Button variant="ghost" size="sm" onClick={copyReferral}>
                      {copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
              </div>
              <div className="text-center">
                <div className="text-3xl font-bold text-govt-300">{referralError ? '—' : (referralCount ?? 0)}</div>
                <div className="text-xs text-navy-300">Friends referred</div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Recent attempts */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">Recent Attempts</CardTitle>
              <Link to="/progress">
                <Button variant="ghost" size="sm">View all <ChevronRight className="h-4 w-4" /></Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {attemptsError ? (
              <ErrorState title="Could not load recent attempts" action={<Button variant="secondary" size="sm" onClick={() => { void refetchAttempts(); }}>Try again</Button>} />
            ) : (attempts || []).length === 0 ? (
              <p className="py-4 text-center text-sm text-navy-400">
                No attempts yet. Take a mock test to see your history here.
              </p>
            ) : (
              <div className="space-y-2">
                {(attempts || []).map((a: { id: string; score?: number; submitted_at: string; mock_test: { title?: string; total_marks?: number } | { title?: string; total_marks?: number }[] | null }) => {
                  const mt = firstRelation(a.mock_test);
                  const pct = mt?.total_marks ? Math.round(((a.score ?? 0) / mt.total_marks) * 100) : 0;
                  return (
                    <Link key={a.id} to="/progress" className="block">
                      <div className="flex items-center justify-between rounded-lg border border-white/10 p-3 transition-colors hover:bg-white/5">
                        <div>
                          <p className="text-sm font-medium text-white">{mt?.title || 'Mock Test'}</p>
                          <p className="text-xs text-navy-400">
                            {new Date(a.submitted_at).toLocaleDateString()} · {a.score ?? 0}/{mt?.total_marks ?? 0} marks
                          </p>
                        </div>
                        <Badge variant={pct >= 70 ? 'success' : pct >= 40 ? 'warning' : 'error'}>
                          {pct}%
                        </Badge>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Account sections */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-govt-500/15 text-govt-300">
                    <CreditCard className="h-5 w-5" />
                  </div>
                  <div>
                    <CardTitle className="text-base">Plan & Billing</CardTitle>
                    <p className="text-sm text-navy-300">Manage your subscription.</p>
                  </div>
                </div>
                <Badge variant="neutral">
                  {planRow?.name || aiQuota?.plan_name || 'Free Plan'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-navy-300">Question-bank DPPs follow the monthly allowance on your plan. Daily practice stays available.</p>
              {(currentSub as { cancel_at_period_end?: boolean } | null)?.cancel_at_period_end && (
                <p className="text-sm text-amber-200">Paid access stays until the current period ends, then this account returns to Free.</p>
              )}
              {typeof aiQuota?.remaining === 'number' && (
                <p className="text-sm text-navy-300">
                  AI DPPs left this month: <span className="font-semibold text-white">{aiQuota.remaining}</span>
                  {typeof aiQuota.quota === 'number' ? ` of ${aiQuota.quota}` : ''}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Link to="/subscription">
                  <Button variant="outline" size="sm">
                    {(planRow?.price_inr ?? 0) > 0 ? 'Manage plan' : 'Upgrade plan'}
                  </Button>
                </Link>
                <Link to="/billing">
                  <Button variant="secondary" size="sm">Billing</Button>
                </Link>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-govt-500/15 text-govt-300">
                    <LifeBuoy className="h-5 w-5" />
                  </div>
                  <div>
                    <CardTitle className="text-base">Support</CardTitle>
                    <p className="text-sm text-navy-300">Get help and contact us.</p>
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Link to="/contact">
                <Button variant="outline" size="sm">Contact Support</Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    </StudentLayout>
  );
}
