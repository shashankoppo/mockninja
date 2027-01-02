import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, Check, ChevronDown, ChevronRight, Sparkles } from 'lucide-react';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useChapters } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { isMissingSchemaError } from '@/lib/schema-fallback';

type Difficulty = 'ANY' | 'EASY' | 'MEDIUM' | 'HARD';

const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: 'ANY', label: 'Mixed' },
  { value: 'EASY', label: 'Easy' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HARD', label: 'Hard' },
];

const COUNT_OPTIONS = [5, 10, 15, 20, 25, 30];
const MAX_CHAPTERS = 30;

type BankQuota = { quota: number | null; used: number; remaining: number | null; unlimited: boolean; plan_name: string };

export function CustomPracticePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const seedChapter = Number(searchParams.get('chapter') || '');
  const { data: chapters, isLoading, isError, refetch } = useChapters();
  const { data: bankQuota, isError: bankQuotaUnavailable } = useQuery({
    queryKey: ['bank-dpp-quota', user?.id],
    queryFn: async () => {
      const { data, error: quotaError } = await supabase.rpc('student_bank_dpp_quota');
      if (quotaError) {
        if (isMissingSchemaError(quotaError)) return null;
        throw quotaError;
      }
      return data as BankQuota;
    },
    enabled: !!user,
  });
  const bankExhausted = Boolean(bankQuota && !bankQuota.unlimited && (bankQuota.remaining ?? 0) <= 0);
  const [selected, setSelected] = useState<number[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>('ANY');
  const [count, setCount] = useState(10);
  const [title, setTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsedSubjects, setCollapsedSubjects] = useState<Set<string>>(new Set());
  const { data: availableCount, isError: availableError } = useQuery({
    queryKey: ['custom-available-questions', selected, difficulty],
    enabled: selected.length > 0,
    queryFn: async () => {
      const { data, error: countError } = await supabase.rpc('student_published_question_count', {
        p_chapter_ids: selected,
        p_difficulty: difficulty,
      });
      if (countError) throw countError;
      return typeof data === 'number' ? data : 0;
    },
  });
  const notEnoughQuestions = selected.length > 0 && typeof availableCount === 'number' && availableCount < count;

  const grouped = useMemo(() => {
    const map = new Map<string, { id: number; name: string }[]>();
    for (const ch of chapters ?? []) {
      const key = ch.subject?.name ?? 'Other';
      const list = map.get(key) ?? [];
      list.push({ id: ch.id, name: ch.name });
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [chapters]);

  useEffect(() => {
    if (searchParams.get('mode') === 'ai') {
      const chapter = searchParams.get('chapter');
      navigate(chapter ? `/dpp/ai?chapter=${chapter}` : '/dpp/ai', { replace: true });
    }
  }, [navigate, searchParams]);

  useEffect(() => {
    if (!Number.isFinite(seedChapter) || seedChapter < 1 || !chapters?.some((ch) => ch.id === seedChapter)) return;
    setSelected((prev) => (prev.includes(seedChapter) ? prev : [seedChapter, ...prev].slice(0, MAX_CHAPTERS)));
  }, [seedChapter, chapters]);

  const toggleChapter = (id: number) => {
    setError(null);
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((c) => c !== id);
      if (prev.length >= MAX_CHAPTERS) return prev;
      return [...prev, id];
    });
  };

  const selectAll = () => {
    setError(null);
    setSelected((chapters ?? []).map((ch) => ch.id).slice(0, MAX_CHAPTERS));
  };

  const clearAll = () => {
    setError(null);
    setSelected([]);
  };

  const toggleSubject = (subjectName: string, ids: number[]) => {
    setError(null);
    setSelected((prev) => {
      const allIn = ids.every((id) => prev.includes(id));
      if (allIn) return prev.filter((c) => !ids.includes(c));
      const room = MAX_CHAPTERS - prev.length;
      const toAdd = ids.filter((id) => !prev.includes(id)).slice(0, room);
      return [...prev, ...toAdd];
    });
  };

  const toggleCollapse = (subjectName: string) => {
    setCollapsedSubjects((prev) => {
      const next = new Set(prev);
      if (next.has(subjectName)) next.delete(subjectName);
      else next.add(subjectName);
      return next;
    });
  };

  const handleBuild = async () => {
    if (selected.length === 0) {
      setError('Select at least one chapter.');
      return;
    }
    if (bankExhausted) {
      setError('Your plan has no question-bank DPPs left this month.');
      return;
    }
    if (notEnoughQuestions) {
      setError(`Only ${availableCount} published questions match these chapters and difficulty. Choose a smaller set.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('build_custom_practice_test', {
      p_chapter_ids: selected,
      p_difficulty: difficulty,
      p_count: count,
      p_title: title.trim() || null,
    });
    setSubmitting(false);
    if (rpcError) {
      setError(rpcError.message || 'We could not build this practice test. Please try different settings.');
      return;
    }
    if (!data || typeof data !== 'string') {
      setError('We could not build this practice test. Please try different settings.');
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['bank-dpp-quota', user?.id] });
    navigate(`/mocks/${data}`);
  };

  return (
    <StudentLayout>
      <div className="mx-auto max-w-4xl space-y-4 sm:space-y-6">
        <button
          type="button"
          onClick={() => navigate('/dpp')}
          className="inline-flex items-center gap-2 text-sm text-navy-400 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to daily practice
        </button>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Create your DPP</h1>
            <p className="text-sm text-navy-400">Build a private set from published questions. For generated questions, use Practice with AI.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => navigate('/dpp/ai')}>
              <Sparkles className="mr-1 h-4 w-4" />
              Practice with AI
            </Button>
            <Button variant="secondary" size="sm" onClick={() => navigate('/dpp/custom/history')}>
              Your DPPs
            </Button>
          </div>
        </div>

        <Card className="border-white/10 bg-[#11121c]">
          <CardContent className="space-y-2 p-5 text-sm text-navy-300">
            <p className="font-semibold text-white">Question bank</p>
            <p>
              {bankQuota
                ? bankQuota.unlimited
                  ? `${bankQuota.plan_name}: unlimited question-bank DPPs this month.`
                  : `${bankQuota.plan_name}: ${bankQuota.used} used, ${bankQuota.remaining} of ${bankQuota.quota} question-bank DPPs left this month.`
                : bankQuotaUnavailable
                  ? 'Question-bank DPP allowances apply after the latest database update is live.'
                  : 'Checking your plan allowance…'}
            </p>
            {bankExhausted && (
              <Link to="/subscription" className="inline-flex font-semibold text-govt-300 underline">Upgrade for more question-bank DPPs</Link>
            )}
          </CardContent>
        </Card>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <Card className="border-white/10 bg-[#11121c]">
          <CardContent className="space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">Chapters</h2>
              <div className="flex items-center gap-3">
                <span className="text-xs text-navy-400">{selected.length} of {MAX_CHAPTERS} selected</span>
                <button type="button" onClick={selectAll} className="text-xs font-medium text-govt-300 transition-colors hover:text-govt-200">Select all</button>
                <button type="button" onClick={clearAll} className="text-xs font-medium text-navy-400 transition-colors hover:text-white">Clear</button>
              </div>
            </div>

            {isLoading && (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            )}

            {isError && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
                <span>Chapters could not be loaded.</span>
                <Button variant="secondary" size="sm" onClick={() => refetch()}>Try again</Button>
              </div>
            )}

            {!isLoading && !isError && grouped.map(([subjectName, list]) => {
              const allSubjectIds = list.map((ch) => ch.id);
              const selectedInSubject = allSubjectIds.filter((id) => selected.includes(id));
              const isCollapsed = collapsedSubjects.has(subjectName);
              return (
                <div key={subjectName} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleCollapse(subjectName)}
                      className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-navy-400 transition-colors hover:text-navy-200"
                    >
                      {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      {subjectName}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSubject(subjectName, allSubjectIds)}
                      className="text-xs font-medium text-govt-300 transition-colors hover:text-govt-200"
                    >
                      {selectedInSubject.length === allSubjectIds.length ? 'Deselect all' : 'Select all'}
                    </button>
                    <span className="text-xs text-navy-500">({selectedInSubject.length}/{allSubjectIds.length})</span>
                  </div>
                  {!isCollapsed && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {list.map((ch) => {
                        const on = selected.includes(ch.id);
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => toggleChapter(ch.id)}
                            className={cn(
                              'flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors duration-200',
                              on
                                ? 'border-govt-400 bg-govt-500/15 text-white'
                                : 'border-white/10 bg-white/5 text-navy-200 hover:border-white/20 hover:bg-white/10',
                            )}
                          >
                            <span>{ch.name}</span>
                            <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded border', on ? 'border-govt-400 bg-govt-500 text-white' : 'border-white/20')}>
                              {on && <Check className="h-3.5 w-3.5" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card className="border-white/10 bg-[#11121c]">
          <CardContent className="space-y-4 p-6 sm:space-y-6">
            <label className="block space-y-2">
              <span className="text-base font-semibold text-white">Name this DPP</span>
              <input
                type="text"
                value={title}
                maxLength={120}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Optional — for example, Electrostatics drill"
                className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-navy-500 focus:border-govt-400 focus:outline-none"
              />
            </label>

            <div className="space-y-3">
              <h2 className="text-base font-semibold text-white">Difficulty</h2>
              <div className="flex flex-wrap gap-2">
                {DIFFICULTIES.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    aria-pressed={difficulty === d.value}
                    onClick={() => setDifficulty(d.value)}
                    className={cn(
                      'rounded-full border px-4 py-2 text-sm transition-colors duration-200',
                      difficulty === d.value
                        ? 'border-govt-400 bg-govt-500/20 text-white'
                        : 'border-white/10 bg-white/5 text-navy-300 hover:bg-white/10',
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <h2 className="text-base font-semibold text-white">Number of questions</h2>
              <div className="flex flex-wrap gap-2">
                {COUNT_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={count === n}
                    onClick={() => setCount(n)}
                    className={cn(
                      'min-w-14 rounded-lg border px-4 py-2 text-sm font-medium transition-colors duration-200',
                      count === n
                        ? 'border-govt-400 bg-govt-500/20 text-white'
                        : 'border-white/10 bg-white/5 text-navy-300 hover:bg-white/10',
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-white/10 pt-6 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-navy-400">
                {selected.length === 0
                  ? 'Pick at least one chapter to continue.'
                  : availableError
                    ? 'Could not count published questions for these chapters.'
                    : typeof availableCount === 'number'
                      ? `${availableCount} published questions match. Requesting ${count} from ${selected.length} chapter${selected.length > 1 ? 's' : ''}.`
                      : `${count} questions from ${selected.length} chapter${selected.length > 1 ? 's' : ''}`}
              </p>
              <Button onClick={handleBuild} loading={submitting} disabled={selected.length === 0 || submitting || bankExhausted || notEnoughQuestions}>
                {submitting ? 'Building DPP' : bankExhausted ? 'Monthly DPP allowance used' : notEnoughQuestions ? 'Not enough published questions' : 'Build and start DPP'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </StudentLayout>
  );
}
