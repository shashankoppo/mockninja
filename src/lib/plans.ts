export function isFreePlan(plan: { slug?: string | null; price_inr?: number | null } | null | undefined): boolean {
  if (!plan) return false;
  return plan.slug === 'free' || plan.price_inr === 0;
}
