import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Trophy, Lock, Eye, EyeOff } from 'lucide-react';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { hidePersonalCatalog } from '@/lib/public-catalog';
import { Belt } from '@/components/common/Belt';


interface LeaderboardRow {
  handle: string;
  user_id: string;
  subject_score: number;
  question_count: number;
  belt: string;
  rank: number;
}

export function LeaderboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [selectedSubject, setSelectedSubject] = useState<number | null>(null);
  const [selectedMock, setSelectedMock] = useState<string>('');
  const [selectedSeries, setSelectedSeries] = useState<string>('');

  const { data: subjects } = useQuery({
    queryKey: ['subjects-lb'],
    queryFn: async () => {
      const { data, error } = await supabase.from('subjects').select('id, name').order('id');
      if (error) throw error;
      return data || [];
    },
  });

  const { data: publicProfile } = useQuery({
    queryKey: ['public-profile', user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase
        .from('public_profiles')
        .select('handle, opt_in_leaderboard')
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) throw error;
      if (data) return data;
      const handle = `ninja_${user.id.replace(/-/g, '').slice(0, 12)}`;
      const created = await supabase
        .from('public_profiles')
        .insert({ user_id: user.id, handle, opt_in_leaderboard: false, opt_in_share: false })
        .select('handle, opt_in_leaderboard')
        .maybeSingle();
      if (created.error) throw created.error;
      return created.data;
    },
    enabled: !!user,
  });

  const { data: leaderboard, isLoading: lbLoading, isError: lbError, error: lbLoadError, refetch: refetchLeaderboard } = useQuery({
    queryKey: ['leaderboard', selectedSubject],
    queryFn: async () => {
      if (!selectedSubject) return [] as LeaderboardRow[];
      const { data, error } = await supabase.rpc('get_leaderboard', {
        p_subject_id: selectedSubject,
        p_limit: 50,
      });
      if (error) throw error;
      return (data || []) as LeaderboardRow[];
    },
    enabled: !!selectedSubject,
  });

  const { data: publishedMocks = [] } = useQuery({
    queryKey: ['leaderboard-mocks'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('mock_tests')
        .select('id, title')
        .eq('status', 'PUBLISHED')
        .eq('kind', 'STANDARD')
        .eq('visibility', 'PUBLIC')
        .is('owner_user_id', null)
        .order('title');
      if (error) throw error;
      return hidePersonalCatalog(data || []);
    },
  });

  const { data: mockLeaderboard, isLoading: mockLbLoading, isError: mockLbError, refetch: refetchMockLb } = useQuery({
    queryKey: ['mock-leaderboard-page', selectedMock],
    enabled: !!selectedMock,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_mock_leaderboard', {
        p_mock_test_id: selectedMock,
        p_limit: 50,
      });
      if (error) throw error;
      return (data || []) as { user_id: string; handle: string; score: number; rank: number; percentage: number }[];
    },
  });

  const { data: publishedSeries = [] } = useQuery({
    queryKey: ['leaderboard-series'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('test_series')
        .select('id, title')
        .eq('status', 'PUBLISHED')
        .order('title');
      if (error) throw error;
      return data || [];
    },
  });

  const { data: seriesLeaderboard, isLoading: seriesLbLoading, isError: seriesLbError, refetch: refetchSeriesLb } = useQuery({
    queryKey: ['series-leaderboard-page', selectedSeries],
    enabled: !!selectedSeries,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_series_leaderboard', {
        p_series_id: selectedSeries,
        p_limit: 50,
      });
      if (error) throw error;
      return (data || []) as { user_id: string; handle: string; score: number; rank: number; percentage: number }[];
    },
  });

  const optedIn = publicProfile?.opt_in_leaderboard ?? false;
  const yourRow = (leaderboard || []).find((row) => row.user_id === user?.id);

  useEffect(() => {
    if (subjects && subjects.length > 0 && selectedSubject === null) {
      setSelectedSubject(subjects[0].id);
    }
  }, [subjects, selectedSubject]);

  return (
    <StudentLayout>
      <div className="space-y-4 sm:space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('leaderboard.title')}</h1>
          <p className="text-sm text-navy-300">{t('leaderboard.desc')}</p>
        </div>

        {/* Opt-in status */}
        <Card>
          <CardContent className="flex items-center justify-between p-5">
            <div className="flex items-center gap-3">
              {optedIn ? (
                <Eye className="h-5 w-5 text-emerald-300" />
              ) : (
                <EyeOff className="h-5 w-5 text-navy-400" />
              )}
              <div>
                <p className="text-sm font-semibold text-white">
                  {optedIn ? t('leaderboard.optedIn') : t('leaderboard.optedOut')}
                </p>
                <p className="text-xs text-navy-300">
                  {optedIn ? t('leaderboard.optedInDesc') : t('leaderboard.optedOutDesc')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className={cn(
                'rounded-lg px-3 py-1.5 text-sm font-medium',
                optedIn ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/10 text-navy-300',
              )}>
                {optedIn ? t('leaderboard.visible') : t('leaderboard.hidden')}
              </span>
              <Link to="/settings">
                <Button variant="outline" size="sm">{optedIn ? 'Change visibility' : 'Opt in'}</Button>
              </Link>
            </div>
          </CardContent>
        </Card>

        {/* Subject tabs */}
        {subjects && subjects.length > 0 && (
          <div className="flex gap-2">
            {subjects.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelectedSubject(s.id)}
                className={cn(
                  'rounded-lg px-4 py-2 text-sm font-medium transition-colors',
                  selectedSubject === s.id
                    ? 'bg-govt-500 text-white'
                    : 'bg-white/5 text-navy-200 hover:bg-white/10',
                )}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}

        {publishedMocks.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Mock ranks</CardTitle>
              <CardDescription>See opted-in ranks for one published mock.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <select
                value={selectedMock}
                onChange={(event) => setSelectedMock(event.target.value)}
                className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white"
              >
                <option value="" className="bg-navy-900">Choose a mock</option>
                {publishedMocks.map((mock) => (
                  <option key={mock.id} value={mock.id} className="bg-navy-900">{mock.title}</option>
                ))}
              </select>
              {selectedMock && (mockLbLoading ? <Skeleton className="h-24 w-full" /> : mockLbError ? (
                <ErrorState title="Could not load mock ranks" action={<Button variant="secondary" onClick={() => { void refetchMockLb(); }}>Try again</Button>} />
              ) : (mockLeaderboard || []).length === 0 ? (
                <p className="text-sm text-navy-300">No opted-in ranks for this mock yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {(mockLeaderboard || []).map((row) => (
                    <div key={row.user_id} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm">
                      <span className="text-white">#{row.rank} {row.handle}{row.user_id === user?.id ? ' (you)' : ''}</span>
                      <span className="font-semibold text-white">{Math.round(row.percentage)}%</span>
                    </div>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {publishedSeries.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Series ranks</CardTitle>
              <CardDescription>Ranks for students who finished every published mock in a series.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <select
                value={selectedSeries}
                onChange={(event) => setSelectedSeries(event.target.value)}
                className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white"
              >
                <option value="" className="bg-navy-900">Choose a series</option>
                {publishedSeries.map((series) => (
                  <option key={series.id} value={series.id} className="bg-navy-900">{series.title}</option>
                ))}
              </select>
              {selectedSeries && (seriesLbLoading ? <Skeleton className="h-24 w-full" /> : seriesLbError ? (
                <ErrorState title="Could not load series ranks" action={<Button variant="secondary" onClick={() => { void refetchSeriesLb(); }}>Try again</Button>} />
              ) : (seriesLeaderboard || []).length === 0 ? (
                <p className="text-sm text-navy-300">No opted-in series ranks yet. Finish every mock in the series to appear here.</p>
              ) : (
                <div className="space-y-1.5">
                  {(seriesLeaderboard || []).map((row) => (
                    <div key={row.user_id} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm">
                      <span className="text-white">#{row.rank} {row.handle}{row.user_id === user?.id ? ' (you)' : ''}</span>
                      <span className="font-semibold text-white">{Math.round(row.percentage)}%</span>
                    </div>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {yourRow && (
          <Card className="border-govt-400/30 bg-govt-500/10">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-govt-300">Your current rank</p>
                <p className="mt-1 text-sm text-navy-100">{yourRow.question_count} questions completed in this subject</p>
              </div>
              <p className="text-3xl font-bold text-white">#{yourRow.rank}</p>
            </CardContent>
          </Card>
        )}

        {/* Leaderboard */}
        {lbLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : lbError ? (
          <ErrorState title="Could not load the leaderboard" description={lbLoadError instanceof Error ? lbLoadError.message : undefined} action={<Button variant="secondary" onClick={() => { void refetchLeaderboard(); }}>Try again</Button>} />
        ) : !selectedSubject ? (
          <EmptyState title={t('leaderboard.noSubjects')} description={t('leaderboard.noSubjectsDesc')} />
        ) : (leaderboard || []).length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
              <Lock className="h-10 w-10 text-navy-300" />
              <p className="text-sm text-navy-300">{t('leaderboard.tooFew')}</p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Trophy className="h-5 w-5 text-amber-500" />
                {t('leaderboard.rankings')}
              </CardTitle>
              <CardDescription>{t('leaderboard.rankingsDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-1.5">
                {(leaderboard || []).map((row) => {
                  const isYou = row.user_id === user?.id;
                  return (
                    <div
                      key={row.user_id}
                      className={cn(
                        'flex items-center gap-4 rounded-lg p-3',
                        isYou ? 'border-2 border-govt-400/60 bg-govt-500/15' : 'border border-white/10 bg-white/5',
                      )}
                    >
                      <div className={cn(
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-sm font-bold',
                        row.rank === 1 ? 'bg-amber-500/20 text-amber-300'
                        : row.rank === 2 ? 'bg-white/15 text-navy-100'
                        : row.rank === 3 ? 'bg-orange-500/20 text-orange-300'
                        : 'bg-white/10 text-navy-300',
                      )}>
                        {row.rank}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="truncate text-sm font-medium text-white">
                          {row.handle}
                          {isYou && <span className="ml-2 text-xs text-govt-300">({t('leaderboard.you')})</span>}
                        </p>
                        <p className="text-xs text-navy-400">
                          {row.question_count} {t('leaderboard.questions')}
                        </p>
                      </div>
                      <Belt level={row.belt} size="xs" showLabel />
                      <span className="text-lg font-bold text-white">
                        {Math.round(row.subject_score)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </StudentLayout>
  );
}
