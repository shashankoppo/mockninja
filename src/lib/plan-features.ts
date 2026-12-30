const FEATURE_REWRITES: Record<string, string> = {
  'doubt support': 'AI DPP practice',
  'ai-powered doubt solver': 'Higher AI DPP monthly quota',
  'early access to new features': '',
  'unlimited mock tests': 'Premium mock tests when published',
  '1 mock tests': 'Published free mock tests',
  '1 mock test': 'Published free mock tests',
  '3 mock tests': 'Published free mock tests',
  'access to free mock tests': 'Published free mock tests',
  'all mock tests included': 'Premium mock tests when published',
  'daily target mock': 'Daily practice set',
  'mastery belt tracking': 'Chapter mastery tracking',
  'basic performance tracking': 'Chapter mastery tracking',
  'chapter-wise practice': 'Chapter practice within the monthly DPP allowance',
  'premium mock tests': 'Premium mock tests when published',
  'previous-year paper downloads': 'Previous-year paper downloads when papers are published',
};

const QUOTA_LINE = /(\d+\s+ai(?:-generated)? dpps?)|question-bank dpps|unlimited question-bank/i;

export function displayPlanFeatures(features: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  return (features || [])
    .map((feat) => FEATURE_REWRITES[feat.trim().toLowerCase()] ?? feat)
    .filter((feat) => feat.trim().length > 0 && !QUOTA_LINE.test(feat))
    .filter((feat) => {
      const key = feat.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function bankDppAllowanceLabel(quota: number | null | undefined): string {
  if (quota == null) return 'Unlimited question-bank DPPs';
  return `${quota} question-bank DPPs each month`;
}

export function fallbackBankQuota(slug: string, priceInr: number): number | null {
  if (priceInr <= 0 || slug === 'free') return 5;
  if (slug === 'pro') return 30;
  if (slug === 'elite') return null;
  return 20;
}
