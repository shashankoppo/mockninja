import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, Check, Search, Sparkles } from 'lucide-react';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useChapters } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { parseStudentAiLimits, studentLimitsFromPolicy, DEFAULT_AI_POLICY, questionCountChoices } from '@/lib/ai-generation-policy';
import { isMissingSchemaError } from '@/lib/schema-fallback';

type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
type Step = 1 | 2 | 3;

type DppQuota = { quota: number; used: number; remaining: number; plan_name: string };

const DIFFICULTIES: { value: Difficulty; label: string; hint: string }[] = [
  { value: 'EASY', label: 'Easy', hint: 'Direct formula practice' },
  { value: 'MEDIUM', label: 'Medium', hint: 'JEE Main level' },
  { value: 'HARD', label: 'Hard', hint: 'Multi-step questions' },
];

function friendlyAiError(raw: string | undefined): string {
  const message = (raw || '').trim();
  if (!message) return 'The practice set could not be created. Try again in a moment.';
  if (/turned off/i.test(message)) return 'AI practice is turned off right now. Use the question bank, or try again later.';
  if (/quota|allowance|used \d+|no AI DPP|does not include AI/i.test(message) && !/LITELLM|API key|Coolify|sk-/i.test(message)) {
    return message.length <= 160 ? message : 'You have used this month’s AI sets.';
  }
  if (/timed out|timeout|took too long|aborted/i.test(message)) return 'This took too long. Try one chapter and 5 questions.';
  if (/not configured|LITELLM|API key|virtual key|Coolify|status \d+|sk-|503/i.test(message)) {
    return 'AI practice is not available right now. Try again later.';
  }
  if (/sign in|onboarding|guardian|suspended/i.test(message) && message.length <= 160) return message;
  if (/choose a chapter|chapter not found|at least one chapter/i.test(message)) return 'Choose a chapter, then try again.';
  if (/usable|not usable|could not be read/i.test(message)) return 'The questions were not usable this time. Try one chapter and 5 questions.';
  return 'The practice set could not be created. Try fewer questions, or try again.';
}

function progressCopy(elapsed: number, chapters: number, count: number): string {
  if (elapsed < 8) return 'Preparing your chapters and checking your allowance.';
  if (elapsed < 45) return `Writing ${count} questions across ${chapters} chapter${chapters === 1 ? '' : 's'}.`;
  if (elapsed < 80) return 'Still writing. Keep this page open.';
  return 'This is taking longer than usual. Keep this page open until it finishes.';
}

async function readInvokeError(invokeError: unknown, result: { error?: string; message?: string } | null): Promise<string | undefined> {
  if (result?.error) return result.error;
  if (result?.message && result && 'status' in result && (result as { status?: string }).status !== 'SUCCEEDED') return result.message;
  const context = invokeError && typeof invokeError === 'object' && 'context' in invokeError
    ? (invokeError as { context?: { json?: () => Promise<{ error?: string }> } }).context
    : undefined;
  if (context?.json) {
    try {
      const body = await context.json();
      if (body?.error) return body.error;
    } catch {
      // The function body was not JSON.
    }
  }
  return invokeError instanceof Error ? invokeError.message : undefined;
}

