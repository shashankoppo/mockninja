import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { SlidersHorizontal } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import {
  AI_DIFFICULTIES,
  AI_KINDS,
  AI_POLICY_QUERY_KEY,
  AI_TYPES,
  DEFAULT_AI_POLICY,
  coerceAiPolicyQuery,
  type AiDifficulty,
  type AiGenerationPolicy,
  type AiKind,
  type AiType,
} from '@/lib/ai-generation-policy';
import { useAiGenerationPolicy } from '@/lib/use-ai-generation-policy';

const inputClass =
  'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white focus:border-govt-500 focus:outline-none';

function toggleItem<T extends string>(list: T[], item: T) {
  return list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
}

export function AiGenerationPolicyCard() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AiGenerationPolicy>(DEFAULT_AI_POLICY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: saved, isLoading, isError, refetch } = useAiGenerationPolicy();
  const savedSafe = coerceAiPolicyQuery(saved);

  useEffect(() => {
    setForm({ ...DEFAULT_AI_POLICY, ...coerceAiPolicyQuery(saved).policy });
  }, [saved]);

  const setNumber = (field: keyof AiGenerationPolicy, value: string) => {
    setForm((current) => ({ ...current, [field]: Number(value) }));
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    const { error: saveError } = await supabase.rpc('admin_save_ai_generation_policy', { p_settings: form });
    if (saveError) {
      const message = saveError.message || '';
      const missingRpc = /function|does not exist|not find|schema cache/i.test(message);
      if (!missingRpc) {
        setSaving(false);
        setError(message);
        return;
      }
      const { error: upsertError } = await supabase.from('platform_settings').upsert({
        key: 'AI_GENERATION_POLICY',
        value: form,
        updated_at: new Date().toISOString(),
      });
      setSaving(false);
      if (upsertError) {
        setError('Generation rules could not be saved. Apply the latest database migration, then try again.');
        return;
      }
      toast.success('AI generation rules saved');
      queryClient.invalidateQueries({ queryKey: AI_POLICY_QUERY_KEY });
      return;
    }
    setSaving(false);
    toast.success('AI generation rules saved');
    queryClient.invalidateQueries({ queryKey: AI_POLICY_QUERY_KEY });
  };

  const safeForm = form ?? DEFAULT_AI_POLICY;

  return (
    <Card id="ai-generation-rules">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <SlidersHorizontal className="h-4 w-4" aria-hidden /> Generation rules
        </CardTitle>
        <CardDescription>
          These limits are enforced on the server. Monthly AI DPP counts are set on each{' '}
          <Link to="/admin/subscriptions" className="font-semibold text-govt-700 underline">plan</Link>.
          {savedSafe.updatedAt ? ` Last saved ${new Date(savedSafe.updatedAt).toLocaleString('en-IN')}.` : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {isLoading && <Skeleton className="h-28 w-full" />}
        {isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-amber-800">
              Stored rules could not be loaded. Editing uses safe defaults until the database is updated.
            </p>
            <button className="text-sm font-medium text-govt-600 underline" onClick={() => refetch()}>Try again</button>
          </div>
        )}
        {!isLoading && (
          <>
            {!savedSafe.rowPresent && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                No saved policy row yet. Saving here creates one. Redeploy so migrations apply if student quotas or the audit RPC are still missing.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex items-start gap-2 text-sm text-navy-800">
                <input className="mt-1" type="checkbox" checked={safeForm.admin_studio_enabled} onChange={(e) => setForm((f) => ({ ...(f ?? DEFAULT_AI_POLICY), admin_studio_enabled: e.target.checked }))} />
                <span>Admin AI studio is on. Staff can generate drafts from Generate.</span>
              </label>
              <label className="flex items-start gap-2 text-sm text-navy-800">
                <input className="mt-1" type="checkbox" checked={safeForm.student_ai_dpp_enabled} onChange={(e) => setForm((f) => ({ ...(f ?? DEFAULT_AI_POLICY), student_ai_dpp_enabled: e.target.checked }))} />
                <span>Students can generate AI DPPs. Those stay private to the student.</span>
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="space-y-1 text-sm text-navy-700">Student questions, max
                <input type="number" min={1} max={20} value={safeForm.student_max_questions} onChange={(e) => setNumber('student_max_questions', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Student questions, min
                <input type="number" min={1} max={20} value={safeForm.student_min_questions} onChange={(e) => setNumber('student_min_questions', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Student chapters, max
                <input type="number" min={1} max={8} value={safeForm.student_max_chapters} onChange={(e) => setNumber('student_max_chapters', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Minutes per student question
                <input type="number" min={1} max={15} value={safeForm.student_minutes_per_question} onChange={(e) => setNumber('student_minutes_per_question', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Shortest student DPP (minutes)
                <input type="number" min={5} max={180} value={safeForm.student_min_duration_min} onChange={(e) => setNumber('student_min_duration_min', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Admin questions, max
                <input type="number" min={1} max={30} value={safeForm.admin_max_questions} onChange={(e) => setNumber('admin_max_questions', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Questions-only, max
                <input type="number" min={1} max={30} value={safeForm.admin_questions_only_max} onChange={(e) => setNumber('admin_questions_only_max', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Admin chapters, max
                <input type="number" min={1} max={12} value={safeForm.admin_max_chapters} onChange={(e) => setNumber('admin_max_chapters', e.target.value)} className={inputClass} />
              </label>
              <label className="space-y-1 text-sm text-navy-700">Longest admin test (minutes)
                <input type="number" min={15} max={360} value={safeForm.admin_max_duration_min} onChange={(e) => setNumber('admin_max_duration_min', e.target.value)} className={inputClass} />
              </label>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-navy-800">Test kinds admins can build</legend>
              <div className="flex flex-wrap gap-3">
                {AI_KINDS.map((kind) => (
                  <label key={kind} className="flex items-center gap-2 text-sm text-navy-700">
                    <input type="checkbox" checked={safeForm.enabled_kinds.includes(kind)} onChange={() => setForm((f) => ({ ...(f ?? DEFAULT_AI_POLICY), enabled_kinds: toggleItem<AiKind>((f ?? DEFAULT_AI_POLICY).enabled_kinds, kind) }))} />
                    {kind}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-navy-800">Question types</legend>
              <div className="flex flex-wrap gap-3">
                {AI_TYPES.map((type) => (
                  <label key={type} className="flex items-center gap-2 text-sm text-navy-700">
                    <input type="checkbox" checked={safeForm.enabled_types.includes(type)} onChange={() => setForm((f) => ({ ...(f ?? DEFAULT_AI_POLICY), enabled_types: toggleItem<AiType>((f ?? DEFAULT_AI_POLICY).enabled_types, type) }))} />
                    {type === 'MCQ' ? 'Single choice' : type === 'NUMERICAL' ? 'Numerical' : 'Mixed'}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-navy-800">Difficulties</legend>
              <div className="flex flex-wrap gap-3">
                {AI_DIFFICULTIES.map((level) => (
                  <label key={level} className="flex items-center gap-2 text-sm text-navy-700">
                    <input type="checkbox" checked={safeForm.enabled_difficulties.includes(level)} onChange={() => setForm((f) => ({ ...(f ?? DEFAULT_AI_POLICY), enabled_difficulties: toggleItem<AiDifficulty>((f ?? DEFAULT_AI_POLICY).enabled_difficulties, level) }))} />
                    {level[0] + level.slice(1).toLowerCase()}
                  </label>
                ))}
              </div>
            </fieldset>

            <p className="text-sm text-navy-600">
              Student questions stay private and in review, so they never enter the public bank. Prefer saving after the latest migration so each change is audited.
            </p>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <Button variant="primary" onClick={handleSave} loading={saving} disabled={saving}>
              Save generation rules
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
