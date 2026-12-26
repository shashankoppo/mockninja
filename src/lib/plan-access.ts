import { supabase } from '@/lib/supabase';

export async function fetchHasEliteAccess(userId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('has_active_elite_plan', { p_user: userId });
  if (error) throw error;
  return Boolean(data);
}
