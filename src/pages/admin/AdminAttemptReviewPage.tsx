import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { Math } from '@/components/Math';
import { supabase } from '@/lib/supabase';

interface ResponseRow {
  question_id: string;
  answer: unknown;
  is_correct: boolean | null;
  awarded_marks: number | null;
  time_spent_sec: number | null;
}

export function AdminAttemptReviewPage() {
  const { attemptId } = useParams();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-attempt-review', attemptId],
    enabled: Boolean(attemptId),
    queryFn: async () => {
      const { data: attempt, error: attemptError } = await supabase
        .from('attempts')
        .select('id, user_id, mock_test_id, status, score, started_at, submitted_at, duration_min, is_untimed, integrity_outcome, integrity_note, mock_test:mock_test_id(title, total_marks)')
        .eq('id', attemptId!)
        .maybeSingle();
      if (attemptError) throw attemptError;
      if (!attempt) throw new Error('Attempt not found');

      const [{ data: profile }, { data: responses, error: responseError }, { data: links, error: linkError }] = await Promise.all([
        supabase.from('profiles').select('full_name, email').eq('id', attempt.user_id).maybeSingle(),
        supabase.from('responses').select('question_id, answer, is_correct, awarded_marks, time_spent_sec').eq('attempt_id', attempt.id),
        supabase.from('mock_test_questions').select('position, question_id, question:question_id(id, statement_tex, type, answer_json, solution_tex)').eq('mock_test_id', attempt.mock_test_id).order('position'),
      ]);
      if (responseError) throw responseError;
      if (linkError) throw linkError;

      const responseMap = new Map((responses || []).map((row) => [row.question_id as string, row as ResponseRow]));
      return {
        attempt,
        profile,
        items: (links || []).map((link) => {
          const question = Array.isArray(link.question) ? link.question[0] : link.question;
          return {
            position: link.position as number,
            question,
            response: responseMap.get(link.question_id as string) || null,
          };
        }),
      };
    },
  });

  const mock = data?.attempt.mock_test as { title?: string; total_marks?: number } | { title?: string; total_marks?: number }[] | null;
  const mockTitle = Array.isArray(mock) ? mock[0]?.title : mock?.title;
  const totalMarks = Array.isArray(mock) ? mock[0]?.total_marks : mock?.total_marks;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-navy-900">Attempt review</h1>
            <p className="text-sm text-navy-500">Read the student responses. Regrade is not available as a safe staff RPC, so this page is the review path.</p>
          </div>
          <Link to="/admin/attempts" className="text-sm font-semibold text-govt-700 underline">Back to attempts</Link>
        </div>
        {isError ? (
          <ErrorState title="Could not load this attempt" description={error instanceof Error ? error.message : undefined} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
        ) : isLoading || !data ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <>
            <Card>
              <CardContent className="flex flex-wrap items-center gap-4 p-5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-navy-900">{mockTitle || 'Mock test'}</p>
                  <p className="text-xs text-navy-500">{data.profile?.full_name || data.profile?.email || data.attempt.user_id}</p>
                </div>
                <Badge variant={data.attempt.status === 'SUBMITTED' ? 'success' : 'warning'}>{data.attempt.status}</Badge>
                <p className="text-sm font-bold text-navy-900">{data.attempt.score ?? '—'}{totalMarks ? ` / ${totalMarks}` : ''}</p>
                {data.attempt.integrity_outcome && <Badge variant="warning">{data.attempt.integrity_outcome}</Badge>}
              </CardContent>
            </Card>
            {data.items.map((item) => (
              <Card key={item.question?.id || item.position}>
                <CardHeader>
                  <CardTitle className="text-base">Q{item.position} · {item.question?.type || 'Question'}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-navy-800">
                  {item.question?.statement_tex && <Math>{item.question.statement_tex}</Math>}
                  <p>Student answer: {item.response?.answer == null ? 'Unattempted' : JSON.stringify(item.response.answer)}</p>
                  <p>Correct: {item.response?.is_correct == null ? '—' : item.response.is_correct ? 'Yes' : 'No'} · Marks: {item.response?.awarded_marks ?? '—'}</p>
                  {item.question?.answer_json && <p>Key: {JSON.stringify(item.question.answer_json)}</p>}
                  {item.question?.solution_tex && <Math display>{item.question.solution_tex}</Math>}
                </CardContent>
              </Card>
            ))}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
