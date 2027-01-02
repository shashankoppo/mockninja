import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { RotateCcw, FileText, Target, BookOpen, ChevronRight, Info, Loader2, AlertCircle } from 'lucide-react';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { mistakeReattempt } from '@/lib/exam-api';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

export function ReattemptPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { attemptId } = useParams();
  const { user } = useAuth();
  const [loadingMode, setLoadingMode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: attempt } = useQuery({
    queryKey: ['reattempt-attempt', attemptId, user?.id],
    queryFn: async () => {
      if (!user || !attemptId) return null;
      const { data, error: loadError } = await supabase
        .from('attempts')
        .select('id, mock_test_id, status')
        .eq('id', attemptId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (loadError) throw loadError;
      return data;
    },
    enabled: !!user && !!attemptId,
  });

  const { data: wrongCount, isPending: wrongPending } = useQuery({
    queryKey: ['wrong-count', user?.id, attemptId],
    queryFn: async () => {
      if (!user || !attemptId) return 0;
      const { count, error: countError } = await supabase
        .from('responses')
        .select('question_id', { count: 'exact', head: true })
        .eq('attempt_id', attemptId)
        .eq('is_correct', false);
      if (countError) throw countError;
      return count ?? 0;
    },
    enabled: !!user && !!attemptId,
  });

  const { data: unattemptedCount, isPending: unattemptedPending } = useQuery({
    queryKey: ['unattempted-count', user?.id, attemptId],
    queryFn: async () => {
      if (!user || !attemptId || !attempt?.mock_test_id) return 0;
      const [{ count: linkedCount, error: linkedError }, { data: responses, error: responseError }] = await Promise.all([
        supabase
          .from('mock_test_questions')
          .select('question_id', { count: 'exact', head: true })
          .eq('mock_test_id', attempt.mock_test_id),
        supabase
          .from('responses')
          .select('question_id, answer')
          .eq('attempt_id', attemptId),
      ]);
      if (linkedError) throw linkedError;
      if (responseError) throw responseError;
      const answered = new Set(
        (responses || [])
          .filter((row) => row.answer !== null && row.answer !== undefined)
          .map((row) => row.question_id),
      );
      return Math.max(0, (linkedCount ?? 0) - answered.size);
    },
    enabled: !!user && !!attemptId && !!attempt?.mock_test_id,
  });

  const handleRetryIncorrect = async () => {
    setError(null);
    setLoadingMode('retry');
    const result = await mistakeReattempt({ attemptId, mode: 'wrong' });
    setLoadingMode(null);
    if ('error' in result) {
      setError(result.error);
    } else {
      navigate(`/mocks/${result.mock_test_id}`);
    }
  };

  const handleUnanswered = async () => {
    setError(null);
    setLoadingMode('unanswered');
    const result = await mistakeReattempt({ attemptId, mode: 'unanswered' });
    setLoadingMode(null);
    if ('error' in result) {
      setError(result.error);
    } else {
      navigate(`/mocks/${result.mock_test_id}`);
    }
  };

  const handleFullRetake = async () => {
    setError(null);
    if (!attempt?.mock_test_id) {
      setError('This attempt could not be loaded for a full retake.');
      return;
    }
    navigate(`/mocks/${attempt.mock_test_id}`);
  };

  const handleTargeted = () => {
    navigate('/dpp/custom');
  };

  const modes = [
    {
      icon: RotateCcw,
      title: 'Full Retake',
      desc: 'Take the entire test again from scratch. Creates a new attempt linked to the original.',
      color: 'border-govt-200 bg-govt-50',
      iconBg: 'bg-govt-600',
      action: handleFullRetake,
      loadingKey: 'retake',
      disabled: !attempt?.mock_test_id,
    },
    {
      icon: Target,
      title: 'Retry Incorrect',
      desc: 'Re-attempt only the questions you got wrong on this test.',
      color: 'border-red-200 bg-red-50',
      iconBg: 'bg-red-500',
      action: handleRetryIncorrect,
      loadingKey: 'retry',
      disabled: wrongPending || (wrongCount ?? 0) === 0,
      badge: wrongPending ? 'Checking…' : `${wrongCount ?? 0} wrong`,
    },
    {
      icon: FileText,
      title: 'Practice Unanswered',
      desc: 'Practice the questions you did not attempt on this test.',
      color: 'border-amber-200 bg-amber-50',
      iconBg: 'bg-amber-500',
      action: handleUnanswered,
      loadingKey: 'unanswered',
      disabled: unattemptedPending || (unattemptedCount ?? 0) === 0,
      badge: unattemptedPending ? 'Checking…' : `${unattemptedCount ?? 0} skipped`,
    },
    {
      icon: BookOpen,
      title: 'New Targeted Practice',
      desc: 'Build a new practice set from the chapters you want to strengthen.',
      color: 'border-saffron-200 bg-saffron-50',
      iconBg: 'bg-saffron-600',
      action: handleTargeted,
      loadingKey: 'targeted',
      disabled: false,
    },
  ];

  return (
    <StudentLayout>
      <div className="space-y-4 sm:space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">{t('reattempt.title') || 'Re-attempt'}</h1>
          <p className="text-sm text-navy-500">{t('reattempt.desc') || 'Revisit your mistakes and turn them into mastery.'}</p>
        </div>

        <Card className="border-govt-200 bg-govt-50">
          <CardContent className="flex items-start gap-3 p-4">
            <Info className="h-5 w-5 shrink-0 text-govt-600" />
            <p className="text-sm text-govt-800">
              Reattempts never overwrite your original attempt. Your first-attempt scores remain on the leaderboard.
              "Mastered on Reattempt" is tracked per question only.
            </p>
          </CardContent>
        </Card>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {modes.map((m) => {
            const Icon = m.icon;
            const isLoading = loadingMode === m.loadingKey;
            return (
              <Card key={m.title} className={cn('transition-[box-shadow] hover:shadow-md', m.color)}>
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl text-white', m.iconBg)}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="flex-1">
                      <CardTitle className="text-lg">{m.title}</CardTitle>
                      <CardDescription>{m.desc}</CardDescription>
                    </div>
                    {m.badge && (
                      <span className="rounded-full bg-white/60 px-2 py-0.5 text-xs font-medium text-navy-600">
                        {m.badge}
                      </span>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <Button
                    variant="outline"
                    fullWidth
                    disabled={m.disabled || isLoading}
                    onClick={m.action}
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Building...
                      </>
                    ) : (
                      <>
                        Start <ChevronRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </StudentLayout>
  );
}
