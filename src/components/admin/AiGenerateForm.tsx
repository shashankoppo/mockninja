import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, FileText, ClipboardList } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { DEFAULT_AI_POLICY, coerceAiPolicyQuery, type AiDifficulty, type AiKind, type AiType } from '@/lib/ai-generation-policy';
import { useAiGenerationPolicy } from '@/lib/use-ai-generation-policy';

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
  const [type, setType] = useState<QuestionType>('MIXED');
  const [difficulty, setDifficulty] = useState<'EASY' | 'MEDIUM' | 'HARD'>('MEDIUM');
  const [count, setCount] = useState(10);
  const [title, setTitle] = useState('');
  const [durationMin, setDurationMin] = useState(30);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);

  const { data: policyQuery } = useAiGenerationPolicy();
  const policy = { ...DEFAULT_AI_POLICY, ...coerceAiPolicyQuery(policyQuery).policy };

  const { data: chapters } = useQuery({
    queryKey: ['admin-ai-chapters'],
    queryFn: async () => {
      const { data, error: fetchError } = await supabase
        .from('chapters')
        .select('id, name, subject:subject_id(name)')
        .order('subject_id')
        .order('ordinal');
      if (fetchError) throw fetchError;
      return (data ?? []) as unknown as ChapterOption[];
    },
  });

  const kinds = KINDS.filter((item) => (policy.enabled_kinds ?? []).includes(item.value));
  const maxChapters = mode === 'questions' || kind === 'Chapter Test' ? 1 : (policy.admin_max_chapters ?? 4);
  const maxCount = mode === 'questions' ? (policy.admin_questions_only_max ?? 10) : (policy.admin_max_questions ?? 15);

  useEffect(() => {
    if (kinds.length > 0 && !kinds.some((item) => item.value === kind)) {
      const next = kinds[0];
      setKind(next.value);
      setDurationMin(Math.min(policy.admin_max_duration_min, next.duration));
      setCount(Math.min(maxCount, next.count));
    }
  }, [kinds, kind, maxCount, policy.admin_max_duration_min]);

  const grouped = useMemo(() => {
    const map = new Map<string, ChapterOption[]>();
    for (const chapter of chapters ?? []) {
      const key = chapter.subject?.name ?? 'Other';
      map.set(key, [...(map.get(key) ?? []), chapter]);
    }
    return Array.from(map.entries());
  }, [chapters]);

  const chooseKind = (next: TestKind) => {
    const preset = KINDS.find((item) => item.value === next)!;
    setKind(next);
    setDurationMin(Math.min(policy.admin_max_duration_min, preset.duration));
    setCount(Math.min(mode === 'questions' ? policy.admin_questions_only_max : policy.admin_max_questions, preset.count));
    setChapterIds((current) => current.slice(0, next === 'Chapter Test' ? 1 : policy.admin_max_chapters));
    setError(null);
    setDraftId(null);
  };

  const toggleChapter = (id: number) => {
    setError(null);
    setDraftId(null);
    setChapterIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (maxChapters === 1) return [id];
      if (current.length >= maxChapters) return current;
      return [...current, id];
    });
  };

  const handleGenerate = async () => {
    if (chapterIds.length === 0) {
      setError(maxChapters === 1 ? 'Choose a chapter.' : 'Choose at least one chapter.');
      return;
    }
    if (mode === 'mock_test' && !title.trim()) {
      setError('Enter a title.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setDraftId(null);
    const payload: Record<string, unknown> = {
      mode: mode === 'questions' ? 'questions' : kind === 'DPP' ? 'dpp' : 'mock_test',
      category: mode === 'questions' ? 'Chapter Test' : kind,
      chapter_ids: chapterIds,
      type: mode === 'questions' && type === 'MIXED' ? 'MCQ' : type,
      difficulty,
      count: Math.min(maxCount, Math.max(1, count)),
    };
    if (mode === 'mock_test') {
      payload.title = title.trim();
      payload.duration_min = durationMin;
    }
    const { data, error: invokeError } = await supabase.functions.invoke<GenerateResult>('generate-ai-questions', {
      body: payload,
    });
    setSubmitting(false);
    queryClient.invalidateQueries({ queryKey: ['admin-ai-jobs'] });
    queryClient.invalidateQueries({ queryKey: ['ai-usage-ledger'] });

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
      setError(serverMessage || 'Generation did not finish. Check the jobs below, then try again.');
      return;
    }
    toast.success(data.message);
    setDraftId(data.mock_test_id ?? null);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4" aria-hidden /> AI Studio
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { setMode('mock_test'); setError(null); }} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${mode === 'mock_test' ? 'bg-govt-600 text-white' : 'bg-white/10 text-navy-200'}`}>
            <ClipboardList className="h-4 w-4" aria-hidden /> Build a test
          </button>
          <button type="button" onClick={() => { setMode('questions'); setError(null); setDraftId(null); }} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${mode === 'questions' ? 'bg-govt-600 text-white' : 'bg-white/10 text-navy-200'}`}>
            <FileText className="h-4 w-4" aria-hidden /> Questions only
          </button>
        </div>

        <p className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
          {mode === 'questions'
            ? 'New questions stay in review with licence OWNED. Students cannot see them until you publish each one.'
            : 'The test is saved as a draft. Publish its questions first, then publish the test from Mock tests.'}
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

        <div className="space-y-2">
          <p className="text-sm text-navy-200">Chapters ({chapterIds.length}/{maxChapters})</p>
          <div className="max-h-56 space-y-3 overflow-y-auto rounded-xl border border-white/10 p-3">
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
        </div>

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
                <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'DPP' ? 'DPP — Rotational motion' : `${kind} — Kinematics`} className={fieldClass} />
              </label>
            </>
          )}
        </div>

        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        {draftId && (
          <p className="text-sm text-emerald-200">
            Draft saved. <Link to="/admin/questions?status=REVIEW&source=AI_GENERATED" className="font-semibold underline">Review the questions</Link>, then <Link to="/admin/mocks" className="font-semibold underline">publish the test</Link>.
          </p>
        )}
        {!draftId && mode === 'questions' && (
          <p className="text-sm text-navy-400">
            After generation, open the <Link to="/admin/questions?status=REVIEW&source=AI_GENERATED" className="font-semibold text-govt-300 underline">review queue</Link>.
          </p>
        )}
        {!policy?.admin_studio_enabled && <p className="text-sm text-amber-200">AI studio is turned off in generation rules.</p>}
        <Button variant="primary" onClick={handleGenerate} loading={submitting} disabled={submitting || !policy?.admin_studio_enabled || kinds.length === 0}>
          {mode === 'questions' ? 'Generate questions' : `Create ${kind}`}
        </Button>
      </CardContent>
    </Card>
  );
}
