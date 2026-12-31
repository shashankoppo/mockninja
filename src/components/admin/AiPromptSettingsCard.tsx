import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NotebookPen } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

const MAX_PROMPT_CHARS = 1200;
const QUERY_KEY = ['admin-ai-prompt-settings'] as const;

const fieldClass =
  'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white focus:border-govt-500 focus:outline-none';

interface PromptSettings {
  student_instructions: string;
  admin_instructions: string;
}

function parsePromptSettings(value: unknown): PromptSettings {
  const raw = (value ?? {}) as Partial<PromptSettings>;
  return {
    student_instructions: typeof raw.student_instructions === 'string' ? raw.student_instructions.slice(0, MAX_PROMPT_CHARS) : '',
    admin_instructions: typeof raw.admin_instructions === 'string' ? raw.admin_instructions.slice(0, MAX_PROMPT_CHARS) : '',
  };
}

export function AiPromptSettingsCard() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PromptSettings>({ student_instructions: '', admin_instructions: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: saved, isLoading, isError, refetch } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const { data, error: fetchError } = await supabase
        .from('platform_settings')
        .select('value, updated_at')
        .eq('key', 'AI_PROMPT_SETTINGS')
        .maybeSingle();
      if (fetchError) throw fetchError;
      return {
        settings: parsePromptSettings(data?.value),
        updatedAt: data?.updated_at as string | undefined,
        rowPresent: Boolean(data),
      };
    },
  });

  useEffect(() => {
    if (saved) setForm(saved.settings);
  }, [saved]);

  const handleSave = async () => {
    const payload = {
      student_instructions: form.student_instructions.trim().slice(0, MAX_PROMPT_CHARS),
      admin_instructions: form.admin_instructions.trim().slice(0, MAX_PROMPT_CHARS),
    };
    setSaving(true);
    setError(null);
    const { error: saveError } = await supabase.rpc('admin_save_ai_prompt_settings', { p_settings: payload });
    if (saveError) {
      const message = saveError.message || '';
      const missingRpc = /function|does not exist|not find|schema cache/i.test(message);
      if (!missingRpc) {
        setSaving(false);
        setError('Prompt notes could not be saved. Try again.');
        return;
      }
      const { error: upsertError } = await supabase.from('platform_settings').upsert({
        key: 'AI_PROMPT_SETTINGS',
        value: payload,
        updated_at: new Date().toISOString(),
      });
      setSaving(false);
      if (upsertError) {
        setError('Prompt notes could not be saved. Apply the latest database migration, then try again.');
        return;
      }
      toast.success('AI prompt notes saved');
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      return;
    }
    setSaving(false);
    toast.success('AI prompt notes saved');
    queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  };

  return (
    <Card id="ai-prompt-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <NotebookPen className="h-4 w-4" aria-hidden /> Prompt notes
        </CardTitle>
        <CardDescription>
          Optional extra instructions added to every generation. Keep them short. Students never see this text.
          {saved?.updatedAt ? ` Last saved ${new Date(saved.updatedAt).toLocaleString('en-IN')}.` : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <Skeleton className="h-28 w-full" />}
        {isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-red-300">Prompt notes could not be loaded.</p>
            <button className="text-sm font-medium text-govt-300 underline" onClick={() => refetch()}>Try again</button>
          </div>
        )}
        {!isLoading && (
          <>
            {!saved?.rowPresent && (
              <p className="rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-100">
                No saved prompt row yet. Saving here creates one after the latest migration is applied.
              </p>
            )}
            <label className="block space-y-1 text-sm text-navy-200">
              Student AI practice notes
              <textarea
                value={form.student_instructions}
                maxLength={MAX_PROMPT_CHARS}
                rows={4}
                onChange={(e) => setForm((current) => ({ ...current, student_instructions: e.target.value }))}
                className={fieldClass}
                placeholder="Example: Prefer NCERT wording. Avoid calculator-only shortcuts."
              />
              <span className="block text-xs text-navy-400">{form.student_instructions.length}/{MAX_PROMPT_CHARS}</span>
            </label>
            <label className="block space-y-1 text-sm text-navy-200">
              Admin studio notes
              <textarea
                value={form.admin_instructions}
                maxLength={MAX_PROMPT_CHARS}
                rows={4}
                onChange={(e) => setForm((current) => ({ ...current, admin_instructions: e.target.value }))}
                className={fieldClass}
                placeholder="Example: Match the current classroom pace. Keep numerical answers integers where possible."
              />
              <span className="block text-xs text-navy-400">{form.admin_instructions.length}/{MAX_PROMPT_CHARS}</span>
            </label>
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            <Button variant="primary" onClick={() => void handleSave()} loading={saving} disabled={saving}>
              Save prompt notes
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
