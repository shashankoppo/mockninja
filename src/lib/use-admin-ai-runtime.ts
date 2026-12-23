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
  if (/(opus|gpt-5|o3-pro|o1-pro)/.test(value)) return 100;
  if (/(gpt-4\.1(?!-mini)|sonnet-4|claude-4|gemini-2\.5-pro|gemini-3.*pro)/.test(value)) return 90;
  if (/(gpt-4o(?!-mini)|sonnet|gemini-2\.0-pro)/.test(value)) return 80;
  if (/(gpt-4\.1-mini|o4-mini|o3-mini|gemini-2\.5-flash)/.test(value)) return 60;
  if (/(gpt-4o-mini|haiku|flash-lite|mini|flash)/.test(value)) return 40;
  return 20;
}

export function recommendGatewayModel(models: string[], current?: string): string | null {
  const usable = models.filter((id) => rankGatewayModel(id) >= 0);
  if (usable.length === 0) return current?.trim() || null;
  return [...usable].sort((a, b) => rankGatewayModel(b) - rankGatewayModel(a) || a.localeCompare(b))[0] ?? null;
}
