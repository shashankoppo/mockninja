import { supabase } from '@/lib/supabase';
import { isMissingSchemaError } from '@/lib/schema-fallback';

export async function fetchHasEliteAccess(userId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('has_active_elite_plan', { p_user: userId });
  if (!error) return Boolean(data);
  if (!isMissingSchemaError(error)) throw error;
  const { data: rows, error: subError } = await supabase
    .from('user_subscriptions')
    .select('expires_at, plan:plan_id(slug, price_inr)')
    .eq('user_id', userId)
    .eq('status', 'ACTIVE');
  if (subError) throw subError;
  const now = Date.now();
  return (rows || []).some((row) => {
    const plan = Array.isArray(row.plan) ? row.plan[0] : row.plan;
    const slug = String((plan as { slug?: string } | null)?.slug || '');
    const price = Number((plan as { price_inr?: number } | null)?.price_inr ?? 0);
    const expires = row.expires_at ? new Date(row.expires_at).getTime() : null;
    return (slug === 'elite' || price >= 999) && (expires == null || expires > now);
  });
}
