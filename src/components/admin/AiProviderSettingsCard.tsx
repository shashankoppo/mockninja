import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Settings2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { isLegacyGeminiModelId, recommendGatewayModel, useAdminAiRuntime } from '@/lib/use-admin-ai-runtime';

type ProviderName = 'gemini' | 'openai' | 'litellm';

interface ProviderSettings {
  provider: ProviderName;
  model: string;
  input_paise_per_million: number;
  output_paise_per_million: number;
}

const DEFAULTS: ProviderSettings = {
  provider: 'litellm',
  model: 'gpt-4o-mini',
  input_paise_per_million: 2500,
  output_paise_per_million: 21000,
};

const fieldClass =
  'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white focus:border-govt-500 focus:outline-none';

function asWholePaise(value: unknown, fallback: number): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return fallback;
  return Math.round(amount);
}

function parseSettings(value: unknown): ProviderSettings {
  const v = (value ?? {}) as Partial<ProviderSettings>;
  const savedModel = typeof v.model === 'string' && v.model.trim() ? v.model.trim() : DEFAULTS.model;
  return {
    provider: 'litellm',
    model: isLegacyGeminiModelId(savedModel) ? DEFAULTS.model : savedModel,
    input_paise_per_million: asWholePaise(v.input_paise_per_million, DEFAULTS.input_paise_per_million),
    output_paise_per_million: asWholePaise(v.output_paise_per_million, DEFAULTS.output_paise_per_million),
  };
}

export function AiProviderSettingsCard() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ProviderSettings>(DEFAULTS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customModel, setCustomModel] = useState(false);
  const { data: runtime } = useAdminAiRuntime();

  const { data: saved, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin-ai-provider-settings'],
    queryFn: async () => {
      const { data, error: fetchError } = await supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'AI_PROVIDER_SETTINGS')
        .maybeSingle();
      if (fetchError) throw fetchError;
      return parseSettings(data?.value);
    },
  });

  useEffect(() => {
    if (!saved) return;
    const nextModel = runtime?.ready_model && !isLegacyGeminiModelId(runtime.ready_model)
      ? runtime.ready_model
      : saved.model;
    setForm({ ...saved, provider: 'litellm', model: nextModel });
  }, [saved, runtime?.ready_model]);

  const models = useMemo(() => runtime?.available_models ?? [], [runtime?.available_models]);
  const recommended = runtime?.recommended_model || recommendGatewayModel(models, form.model);
  const modelInList = models.includes(form.model);

  useEffect(() => {
    if (models.length > 0 && saved && !models.includes(saved.model)) setCustomModel(true);
  }, [models, saved]);

  const sortedModels = useMemo(
    () => [...models].sort((a, b) => a.localeCompare(b)),
    [models],
  );

  const handleSave = async () => {
    const model = form.model.trim();
    if (!model) {
      setError('Choose or type a model id from your LiteLLM gateway.');
      return;
    }
    const inputPrice = asWholePaise(form.input_paise_per_million, -1);
    const outputPrice = asWholePaise(form.output_paise_per_million, -1);
    if (inputPrice < 0 || outputPrice < 0) {
      setError('Prices must be whole numbers of paise, zero or more.');
      return;
    }
    if (isLegacyGeminiModelId(model)) {
      setError('That is a leftover Gemini model id. Choose a LiteLLM gateway model such as gpt-4o-mini.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: saveError } = await supabase
      .from('platform_settings')
      .upsert({
        key: 'AI_PROVIDER_SETTINGS',
        value: { ...form, provider: 'litellm', model, input_paise_per_million: inputPrice, output_paise_per_million: outputPrice },
        updated_at: new Date().toISOString(),
      });
    setSaving(false);
    if (saveError) {
      setError('Settings could not be saved. Try again.');
      return;
    }
    toast.success('LiteLLM model settings saved');
    queryClient.invalidateQueries({ queryKey: ['admin-ai-provider-settings'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-runtime'] });
  };

  return (
    <Card id="ai-provider-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Settings2 className="h-4 w-4" aria-hidden /> LiteLLM model
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-navy-300">
          This site generates through LiteLLM. Vendor keys stay on the LiteLLM server. Mock Ninja only needs
          {' '}<code className="rounded bg-white/10 px-1">LITELLM_BASE_URL</code> and, if the proxy asks for it,
          {' '}<code className="rounded bg-white/10 px-1">LITELLM_API_KEY</code> in Coolify. That key must be a LiteLLM virtual key starting with <code className="rounded bg-white/10 px-1">sk-</code>.
        </p>
        {runtime?.ready_provider && runtime.ready_model && !isLegacyGeminiModelId(runtime.ready_model) ? (
          <p className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">
            Server is ready with LiteLLM · {runtime.ready_model}.
          </p>
        ) : runtime?.ready_provider ? (
          <p className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
            LiteLLM is configured, but the saved model is still a leftover Gemini id. Choose a gateway model below and save.
          </p>
        ) : runtime ? (
          <p className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-sm text-red-100">
            LiteLLM is not ready. Add the gateway URL in Coolify, then redeploy. Do not paste keys on this page.
          </p>
        ) : null}

        {isLoading && <Skeleton className="h-24 w-full" />}
        {isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-red-300">Provider settings could not be loaded.</p>
            <button className="text-sm font-medium text-govt-300 underline" onClick={() => refetch()}>Try again</button>
          </div>
        )}
        {saved && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-sm text-navy-200 sm:col-span-2">
                Model
                {sortedModels.length > 0 && !customModel ? (
                  <select
                    value={modelInList ? form.model : ''}
                    onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
                    className={fieldClass}
                  >
                    {!modelInList && <option value="">Choose a gateway model</option>}
                    {sortedModels.map((model) => (
                      <option key={model} value={model}>
                        {model}{model === recommended ? ' · recommended' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={form.model}
                    onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
                    className={fieldClass}
                    placeholder="LiteLLM model id, for example gpt-4o or claude-3-5-sonnet"
                  />
                )}
                <span className="block text-xs text-navy-400">
                  {sortedModels.length > 0
                    ? `${sortedModels.length} model${sortedModels.length === 1 ? '' : 's'} reported by the gateway.`
                    : runtime?.models_error
                      ? `Gateway model list could not be loaded: ${runtime.models_error}. Type the exact LiteLLM model id.`
                      : 'The gateway model list is not available yet. Type the exact LiteLLM model id, for example gpt-4o-mini.'}
                </span>
              </label>
              <label className="space-y-1 text-sm text-navy-200">
                Input price (paise per million tokens)
                <input
                  type="number"
                  min={0}
                  value={form.input_paise_per_million}
                  onChange={(e) => setForm((f) => ({ ...f, input_paise_per_million: Number(e.target.value) }))}
                  className={fieldClass}
                />
              </label>
              <label className="space-y-1 text-sm text-navy-200">
                Output price (paise per million tokens)
                <input
                  type="number"
                  min={0}
                  value={form.output_paise_per_million}
                  onChange={(e) => setForm((f) => ({ ...f, output_paise_per_million: Number(e.target.value) }))}
                  className={fieldClass}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {recommended && recommended !== form.model && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setCustomModel(false);
                    setForm((f) => ({ ...f, model: recommended }));
                  }}
                >
                  Use recommended: {recommended}
                </Button>
              )}
              {sortedModels.length > 0 && (
                <Button variant="ghost" onClick={() => setCustomModel((value) => !value)}>
                  {customModel ? 'Pick from gateway list' : 'Type a custom model id'}
                </Button>
              )}
            </div>
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            <Button variant="primary" onClick={handleSave} loading={saving} disabled={saving}>
              Save model settings
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
