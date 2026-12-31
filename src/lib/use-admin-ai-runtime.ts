import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

export interface AdminAiRuntime {
  selected_provider: string;
  selected_model: string;
  configured: { gemini: boolean; openai: boolean; litellm: boolean };
  ready_provider: string | null;
  ready_model: string | null;
  available_models?: string[];
  recommended_model?: string | null;
  models_error?: string | null;
}

export function isLegacyGeminiModelId(model: string): boolean {
  const value = model.trim().toLowerCase();
  return value.startsWith('gemini-') || value.startsWith('gemini/') || value.startsWith('models/gemini');
}

export const ADMIN_AI_RUNTIME_KEY = ['admin-ai-runtime'] as const;

export function useAdminAiRuntime() {
  return useQuery({
    queryKey: ADMIN_AI_RUNTIME_KEY,
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Sign in required');
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/generate-ai-questions`, {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
        },
      });
      if (!res.ok) throw new Error('AI runtime status is unavailable');
      return await res.json() as AdminAiRuntime;
    },
    retry: false,
    staleTime: 30_000,
  });
}

export function rankGatewayModel(id: string): number {
  const value = id.toLowerCase();
  if (/(embed|whisper|tts|transcri|moderation|rerank|dall-e|image|audio|realtime)/.test(value)) return -100;
  let score = 20;
  if (/(opus|gpt-5|o3-pro|o1-pro)/.test(value)) score = 100;
  else if (/(grok-4|xai\/grok)/.test(value)) score = 95;
  else if (/(gpt-4\.1(?!-mini)|sonnet-4|claude-4|grok-3)/.test(value)) score = 90;
  else if (/(gpt-4o(?!-mini)|sonnet)/.test(value)) score = 80;
  else if (/(gpt-4\.1-mini|o4-mini|o3-mini)/.test(value)) score = 60;
  else if (/(gpt-4o-mini|haiku|mini)/.test(value)) score = 40;
  if (isLegacyGeminiModelId(value) || value.includes('gemini')) score -= 50;
  return score;
}

export function recommendGatewayModel(models: string[], current?: string): string | null {
  const usable = models.filter((id) => rankGatewayModel(id) >= 0);
  const preferred = usable.filter((id) => !isLegacyGeminiModelId(id) && !id.toLowerCase().includes('gemini'));
  const pool = preferred.length > 0 ? preferred : usable;
  if (pool.length === 0) {
    const fallback = current?.trim();
    return fallback && !isLegacyGeminiModelId(fallback) ? fallback : 'gpt-4o-mini';
  }
  return [...pool].sort((a, b) => rankGatewayModel(b) - rankGatewayModel(a) || a.localeCompare(b))[0] ?? null;
}
