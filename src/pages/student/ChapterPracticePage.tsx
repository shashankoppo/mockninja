import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { supabase } from '@/lib/supabase';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { cn } from '@/lib/utils';

type Difficulty = 'ANY' | 'EASY' | 'MEDIUM' | 'HARD';

const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: 'ANY', label: 'Mixed' },
  { value: 'EASY', label: 'Easy' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HARD', label: 'Hard' },
];

const COUNT_OPTIONS = [5, 10, 15, 20, 25, 30];

export function ChapterPracticePage() {
  const { chapterId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const id = Number(chapterId);
  const [difficulty, setDifficulty] = useState<Difficulty>('ANY');
  const [count, setCount] = useState(10);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: chapter, isLoading, isError, refetch } = useQuery({
    queryKey: ['chapter-practice', id],
    enabled: Number.isFinite(id) && id > 0,
    queryFn: async () => {
      const { data, error: loadError } = await supabase
        .from('chapters')
        .select('id, name, class_level, subject:subject_id(name)')
        .eq('id', id)
        .maybeSingle();
      if (loadError) throw loadError;
      if (!data) throw new Error('This chapter was not found.');
      const subject = Array.isArray(data.subject) ? data.subject[0] : data.subject;
      return {
        id: data.id as number,
        name: data.name as string,
        class_level: data.class_level as number,
        subject: subject?.name || 'Subject',
      };
    },
  });

  const { data: bankQuota } = useQuery({
    queryKey: ['bank-dpp-quota', user?.id],
    queryFn: async () => {
      const { data, error: quotaError } = await supabase.rpc('student_bank_dpp_quota');
      if (quotaError) {
        if (isMissingSchemaError(quotaError)) return null;
        throw quotaError;
      }
      return data as { quota: number | null; used: number; remaining: number | null; unlimited: boolean; plan_name: string };
    },
    enabled: !!user,
  });
  const bankExhausted = Boolean(bankQuota && !bankQuota.unlimited && (bankQuota.remaining ?? 0) <= 0);

  const { data: availableCount, isError: availableError } = useQuery({
    queryKey: ['chapter-available-questions', id, difficulty],
    enabled: Number.isFinite(id) && id > 0,
    queryFn: async () => {
      const { data, error: countError } = await supabase.rpc('student_published_question_count', {
        p_chapter_ids: [id],
        p_difficulty: difficulty,
      });
      if (countError) throw countError;
      return typeof data === 'number' ? data : 0;
    },
  });
  const notEnoughQuestions = typeof availableCount === 'number' && availableCount < count;

  const start = async () => {
    if (!chapter) return;
    if (bankExhausted) {
      setError('Your plan has no question-bank DPPs left this month. Daily practice is still available.');
      return;
    }
    if (notEnoughQuestions) {
      setError(`Only ${availableCount} published questions match this chapter and difficulty. Choose a smaller set.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('build_custom_practice_test', {
      p_chapter_ids: [chapter.id],
      p_difficulty: difficulty,
      p_count: count,
      p_title: `${chapter.name} practice`,
    });
    setSubmitting(false);
    if (rpcError || typeof data !== 'string') {
      setError(rpcError?.message || 'We could not start this chapter practice. Try fewer questions.');
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['bank-dpp-quota', user?.id] });
    navigate(`/mocks/${data}`);
  };

  return (
    <StudentLayout>
      <div className="mx-auto max-w-2xl space-y-6">
        <Link to="/chapters" className="inline-flex items-center gap-1.5 text-sm font-semibold text-govt-300 hover:text-govt-200">
          <ArrowLeft className="h-4 w-4" /> All chapters
        </Link>
        {isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : isError || !chapter ? (
          <ErrorState title="Could not load this chapter" description="Go back to the chapter list and try again." action={<Button variant="secondary" onClick={() => void refetch()}>Try again</Button>} />
        ) : (
          <Card>
            <CardContent className="space-y-5 p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-govt-500/15 text-govt-300">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-govt-300">{chapter.subject} · Class {chapter.class_level}</p>
                  <h1 className="text-2xl font-bold text-white">{chapter.name}</h1>
                  <p className="mt-1 text-sm text-navy-300">Build a private practice paper from this chapter, then start the exam. This uses your monthly question-bank DPP allowance.</p>
                  {bankQuota && (
                    <p className="mt-1 text-sm text-navy-400">
                      {bankQuota.unlimited
                        ? `${bankQuota.plan_name}: unlimited question-bank DPPs this month.`
                        : `${bankQuota.plan_name}: ${bankQuota.remaining} of ${bankQuota.quota} question-bank DPPs left this month.`}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <p className="mb-2 text-sm font-medium text-navy-200">Difficulty</p>
                <div className="flex flex-wrap gap-2">
                  {DIFFICULTIES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setDifficulty(item.value)}
                      className={cn(
                        'rounded-full border px-3 py-1.5 text-xs font-semibold',
                        difficulty === item.value ? 'border-govt-400 bg-govt-500 text-white' : 'border-white/10 bg-white/5 text-navy-300',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-2 text-sm font-medium text-navy-200">Questions</p>
                <div className="flex flex-wrap gap-2">
                  {COUNT_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setCount(option)}
                      className={cn(
                        'rounded-full border px-3 py-1.5 text-xs font-semibold',
                        count === option ? 'border-govt-400 bg-govt-500 text-white' : 'border-white/10 bg-white/5 text-navy-300',
                      )}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              {availableError ? (
                <p className="text-sm text-amber-300">Could not count published questions for this chapter.</p>
              ) : typeof availableCount === 'number' ? (
                <p className="text-sm text-navy-400">{availableCount} published questions match this chapter and difficulty.</p>
              ) : null}
              {error && <p className="text-sm text-red-300">{error}</p>}
              <Button variant="primary" fullWidth loading={submitting} disabled={bankExhausted || notEnoughQuestions} onClick={() => void start()}>
                {bankExhausted ? 'Monthly DPP allowance used' : notEnoughQuestions ? 'Not enough published questions' : 'Start chapter practice'}
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </StudentLayout>
  );
}
