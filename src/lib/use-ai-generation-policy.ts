import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import {
  AI_POLICY_QUERY_KEY,
  DEFAULT_AI_POLICY,
  parseAiGenerationPolicy,
  type AiPolicyQueryResult,
} from '@/lib/ai-generation-policy';

export function useAiGenerationPolicy() {
  return useQuery({
    queryKey: AI_POLICY_QUERY_KEY,
    queryFn: async (): Promise<AiPolicyQueryResult> => {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('value, updated_at')
        .eq('key', 'AI_GENERATION_POLICY')
        .maybeSingle();
      if (error) throw error;
      return {
        policy: parseAiGenerationPolicy(data?.value),
        updatedAt: data?.updated_at as string | undefined,
        rowPresent: Boolean(data),
      };
    },
    placeholderData: {
      policy: DEFAULT_AI_POLICY,
      rowPresent: false,
    },
  });
}
