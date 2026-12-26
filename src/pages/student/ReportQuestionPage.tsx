import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, FileWarning, Send } from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { StudentLayout } from '@/layouts/StudentLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/auth';
import { fetchStudentReviewQuestions } from '@/lib/student-review';

interface ReportLocationState {
  questionNumber?: number;
  statement?: string;
  mockTitle?: string;
}

const reasons = [
  { value: 'INCORRECT', label: 'Incorrect answer or solution' },
  { value: 'AMBIGUOUS', label: 'Ambiguous or unclear wording' },
  { value: 'TYPO', label: 'Typo or formatting problem' },
  { value: 'IMAGE', label: 'Missing or incorrect image' },
  { value: 'OTHER', label: 'Something else' },
] as const;

type ReportReason = typeof reasons[number]['value'];

interface PickableQuestion {
  questionId: string;
  attemptId: string | null;
  mockTestId: string | null;
  label: string;
}

export function ReportQuestionPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const context = (location.state as ReportLocationState | null) || {};
  const attemptId = searchParams.get('attemptId');
  const questionId = searchParams.get('questionId');
  const mockTestId = searchParams.get('mockTestId');
  const [reason, setReason] = useState<ReportReason>('INCORRECT');
  const [details, setDetails] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const { data: pickable = [], isLoading: picking } = useQuery({
    queryKey: ['report-question-picker', user?.id],
    enabled: !!user && !questionId,
    queryFn: async (): Promise<PickableQuestion[]> => {
      if (!user) return [];
      const [{ data: bookmarks }, { data: attempts }] = await Promise.all([
        supabase.from('question_bookmarks').select('question_id').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
        supabase.from('attempts').select('id, mock_test_id').eq('user_id', user.id).eq('status', 'SUBMITTED').order('submitted_at', { ascending: false }).limit(8),
      ]);
      const attemptIds = (attempts || []).map((row) => row.id);
      const { data: responses } = attemptIds.length
        ? await supabase.from('responses').select('question_id, attempt_id').in('attempt_id', attemptIds).limit(40)
        : { data: [] as { question_id: string; attempt_id: string }[] };
      const ids = [
        ...(bookmarks || []).map((row) => row.question_id),
        ...(responses || []).map((row) => row.question_id),
      ];
      const questions = await fetchStudentReviewQuestions(ids);
      const attemptById = new Map((attempts || []).map((row) => [row.id, row.mock_test_id]));
      const seen = new Set<string>();
      const rows: PickableQuestion[] = [];
      for (const row of responses || []) {
        if (seen.has(row.question_id)) continue;
        seen.add(row.question_id);
        const question = questions.get(row.question_id);
        rows.push({
          questionId: row.question_id,
          attemptId: row.attempt_id,
          mockTestId: attemptById.get(row.attempt_id) ?? null,
          label: question?.statement_tex?.slice(0, 140) || `Question ${row.question_id.slice(0, 8)}`,
        });
      }
      for (const row of bookmarks || []) {
        if (seen.has(row.question_id)) continue;
        seen.add(row.question_id);
        const question = questions.get(row.question_id);
        rows.push({
          questionId: row.question_id,
          attemptId: null,
          mockTestId: null,
          label: question?.statement_tex?.slice(0, 140) || `Saved question ${row.question_id.slice(0, 8)}`,
        });
      }
      return rows;
    },
  });

  const selectedLabel = useMemo(() => pickable.find((row) => row.questionId === questionId)?.label, [pickable, questionId]);

  const { data: myReports = [] } = useQuery({
    queryKey: ['my-question-reports', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('question_reports')
        .select('id, reason, details, status, admin_note, created_at, question_id')
        .eq('user_id', user!.id)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      return data || [];
    },
  });

  const backToExam = () => {
    if (attemptId) navigate(`/exam/${attemptId}`);
    else navigate(-1);
  };

  const chooseQuestion = (row: PickableQuestion) => {
    const next = new URLSearchParams();
    next.set('questionId', row.questionId);
    if (row.attemptId) next.set('attemptId', row.attemptId);
    if (row.mockTestId) next.set('mockTestId', row.mockTestId);
    setSearchParams(next);
  };

  const submitReport = async () => {
    if (!questionId || details.trim().length < 10) return;
    setSaving(true);
    const { error } = await supabase.from('question_reports').insert({
      question_id: questionId,
      attempt_id: attemptId || null,
      mock_test_id: mockTestId || null,
      reason,
      details: details.trim(),
    });
    setSaving(false);
    if (error) {
      toast.error('This question may already have a report for this attempt. Please check your reports or try another question.');
      return;
    }
    setSubmitted(true);
    toast.success('Thanks. Your report has been sent to the review team.');
    void queryClient.invalidateQueries({ queryKey: ['my-question-reports', user?.id] });
  };

  return (
    <StudentLayout>
      <div className="mx-auto max-w-2xl space-y-4 sm:space-y-6">
        <button onClick={backToExam} className="flex items-center gap-2 text-sm font-medium text-navy-300 transition-colors hover:text-white">
          <ArrowLeft className="h-4 w-4" /> Back
        </button>

        <div>
          <p className="text-sm font-semibold uppercase tracking-[.16em] text-govt-300">Question feedback</p>
          <h1 className="mt-2 text-2xl font-bold text-white">Report a question</h1>
          <p className="mt-1 text-sm text-navy-300">Tell us what needs checking. Your feedback helps keep every mock accurate and fair.</p>
        </div>

        {submitted ? (
          <Card className="border-emerald-400/30 bg-emerald-500/10">
            <CardContent className="flex flex-col items-center p-8 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-300" />
              <h2 className="mt-4 text-xl font-bold text-white">Report received</h2>
              <p className="mt-2 max-w-md text-sm text-emerald-100/80">Our review team will check the question. You can return to your mock now.</p>
              <Button className="mt-6" variant="primary" onClick={backToExam}>Return</Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
                  <FileWarning className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-lg text-white">{context.questionNumber ? `Question ${context.questionNumber}` : 'Question feedback'}</CardTitle>
                  <CardDescription>{context.mockTitle || selectedLabel || 'Pick a question you have already seen'}</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {(context.statement || selectedLabel) && (
                <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-navy-400">Question statement</p>
                  <p className="text-sm leading-6 text-navy-100">{context.statement || selectedLabel}</p>
                </div>
              )}

              {!questionId && (
                <div className="space-y-3">
                  <p className="text-sm text-navy-200">Choose a submitted or saved question to report.</p>
                  {picking ? <Skeleton className="h-32 w-full" /> : pickable.length === 0 ? (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      Submit a mock or save a question first, then come back to report it.
                    </div>
                  ) : (
                    <div className="max-h-64 space-y-2 overflow-y-auto">
                      {pickable.map((row) => (
                        <button
                          key={row.questionId}
                          type="button"
                          onClick={() => chooseQuestion(row)}
                          className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-left text-sm text-navy-100 hover:border-govt-400"
                        >
                          {row.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <label className="block text-sm font-medium text-navy-100">
                What is wrong?
                <select value={reason} onChange={(event) => setReason(event.target.value as ReportReason)} className="mt-2 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 text-sm text-white focus:border-govt-400 focus:outline-none">
                  {reasons.map((item) => <option key={item.value} value={item.value} className="bg-navy-900">{item.label}</option>)}
                </select>
              </label>

              <label className="block text-sm font-medium text-navy-100">
                Explain the issue
                <textarea value={details} onChange={(event) => setDetails(event.target.value)} rows={6} maxLength={2000} placeholder="Please describe the issue clearly so our review team can reproduce it…" className="mt-2 w-full resize-y rounded-lg border border-white/15 bg-white/5 px-3 py-3 text-sm leading-6 text-white placeholder:text-navy-500 focus:border-govt-400 focus:outline-none" />
                <span className="mt-1 block text-right text-xs text-navy-500">{details.length}/2000</span>
              </label>

              <div className="flex items-start gap-2 rounded-lg bg-white/5 p-3 text-xs leading-5 text-navy-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                Please report factual issues only. Your report is linked to the question you pick.
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="ghost" onClick={backToExam}>Cancel</Button>
                <Button variant="primary" onClick={submitReport} disabled={!questionId || details.trim().length < 10 || saving}>
                  <Send className="h-4 w-4" /> {saving ? 'Sending…' : 'Send report'}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
        {myReports.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg text-white">Your reports</CardTitle>
              <CardDescription>Status and review notes from the team appear here after a report is checked.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {myReports.map((report) => (
                <div key={report.id} className="rounded-lg border border-white/10 bg-white/5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-navy-200">{report.reason.replace('_', ' ')}</p>
                    <p className="text-xs text-navy-400">{report.status.replace('_', ' ')}</p>
                  </div>
                  <p className="mt-1 text-sm text-navy-100">{report.details}</p>
                  {report.admin_note && <p className="mt-2 text-sm text-emerald-200">Review note: {report.admin_note}</p>}
                  <p className="mt-1 text-[11px] text-navy-500">{new Date(report.created_at).toLocaleString()}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </StudentLayout>
  );
}
