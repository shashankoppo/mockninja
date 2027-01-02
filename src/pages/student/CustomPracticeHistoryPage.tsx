import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { ArrowLeft, Clock, RefreshCw, Sparkles } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { firstRelation } from '@/lib/nested';
import { isMissingSchemaError } from '@/lib/schema-fallback';

type AttemptRow = {
  id: string;
  status: string;
  score: number | null;
  started_at: string | null;
  submitted_at: string | null;
  mock_test_id: string;
};

type CustomSetRow = {
  id: string;
  mock_test_id: string;
  chapter_ids: number[];
  difficulty: string;
  question_count: number;
  created_at: string;
  mock_test: { title: string; total_marks: number; kind?: string | null } | { title: string; total_marks: number; kind?: string | null }[] | null;
  attempts: AttemptRow[];
};

const DIFFICULTY_LABEL: Record<string, string> = {
  ANY: 'Mixed',
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};

export function CustomPracticeHistoryPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [page, setPage] = useState(0);

  const { data: sets, isLoading, isError, refetch } = useQuery({
    queryKey: ['custom-practice-history', user?.id, page],
    queryFn: async () => {
      if (!user) return [];
      const setsRes = await supabase
        .from('custom_practice_sets')
        .select('id, mock_test_id, chapter_ids, difficulty, question_count, created_at, mock_test:mock_test_id(title, total_marks, kind)')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .range(page * 20, page * 20 + 19);

      let rows: Omit<CustomSetRow, 'attempts'>[] = [];
      if (!setsRes.error) {
        rows = (setsRes.data || []) as unknown as Omit<CustomSetRow, 'attempts'>[];
      } else if (!isMissingSchemaError(setsRes.error)) {
        throw setsRes.error;
      } else {
        const mocksRes = await supabase
          .from('mock_tests')
          .select('id, title, total_marks, kind, created_at, meta_json')
          .eq('owner_user_id', user.id)
          .in('kind', ['CUSTOM_TOPICS', 'AI_STUDIO'])
          .order('created_at', { ascending: false })
          .range(page * 20, page * 20 + 19);
        if (mocksRes.error) throw mocksRes.error;
        rows = (mocksRes.data || []).map((mock) => {
          const meta = (mock.meta_json || {}) as { chapter_ids?: number[]; difficulty?: string; delivered?: number; requested?: number };
          return {
            id: mock.id,
            mock_test_id: mock.id,
            chapter_ids: Array.isArray(meta.chapter_ids) ? meta.chapter_ids : [],
            difficulty: meta.difficulty || 'ANY',
            question_count: meta.delivered || meta.requested || 0,
            created_at: mock.created_at,
            mock_test: { title: mock.title, total_marks: mock.total_marks, kind: mock.kind },
          };
        });
      }

      const mockIds = rows.map((row) => row.mock_test_id);
      let attempts: AttemptRow[] = [];
      if (mockIds.length > 0) {
        const attemptsRes = await supabase
          .from('attempts')
          .select('id, status, score, started_at, submitted_at, mock_test_id')
          .eq('user_id', user.id)
          .in('mock_test_id', mockIds);
        if (attemptsRes.error) throw attemptsRes.error;
        attempts = (attemptsRes.data || []) as AttemptRow[];
      }

      return rows.map((row) => ({
        ...row,
        attempts: attempts.filter((attempt) => attempt.mock_test_id === row.mock_test_id),
      })) as CustomSetRow[];
    },
    enabled: !!user,
  });

  return (
    <StudentLayout>
      <div className="mx-auto max-w-4xl space-y-4 sm:space-y-6">
        <button
          type="button"
          onClick={() => navigate('/dpp/custom')}
          className="inline-flex items-center gap-2 text-sm text-navy-400 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to DPP builder
        </button>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Your DPPs</h1>
            <p className="text-sm text-navy-400">Question-bank sets and AI sets you built, with your latest attempt.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
        </div>

        {isLoading && (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
        )}

        {isError && (
          <Card className="border-red-500/20 bg-red-500/10">
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <span className="text-sm text-red-300">We could not load your practice history.</span>
              <Button variant="secondary" size="sm" onClick={() => refetch()}>Try again</Button>
            </CardContent>
          </Card>
        )}

        {!isLoading && !isError && (sets?.length ?? 0) === 0 && (
          <Card className="border-white/10 bg-[#11121c]">
            <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-govt-500/15">
                <Sparkles className="h-6 w-6 text-govt-300" />
              </div>
              <p className="text-sm text-navy-300">You have not built any custom practice tests yet.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => navigate('/dpp/ai')}>Practice with AI</Button>
                <Button variant="secondary" onClick={() => navigate('/dpp/custom')}>Build from the bank</Button>
              </div>
            </CardContent>
          </Card>
        )}

        {!isLoading && !isError && (sets?.length ?? 0) > 0 && (
          <div className="space-y-3">
            {sets!.map((s) => {
              const mock = firstRelation(s.mock_test);
              const attempt = [...(s.attempts || [])].sort((a, b) => {
                const aTime = new Date(a.submitted_at || a.started_at || 0).getTime();
                const bTime = new Date(b.submitted_at || b.started_at || 0).getTime();
                return bTime - aTime;
              })[0] ?? null;
              const totalMarks = mock?.total_marks ?? 0;
              const status = attempt?.status;
              const statusVariant =
                status === 'SUBMITTED' ? 'success' : status === 'IN_PROGRESS' ? 'warning' : 'neutral';
              const scorePct =
                attempt?.score != null && totalMarks > 0
                  ? Math.round(((attempt.score as number) / totalMarks) * 100)
                  : null;
              return (
                <Card key={s.id} className="border-white/10 bg-[#11121c]">
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">
                          {mock?.title ?? 'Custom practice test'}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-navy-400">
                          <span>{mock?.kind === 'AI_STUDIO' ? 'AI set' : 'Question bank'}</span>
                          <span aria-hidden>·</span>
                          <span>{s.question_count} questions</span>
                          <span aria-hidden>·</span>
                          <span>{DIFFICULTY_LABEL[s.difficulty] ?? s.difficulty}</span>
                          <span aria-hidden>·</span>
                          <span>{s.chapter_ids.length} chapters</span>
                          <span aria-hidden>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {new Date(s.created_at).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {status && (
                          <Badge variant={statusVariant as 'success' | 'warning' | 'neutral'}>{status}</Badge>
                        )}
                        {scorePct != null && (
                          <span className="text-sm font-semibold text-emerald-300">{scorePct}%</span>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      {status === 'IN_PROGRESS' && attempt ? (
                        <Button size="sm" onClick={() => navigate(`/exam/${attempt.id}`)}>Resume</Button>
                      ) : status === 'SUBMITTED' && attempt ? (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => navigate(`/results/${attempt.id}`)}>
                            View result
                          </Button>
                          <Button size="sm" onClick={() => navigate(`/mocks/${s.mock_test_id}`)}>Retake</Button>
                        </>
                      ) : (
                        <Button size="sm" onClick={() => navigate(`/mocks/${s.mock_test_id}`)}>Start test</Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((current) => Math.max(0, current - 1))}>Previous</Button>
              <span className="text-xs text-navy-400">Page {page + 1}</span>
              <Button variant="outline" size="sm" disabled={(sets || []).length < 20} onClick={() => setPage((current) => current + 1)}>Next</Button>
            </div>
          </div>
        )}
      </div>
    </StudentLayout>
  );
}
