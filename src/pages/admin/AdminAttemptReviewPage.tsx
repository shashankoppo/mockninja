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
import { humanizeStatus } from '@/components/admin/AdminUi';
import { StudentLink } from '@/components/admin/AdminData';

interface ResponseRow {
  question_id: string;
  answer: unknown;
  is_correct: boolean | null;
  awarded_marks: number | null;
  time_spent_sec: number | null;
}

function formatAnswer(answer: unknown) {
  if (answer == null) return 'Unattempted';
  if (typeof answer === 'string' || typeof answer === 'number' || typeof answer === 'boolean') return String(answer);
  try {
    return JSON.stringify(answer);
  } catch {
    return 'Stored answer could not be displayed.';
  }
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
  const answered = data?.items.filter((item) => item.response?.answer != null).length ?? 0;
  const correct = data?.items.filter((item) => item.response?.is_correct === true).length ?? 0;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-navy-900">Attempt review</h1>
            <p className="text-sm text-navy-500">Read-only view of the student paper, answers, and recorded marks. Staff cannot regrade from this page.</p>
          </div>
          <div className="flex flex-wrap gap-3 text-sm font-semibold">
            <Link to="/admin/attempts" className="text-govt-700 underline">Back to attempts</Link>
            {data?.attempt.user_id && <Link to={`/admin/users/${data.attempt.user_id}`} className="text-govt-700 underline">Student profile</Link>}
            {attemptId && <Link to={`/admin/integrity?attempt=${attemptId}`} className="text-govt-700 underline">Integrity review</Link>}
            <Link to="/admin/proctoring" className="text-govt-700 underline">Proctoring</Link>
          </div>
        </div>
        {!attemptId ? (
          <ErrorState title="No attempt selected" description="Open an attempt from the attempts list to review the paper." action={<Link to="/admin/attempts" className="text-sm font-semibold text-govt-700 underline">Go to attempts</Link>} />
        ) : isError ? (
          <ErrorState title="Could not load this attempt" description={error instanceof Error ? error.message : 'The attempt could not be loaded. Try again.'} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
        ) : isLoading || !data ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <>
            <Card>
              <CardContent className="space-y-3 p-5">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-navy-900">{mockTitle || 'Mock test'}</p>
                    <p className="text-xs text-navy-500">
                      <StudentLink id={data.attempt.user_id} label={data.profile?.full_name || data.profile?.email} />
                    </p>
                  </div>
                  <Badge variant={data.attempt.status === 'SUBMITTED' ? 'success' : data.attempt.status === 'IN_PROGRESS' ? 'warning' : 'neutral'}>
                    {humanizeStatus(data.attempt.status)}
                  </Badge>
                  <p className="text-sm font-bold text-navy-900">{data.attempt.score ?? '—'}{totalMarks ? ` / ${totalMarks}` : ''}</p>
                  {data.attempt.integrity_outcome && <Badge variant="warning">{humanizeStatus(data.attempt.integrity_outcome)}</Badge>}
                </div>
                <dl className="grid gap-2 text-xs text-navy-500 sm:grid-cols-3">
                  <div><dt className="font-semibold text-navy-700">Started</dt><dd>{data.attempt.started_at ? new Date(data.attempt.started_at).toLocaleString('en-IN') : '—'}</dd></div>
                  <div><dt className="font-semibold text-navy-700">Submitted</dt><dd>{data.attempt.submitted_at ? new Date(data.attempt.submitted_at).toLocaleString('en-IN') : 'Not submitted'}</dd></div>
                  <div><dt className="font-semibold text-navy-700">Timer</dt><dd>{data.attempt.is_untimed ? 'Untimed' : data.attempt.duration_min ? `${data.attempt.duration_min} min` : 'Standard'}</dd></div>
                </dl>
                {data.attempt.status !== 'SUBMITTED' && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">This attempt is still {humanizeStatus(data.attempt.status).toLowerCase()}. Answers may be incomplete.</p>
                )}
                {data.attempt.integrity_note && (
                  <p className="text-xs text-navy-600">Integrity note: {data.attempt.integrity_note}</p>
                )}
                <p className="text-xs text-navy-500">{answered} answered · {correct} marked correct · {data.items.length} questions on the paper</p>
              </CardContent>
            </Card>
            {data.items.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center text-sm text-navy-500">
                  This mock has no linked questions, so there is nothing to review.
                </CardContent>
              </Card>
            ) : data.items.map((item) => (
              <Card key={item.question?.id || item.position}>
                <CardHeader>
                  <CardTitle className="text-base">Q{item.position} · {item.question?.type || 'Question'}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-navy-800">
                  {!item.question && <p className="text-amber-700">This question is missing from the bank.</p>}
                  {item.question?.statement_tex && <Math>{item.question.statement_tex}</Math>}
                  <p>Student answer: {formatAnswer(item.response?.answer)}</p>
                  <p>
                    Result: {item.response?.is_correct == null ? 'Not marked' : item.response.is_correct ? 'Correct' : 'Incorrect'}
                    {' · '}Marks: {item.response?.awarded_marks ?? '—'}
                    {item.response?.time_spent_sec != null ? ` · ${item.response.time_spent_sec}s` : ''}
                  </p>
                  {item.question?.answer_json != null && <p>Key: {formatAnswer(item.question.answer_json)}</p>}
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
