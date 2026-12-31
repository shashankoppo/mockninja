import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, FileText, Search, Sparkles } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { DEFAULT_AI_POLICY, coerceAiPolicyQuery, type AiDifficulty, type AiKind, type AiType } from '@/lib/ai-generation-policy';
import { useAiGenerationPolicy } from '@/lib/use-ai-generation-policy';
import { isLegacyGeminiModelId, useAdminAiRuntime } from '@/lib/use-admin-ai-runtime';
import { firstRelation } from '@/lib/nested';

interface ChapterOption {
  id: number;
  name: string;
  subject: { name: string } | null;
}

interface GenerateResult {
  job_id: string;
  status: 'SUCCEEDED' | 'FAILED';
  mode: 'questions' | 'dpp' | 'mock_test';
  created: number;
  skipped: number;
  mock_test_id?: string | null;
  message: string;
  error?: string;
}

type GenMode = 'questions' | 'mock_test';
type TestKind = AiKind;
type QuestionType = AiType;

const fieldClass = 'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white focus:border-govt-500 focus:outline-none';

const KINDS: { value: TestKind; hint: string; duration: number; count: number }[] = [
  { value: 'DPP', hint: 'Short daily set from the chapters you pick.', duration: 30, count: 10 },
  { value: 'Chapter Test', hint: 'One chapter, exam style.', duration: 45, count: 10 },
  { value: 'Subject Test', hint: 'Several chapters from one subject.', duration: 90, count: 12 },
  { value: 'Full Syllabus', hint: 'Chapters across subjects. Up to four chapters per run.', duration: 180, count: 15 },
  { value: 'PYQ', hint: 'Previous-year style questions for the chosen chapters.', duration: 180, count: 10 },
];