export function AiPracticePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const seedChapter = Number(searchParams.get('chapter') || '');
  const { data: chapters, isLoading, isError, refetch } = useChapters();
  const { data: aiLimits = studentLimitsFromPolicy(DEFAULT_AI_POLICY), isError: limitsError } = useQuery({
    queryKey: ['student-ai-limits', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('student_ai_generation_limits');
      if (error) throw error;
      return parseStudentAiLimits(data);
    },
    enabled: !!user,
  });
  const { data: quota, isError: quotaUnavailable, isPending: quotaPending } = useQuery({
    queryKey: ['ai-dpp-quota', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('student_ai_dpp_quota');
      if (error) {
        if (isMissingSchemaError(error)) return null;
        throw error;
      }
      return data as DppQuota | null;
    },
    enabled: !!user,
  });

  const [step, setStep] = useState<Step>(1);
  const [subject, setSubject] = useState('All');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>('MEDIUM');
  const [count, setCount] = useState(5);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const subjects = useMemo(() => {
    const names = [...new Set((chapters ?? []).map((ch) => ch.subject?.name ?? 'Other'))];
    return ['All', ...names];
  }, [chapters]);

  const visibleChapters = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (chapters ?? []).filter((ch) => {
      const subjectName = ch.subject?.name ?? 'Other';
      if (subject !== 'All' && subjectName !== subject) return false;
      if (!term) return true;
      return ch.name.toLowerCase().includes(term) || subjectName.toLowerCase().includes(term);
    });
  }, [chapters, search, subject]);

  const selectedChapters = (chapters ?? []).filter((ch) => selected.includes(ch.id));
  const countChoices = questionCountChoices(aiLimits.min_questions, aiLimits.max_questions);
  const quotaBlocked = Boolean(quota && quota.remaining <= 0);
  const canContinue = selected.length > 0 && aiLimits.enabled && !quotaBlocked && !quotaPending;

  useEffect(() => {
    if (!Number.isFinite(seedChapter) || seedChapter < 1 || !chapters?.some((ch) => ch.id === seedChapter)) return;
    setSelected((prev) => (prev.includes(seedChapter) ? prev : [seedChapter]));
  }, [seedChapter, chapters]);

  useEffect(() => {
    setCount((current) => {
      if (current >= aiLimits.min_questions && current <= aiLimits.max_questions) return current;
      return aiLimits.min_questions;
    });
    if (!aiLimits.difficulties.includes(difficulty)) {
      setDifficulty((aiLimits.difficulties.includes('MEDIUM') ? 'MEDIUM' : aiLimits.difficulties[0]) as Difficulty);
    }
  }, [aiLimits, difficulty]);

  useEffect(() => {
    if (step !== 3) return;
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const toggleChapter = (id: number) => {
    setError(null);
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= aiLimits.max_chapters) return prev;
      return [...prev, id];
    });
  };

  const generate = async () => {
    if (!canContinue) {
      setError(selected.length === 0 ? 'Choose at least one chapter.' : quotaPending ? 'Checking your AI allowance. Try again in a moment.' : 'AI practice is not available on this account right now.');
      return;
    }
    setStep(3);
    setError(null);
    const aiType = aiLimits.types.includes('MIXED') ? 'MIXED' : aiLimits.types[0];
    const { data: result, error: invokeError } = await supabase.functions.invoke<{
      status: string;
      mock_test_id?: string | null;
      message?: string;
      error?: string;
    }>('generate-ai-questions', {
      body: {
        mode: 'dpp',
        chapter_ids: selected.slice(0, aiLimits.max_chapters),
        type: aiType,
        difficulty,
        count,
        title: '',
        duration_min: Math.max(aiLimits.min_duration_min, count * aiLimits.minutes_per_question),
      },
    });
    if (invokeError || !result || result.status !== 'SUCCEEDED' || !result.mock_test_id) {
      const raw = await readInvokeError(invokeError, result);
      setError(friendlyAiError(raw));
      setStep(2);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['ai-dpp-quota', user?.id] });
    navigate(`/mocks/${result.mock_test_id}`);
  };

  return (
    <StudentLayout>
      <div className="mx-auto max-w-2xl space-y-5">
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
            <h1 className="text-2xl font-bold text-white">Practice with AI</h1>
            <p className="mt-1 text-sm text-navy-400">Choose a chapter, confirm the set, then start. This usually takes under a minute.</p>
          </div>
          <Link to="/dpp/custom/history" className="text-sm font-medium text-govt-300 hover:text-govt-200">Your sets</Link>
        </div>

        <ol className="grid grid-cols-3 gap-2 text-center text-xs">
          {['Choose chapters', 'Confirm set', 'Create'].map((label, index) => {
            const n = (index + 1) as Step;
            return (
              <li key={label} className={cn('rounded-lg border px-2 py-2', step === n ? 'border-govt-400 bg-govt-500/15 text-white' : 'border-white/10 text-navy-400')}>
                {n}. {label}
              </li>
            );
          })}
        </ol>

        <p className="text-sm text-navy-300">
          {quota
            ? `${quota.remaining} of ${quota.quota} AI sets left this month on ${quota.plan_name}.`
            : quotaUnavailable || (!quotaPending && quota == null)
              ? 'Your AI allowance will show after the latest update is live.'
              : 'Checking your AI allowance…'}
        </p>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {limitsError && (
          <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-100">
            Saved AI limits could not be loaded. This page is using the usual 5 to 10 question range.
          </div>
        )}

        {!aiLimits.enabled && (
          <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-100">
            AI practice is turned off right now. You can still build a set from the question bank.
          </div>
        )}

        {quotaBlocked && (
          <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-100">
            You have used this month’s AI sets. <Link to="/subscription" className="font-semibold underline">See plans</Link>
          </div>
        )}

        {step === 1 && (
          <section className="space-y-4 rounded-2xl border border-white/10 bg-[#11121c] p-5">
            <div>
              <h2 className="text-base font-semibold text-white">Which chapters?</h2>
              <p className="mt-1 text-sm text-navy-400">Pick up to {aiLimits.max_chapters}. One chapter is the fastest and clearest set.</p>
            </div>
            <label className="relative block">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search chapters"
                className="w-full rounded-lg border border-white/10 bg-white/5 py-2.5 pl-10 pr-3 text-sm text-white placeholder:text-navy-500 focus:border-govt-400 focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {subjects.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setSubject(name)}
                  className={cn('rounded-full px-3 py-1.5 text-xs font-semibold', subject === name ? 'bg-govt-500 text-white' : 'bg-white/10 text-navy-200')}
                >
                  {name}
                </button>
              ))}
            </div>
            {isLoading && <Skeleton className="h-40 w-full" />}
            {isError && (
              <div className="flex items-center justify-between gap-3 text-sm text-red-300">
                <span>Chapters could not be loaded.</span>
                <Button variant="secondary" size="sm" onClick={() => refetch()}>Try again</Button>
              </div>
            )}
            <div className="grid gap-2">
              {visibleChapters.map((ch) => {
                const on = selected.includes(ch.id);
                const blocked = !on && selected.length >= aiLimits.max_chapters;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    aria-pressed={on}
                    disabled={blocked}
                    onClick={() => toggleChapter(ch.id)}
                    className={cn(
                      'flex items-center justify-between rounded-lg border px-3 py-2.5 text-left text-sm',
                      on ? 'border-govt-400 bg-govt-500/15 text-white' : 'border-white/10 bg-white/5 text-navy-200',
                      blocked && 'opacity-40',
                    )}
                  >
                    <span>
                      <span className="block">{ch.name}</span>
                      <span className="text-xs text-navy-500">{ch.subject?.name}</span>
                    </span>
                    <span className={cn('flex h-5 w-5 items-center justify-center rounded border', on ? 'border-govt-400 bg-govt-500 text-white' : 'border-white/20')}>
                      {on && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-navy-400">{selected.length} selected</p>
              <Button disabled={selected.length === 0} onClick={() => setStep(2)}>Continue</Button>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="space-y-5 rounded-2xl border border-white/10 bg-[#11121c] p-5">
            <div>
              <h2 className="text-base font-semibold text-white">Confirm your set</h2>
              <p className="mt-1 text-sm text-navy-400">Defaults are ready. Change them only if you want to.</p>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/[.03] p-3 text-sm text-navy-200">
              {selectedChapters.map((ch) => ch.name).join(', ')}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-semibold text-white">Difficulty</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {DIFFICULTIES.filter((item) => aiLimits.difficulties.includes(item.value)).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={difficulty === item.value}
                    onClick={() => setDifficulty(item.value)}
                    className={cn('rounded-lg border px-3 py-2 text-left', difficulty === item.value ? 'border-govt-400 bg-govt-500/15 text-white' : 'border-white/10 text-navy-300')}
                  >
                    <span className="block text-sm font-semibold">{item.label}</span>
                    <span className="text-xs text-navy-500">{item.hint}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-semibold text-white">Questions</p>
              <div className="flex flex-wrap gap-2">
                {countChoices.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={count === n}
                    onClick={() => setCount(n)}
                    className={cn('min-w-16 rounded-lg border px-4 py-2 text-sm font-medium', count === n ? 'border-govt-400 bg-govt-500/15 text-white' : 'border-white/10 text-navy-300')}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-sm text-navy-400">The set stays private to you. It does not enter the public question bank.</p>
            <div className="flex flex-wrap justify-between gap-3">
              <Button variant="secondary" onClick={() => setStep(1)}>Back</Button>
              <Button disabled={!canContinue} onClick={() => void generate()}>
                <Sparkles className="h-4 w-4" />
                Create {count} questions
              </Button>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="space-y-4 rounded-2xl border border-white/10 bg-[#11121c] p-6 text-center">
            <Sparkles className="mx-auto h-8 w-8 text-govt-300" />
            <h2 className="text-lg font-semibold text-white">Writing your questions</h2>
            <p className="text-sm text-navy-300">
              {selectedChapters.map((ch) => ch.name).join(', ')} · {count} questions · {difficulty.toLowerCase()}
            </p>
            <p className="text-sm text-navy-200">{progressCopy(elapsed, selectedChapters.length, count)}</p>
            <div className="h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-govt-400 transition-all" style={{ width: `${Math.min(92, 10 + elapsed * 1.1)}%` }} />
            </div>
            <p className="text-xs text-navy-500">{elapsed}s · usually under 90 seconds · keep this page open</p>
          </section>
        )}

        <p className="text-center text-sm text-navy-500">
          Prefer published questions? <Link to="/dpp/custom" className="text-govt-300 underline">Build from the question bank</Link>
        </p>
      </div>
    </StudentLayout>
  );
}
