import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, X } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Math } from '@/components/Math';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { toast } from '@/lib/toast';

interface ReviewQuestion {
  id: string;
  statement_tex: string;
  solution_tex: string | null;
  type: string;
  difficulty: string;
  licence: string | null;
  options_json: { id: string; text: string }[] | null;
  answer_json: { option?: string; value?: number } | null;
  ai_validation_json: { private?: boolean } | null;
  chapter: { name: string } | { name: string }[] | null;
}

function chapterName(chapter: ReviewQuestion['chapter']) {
  if (!chapter) return 'Chapter';
  return Array.isArray(chapter) ? chapter[0]?.name || 'Chapter' : chapter.name;
}

export function AiReviewQueue() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data: questions = [], isLoading, error, refetch } = useQuery({
    queryKey: ['admin-ai-review-queue'],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from('questions')
        .select('id, statement_tex, solution_tex, type, difficulty, licence, options_json, answer_json, ai_validation_json, chapter:chapter_id(name)')
        .eq('source', 'AI_GENERATED')
        .eq('review_status', 'REVIEW')
        .order('created_at', { ascending: false })
        .limit(150);
      if (queryError) throw queryError;
      return ((data || []) as unknown as ReviewQuestion[]).filter((question) => question.ai_validation_json?.private !== true);
    },
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-ai-review-queue'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-review-badge'] });
    queryClient.invalidateQueries({ queryKey: ['admin-queue'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-ops-stats'] });
  };

  const saveLicence = async (question: ReviewQuestion, licence: string) => {
    setBusyId(question.id);
    const { error: licenceError } = await supabase
      .from('questions')
      .update({ licence })
      .eq('id', question.id);
    setBusyId(null);
    if (licenceError) {
      toast.error(licenceError.message);
      return;
    }
    toast.success('Licence updated');
    refresh();
  };

  const publish = async (question: ReviewQuestion) => {
    if (!question.licence || question.licence === 'UNKNOWN') {
      toast.error('Set a licence before publishing this question.');
      return;
    }
    setBusyId(question.id);
    const { error: publishError } = await supabase
      .from('questions')
      .update({ review_status: 'PUBLISHED', reviewed_by: user?.id })
      .eq('id', question.id);
    setBusyId(null);
    if (publishError) {
      toast.error(publishError.message);
      return;
    }
    toast.success('Question published');
    refresh();
  };

  const reject = async (id: string) => {
    setBusyId(id);
    const { error: rejectError } = await supabase
      .from('questions')
      .update({ review_status: 'REJECTED', reviewed_by: user?.id })
      .eq('id', id);
    setBusyId(null);
    if (rejectError) {
      toast.error(rejectError.message);
      return;
    }
    toast.success('Question rejected');
    refresh();
  };

  const publishAll = async () => {
    const ids = questions.filter((question) => question.licence !== 'UNKNOWN').map((question) => question.id);
    if (ids.length === 0) {
      toast.error('No review questions are ready to publish.');
      return;
    }
    setBusyId('all');
    const { error: publishError } = await supabase
      .from('questions')
      .update({ review_status: 'PUBLISHED', reviewed_by: user?.id })
      .in('id', ids);
    setBusyId(null);
    if (publishError) {
      toast.error(publishError.message);
      return;
    }
    toast.success(`${ids.length} questions published`);
    refresh();
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Review AI drafts</CardTitle>
          <p className="mt-1 text-sm text-navy-400">Read each question, then publish or reject it. Private student AI sets stay out of this public review list.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()}>Refresh</Button>
          <Button variant="primary" size="sm" onClick={publishAll} disabled={questions.length === 0 || busyId === 'all'}>
            Publish visible
          </Button>
          <Link to="/admin/questions?status=REVIEW&source=AI_GENERATED" className="inline-flex h-9 items-center rounded-lg border border-white/10 px-3 text-xs font-semibold text-navy-100 hover:bg-white/10">
            Open full queue
          </Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <Skeleton className="h-32 w-full" />}
        {error && <p className="text-sm text-red-300">{(error as Error).message}</p>}
        {!isLoading && questions.length === 0 && (
          <p className="text-sm text-navy-400">No AI questions are waiting for review.</p>
        )}
        {questions.map((question) => {
          const open = openId === question.id;
          return (
            <div key={question.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-navy-400">{chapterName(question.chapter)} · {question.type} · {question.difficulty}</p>
                  <div className="mt-1 text-sm text-white"><Math>{question.statement_tex}</Math></div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <select
                    value={question.licence || 'UNKNOWN'}
                    onChange={(e) => void saveLicence(question, e.target.value)}
                    disabled={busyId === question.id}
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-xs text-white"
                    aria-label="Question licence"
                  >
                    <option value="UNKNOWN">Unknown</option>
                    <option value="OWNED">Owned</option>
                    <option value="LICENSED">Licensed</option>
                    <option value="PUBLIC_DOMAIN">Public domain</option>
                  </select>
                  <button type="button" className="rounded-lg p-2 text-navy-300 hover:bg-white/10" onClick={() => setOpenId(open ? null : question.id)} title="Preview">
                    <Eye className="h-4 w-4" />
                  </button>
                  <button type="button" className="rounded-lg p-2 text-emerald-300 hover:bg-emerald-500/10" onClick={() => publish(question)} disabled={busyId === question.id} title="Publish">
                    <Check className="h-4 w-4" />
                  </button>
                  <button type="button" className="rounded-lg p-2 text-red-300 hover:bg-red-500/10" onClick={() => reject(question.id)} disabled={busyId === question.id} title="Reject">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {open && (
                <div className="mt-3 space-y-2 border-t border-white/10 pt-3 text-sm text-navy-200">
                  {question.type === 'MCQ' && question.options_json && (
                    <div className="flex flex-wrap gap-2">
                      {question.options_json.map((option) => (
                        <span key={option.id} className={`rounded-lg border px-2 py-1 text-xs ${question.answer_json?.option === option.id ? 'border-emerald-400/40 text-emerald-200' : 'border-white/10'}`}>
                          {option.id.toUpperCase()}. {option.text}
                        </span>
                      ))}
                    </div>
                  )}
                  {question.type === 'NUMERICAL' && (
                    <p>Answer: {question.answer_json?.value ?? '—'}</p>
                  )}
                  {question.solution_tex && <div><Math display>{question.solution_tex}</Math></div>}
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