export function AiGenerateForm() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<GenMode>('mock_test');
  const [kind, setKind] = useState<TestKind>('DPP');
  const [chapterIds, setChapterIds] = useState<number[]>([]);
  const [chapterQuery, setChapterQuery] = useState('');
  const [type, setType] = useState<QuestionType>('MIXED');
  const [difficulty, setDifficulty] = useState<'EASY' | 'MEDIUM' | 'HARD'>('MEDIUM');
  const [count, setCount] = useState(10);
  const [title, setTitle] = useState('');
  const [durationMin, setDurationMin] = useState(30);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [createdCount, setCreatedCount] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const { data: policyQuery } = useAiGenerationPolicy();
  const policy = { ...DEFAULT_AI_POLICY, ...coerceAiPolicyQuery(policyQuery).policy };
  const { data: runtime, isError: runtimeError } = useAdminAiRuntime();

  const { data: chapters, isError: chaptersError } = useQuery({
    queryKey: ['admin-ai-chapters'],
    queryFn: async () => {
      const { data, error: fetchError } = await supabase
        .from('chapters')
        .select('id, name, subject:subject_id(name)')
        .order('subject_id')
        .order('ordinal');
      if (fetchError) throw fetchError;
      return (data ?? []).map((row) => ({
        id: row.id as number,
        name: row.name as string,
        subject: firstRelation(row.subject as { name: string } | { name: string }[] | null),
      }));
    },
  });

  const kinds = KINDS.filter((item) => (policy.enabled_kinds ?? []).includes(item.value));
  const maxChapters = mode === 'questions' || kind === 'Chapter Test' ? 1 : (policy.admin_max_chapters ?? 4);
  const maxCount = mode === 'questions' ? (policy.admin_questions_only_max ?? 10) : (policy.admin_max_questions ?? 15);
  const ready = Boolean(runtime?.ready_provider && runtime.ready_model && !isLegacyGeminiModelId(runtime.ready_model));
  const studioOn = Boolean(policy?.admin_studio_enabled);

  useEffect(() => {
    if (!submitting) return;
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [submitting]);

  useEffect(() => {
    if (kinds.length > 0 && !kinds.some((item) => item.value === kind)) {
      const next = kinds[0];
      setKind(next.value);
      setDurationMin(Math.min(policy.admin_max_duration_min, next.duration));
      setCount(Math.min(maxCount, next.count));
    }
  }, [kinds, kind, maxCount, policy.admin_max_duration_min]);

  const grouped = useMemo(() => {
    const needle = chapterQuery.trim().toLowerCase();
    const map = new Map<string, ChapterOption[]>();
    for (const chapter of chapters ?? []) {
      const subject = chapter.subject?.name ?? 'Other';
      if (needle && !chapter.name.toLowerCase().includes(needle) && !subject.toLowerCase().includes(needle)) continue;
      map.set(subject, [...(map.get(subject) ?? []), chapter]);
    }
    return Array.from(map.entries());
  }, [chapters, chapterQuery]);

  const selectedChapters = (chapters ?? []).filter((chapter) => chapterIds.includes(chapter.id));
  const suggestedTitle = selectedChapters.length > 0
    ? `${kind} — ${selectedChapters.map((chapter) => chapter.name).slice(0, 2).join(', ')}`
    : '';

  const chooseKind = (next: TestKind) => {
    const preset = KINDS.find((item) => item.value === next)!;
    setKind(next);
    setDurationMin(Math.min(policy.admin_max_duration_min, preset.duration));
    setCount(Math.min(mode === 'questions' ? policy.admin_questions_only_max : policy.admin_max_questions, preset.count));
    setChapterIds((current) => current.slice(0, next === 'Chapter Test' ? 1 : policy.admin_max_chapters));
    setError(null);
    setDraftId(null);
    setCreatedCount(null);
  };

  const toggleChapter = (id: number) => {
    setError(null);
    setDraftId(null);
    setCreatedCount(null);
    setChapterIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (maxChapters === 1) return [id];
      if (current.length >= maxChapters) return current;
      return [...current, id];
    });
  };

  const handleGenerate = async () => {
    if (!ready) {
      setError('The server cannot generate yet. Open Provider and confirm LiteLLM is ready.');
      return;
    }
    if (chapterIds.length === 0) {
      setError(maxChapters === 1 ? 'Choose a chapter.' : 'Choose at least one chapter.');
      return;
    }
    const paperTitle = title.trim() || suggestedTitle;
    if (mode === 'mock_test' && !paperTitle) {
      setError('Choose chapters so the draft can be titled.');
      return;
    }
    if (mode === 'mock_test' && !title.trim()) setTitle(paperTitle);
    setSubmitting(true);
    setError(null);
    setDraftId(null);
    setCreatedCount(null);
    const payload: Record<string, unknown> = {
      mode: mode === 'questions' ? 'questions' : kind === 'DPP' ? 'dpp' : 'mock_test',
      category: mode === 'questions' ? 'Chapter Test' : kind,
      chapter_ids: chapterIds,
      type: mode === 'questions' && type === 'MIXED' ? 'MCQ' : type,
      difficulty,
      count: Math.min(maxCount, Math.max(1, count)),
    };
    if (mode === 'mock_test') {
      payload.title = paperTitle;
      payload.duration_min = durationMin;
    }
    const { data, error: invokeError } = await supabase.functions.invoke<GenerateResult>('generate-ai-questions', {
      body: payload,
    });
    setSubmitting(false);
    queryClient.invalidateQueries({ queryKey: ['admin-ai-jobs'] });
    queryClient.invalidateQueries({ queryKey: ['ai-usage-ledger'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-ops-stats'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-review-badge'] });
    queryClient.invalidateQueries({ queryKey: ['admin-queue'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-review-queue'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-draft-tests'] });
    queryClient.invalidateQueries({ queryKey: ['mock-tests'] });

    let serverMessage = data?.error || data?.message;
    const context = invokeError && typeof invokeError === 'object' && 'context' in invokeError
      ? (invokeError as { context?: { json?: () => Promise<{ error?: string }> } }).context
      : undefined;
    if (!serverMessage && context?.json) {
      try {
        const body = await context.json();
        serverMessage = body?.error;
      } catch {
        serverMessage = undefined;
      }
    }
    if (invokeError || !data || data.status !== 'SUCCEEDED' || typeof data.created !== 'number') {
      setError(serverMessage || 'Generation did not finish. Check Jobs, then try again.');
      return;
    }
    toast.success(data.message);
    setDraftId(data.mock_test_id ?? null);
    setCreatedCount(data.created);
    window.setTimeout(() => {
      document.getElementById('ai-review-queue')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4" aria-hidden /> Generate a draft
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <ol className="grid gap-2 text-sm sm:grid-cols-4">
          {[
            ['1', 'What to make'],
            ['2', 'Chapters'],
            ['3', 'Difficulty and count'],
            ['4', 'Generate, then review'],
          ].map(([num, label]) => (
            <li key={num} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-navy-200">
              <span className="font-semibold text-white">{num}.</span> {label}
            </li>
          ))}
        </ol>

        {!studioOn && (
          <p className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
            AI studio is turned off. Open Rules and turn Admin AI studio on.
          </p>
        )}
        {runtimeError && (
          <p className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
            Could not check LiteLLM from this page. You can still try Generate. If it fails, open Provider.
          </p>
        )}
        {runtime && !runtime.ready_provider && (
          <p className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-sm text-red-100">
            LiteLLM is not ready on the server. Set LITELLM_BASE_URL in Coolify, then redeploy. Secrets are not entered on this page.
          </p>
        )}
        {ready && (
          <p className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">
            Ready with LiteLLM · {runtime?.ready_model}. Students never see a draft until you review it.
          </p>
        )}
        {runtime?.ready_provider && runtime.ready_model && isLegacyGeminiModelId(runtime.ready_model) && (
          <p className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
            The saved model is still a leftover Gemini id. Open Provider, choose a LiteLLM model, and save before generating.
          </p>
        )}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-white">1. What do you want to make?</h3>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { setMode('mock_test'); setError(null); }} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${mode === 'mock_test' ? 'bg-govt-600 text-white' : 'bg-white/10 text-navy-200'}`}>
              <ClipboardList className="h-4 w-4" aria-hidden /> A practice test
            </button>
            <button type="button" onClick={() => { setMode('questions'); setError(null); setDraftId(null); }} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${mode === 'questions' ? 'bg-govt-600 text-white' : 'bg-white/10 text-navy-200'}`}>
              <FileText className="h-4 w-4" aria-hidden /> Questions only
            </button>
          </div>
          <p className="text-sm text-navy-400">
            {mode === 'questions'
              ? 'Questions land in the review queue. Publish each one before it can enter a public test.'
              : 'The test is saved as a draft. Review its questions on this page, then publish the test below.'}
          </p>
          {mode === 'mock_test' && (
            <div className="flex flex-wrap gap-2">
              {kinds.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => chooseKind(item.value)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ${kind === item.value ? 'bg-govt-500 text-white' : 'bg-white/10 text-navy-200'}`}
                >
                  {item.value}
                </button>
              ))}
            </div>
          )}
          {mode === 'mock_test' && <p className="text-sm text-navy-400">{KINDS.find((item) => item.value === kind)?.hint}</p>}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">2. Choose chapters ({chapterIds.length}/{maxChapters})</h3>
            {chapterIds.length > 0 && (
              <button type="button" className="text-xs font-semibold text-govt-300 underline" onClick={() => setChapterIds([])}>
                Clear selection
              </button>
            )}
          </div>
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-500" aria-hidden />
            <input
              type="search"
              value={chapterQuery}
              onChange={(event) => setChapterQuery(event.target.value)}
              placeholder="Search chapters or subjects"
              className={`${fieldClass} pl-9`}
            />
          </label>
          {selectedChapters.length > 0 && (
            <p className="text-xs text-navy-300">
              Selected: {selectedChapters.map((chapter) => chapter.name).join(', ')}
            </p>
          )}
          {chaptersError && <p className="text-sm text-red-300">Chapters could not be loaded. Open Topics and try again.</p>}
          {chapters && chapters.length === 0 && (
            <p className="text-sm text-amber-200">
              No chapters yet. Add them in <Link to="/admin/topics" className="font-semibold underline">Topics</Link> first.
            </p>
          )}
          <div className="max-h-64 space-y-3 overflow-y-auto rounded-xl border border-white/10 p-3">
            {grouped.length === 0 && (chapters?.length ?? 0) > 0 && (
              <p className="text-sm text-navy-400">No chapter matches that search.</p>
            )}
            {grouped.map(([subject, list]) => (
              <div key={subject}>
                <p className="mb-1 text-xs font-bold uppercase tracking-wide text-navy-400">{subject}</p>
                <div className="flex flex-wrap gap-2">
                  {list.map((chapter) => {
                    const on = chapterIds.includes(chapter.id);
                    return (
                      <button
                        key={chapter.id}
                        type="button"
                        onClick={() => toggleChapter(chapter.id)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${on ? 'bg-govt-600 text-white' : 'bg-white/5 text-navy-200'}`}
                      >
                        {chapter.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-white">3. Set the paper</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1 text-sm text-navy-200">
              Type
              <select value={mode === 'questions' && type === 'MIXED' ? 'MCQ' : type} onChange={(e) => setType(e.target.value as QuestionType)} className={fieldClass}>
                {(policy.enabled_types.filter((item) => mode === 'mock_test' || item !== 'MIXED').length > 0
                  ? policy.enabled_types.filter((item) => mode === 'mock_test' || item !== 'MIXED')
                  : ['MCQ' as const]).map((item) => (
                  <option key={item} value={item}>{item === 'MCQ' ? 'Single choice' : item === 'NUMERICAL' ? 'Numerical' : 'Mixed'}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm text-navy-200">
              Difficulty
              <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as AiDifficulty)} className={fieldClass}>
                {policy.enabled_difficulties.map((item) => (
                  <option key={item} value={item}>{item[0] + item.slice(1).toLowerCase()}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm text-navy-200">
              How many (1 to {maxCount})
              <input type="number" min={1} max={maxCount} value={count} onChange={(e) => setCount(Math.min(maxCount, Math.max(1, Number(e.target.value) || 1)))} className={fieldClass} />
            </label>
            {mode === 'mock_test' && (
              <>
                <label className="space-y-1 text-sm text-navy-200">
                  Duration (minutes)
                  <input type="number" min={5} max={policy.admin_max_duration_min} value={durationMin} onChange={(e) => setDurationMin(Math.min(policy.admin_max_duration_min, Math.max(5, Number(e.target.value) || 30)))} className={fieldClass} />
                </label>
                <label className="space-y-1 text-sm text-navy-200 sm:col-span-2">
                  Title
                  <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={suggestedTitle || (kind === 'DPP' ? 'DPP — Rotational motion' : `${kind} — Kinematics`)} className={fieldClass} />
                  {!title.trim() && suggestedTitle && <span className="block text-xs text-navy-400">Leave blank to use “{suggestedTitle}”.</span>}
                </label>
              </>
            )}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-white">4. Generate, then review</h3>
          {submitting && (
            <div className="space-y-2">
              <p className="text-sm text-navy-300">
                {elapsed < 10 ? 'Starting the LiteLLM job.' : elapsed < 50 ? 'Writing questions. This can take up to a couple of minutes.' : 'Still generating. Keep this page open.'}
              </p>
              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-govt-400 transition-all" style={{ width: `${Math.min(92, 8 + elapsed)}%` }} />
              </div>
              <p className="text-xs text-navy-500">{elapsed}s · waiting for the full JSON result</p>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          {createdCount !== null && (
            <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-3 py-3 text-sm text-emerald-100">
              <p className="font-semibold">{createdCount} question{createdCount === 1 ? '' : 's'} saved as drafts.</p>
              <p className="mt-1">
                Next: review the questions below, then publish the draft test
                {draftId ? ' when every linked question is published.' : '.'}
              </p>
            </div>
          )}
          <Button
            variant="primary"
            onClick={handleGenerate}
            loading={submitting}
            disabled={submitting || !studioOn || kinds.length === 0}
          >
            {mode === 'questions' ? 'Generate questions' : `Create ${kind}`}
          </Button>
        </section>
      </CardContent>
    </Card>
  );
}
