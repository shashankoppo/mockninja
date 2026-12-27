const FEATURE_REWRITES: Record<string, string> = {
  'doubt support': 'AI DPP practice',
  'ai-powered doubt solver': 'Higher AI DPP monthly quota',
  'early access to new features': '',
  'unlimited mock tests': 'Premium mock tests',
  '1 mock tests': 'Published free mock tests',
  '1 mock test': 'Published free mock tests',
  '3 mock tests': 'Published free mock tests',
};

export function displayPlanFeatures(features: string[] | null | undefined): string[] {
  return (features || [])
    .map((feat) => FEATURE_REWRITES[feat.trim().toLowerCase()] ?? feat)
    .filter((feat) => feat.trim().length > 0);
}

export function bankDppAllowanceLabel(quota: number | null | undefined): string {
  if (quota == null) return 'Unlimited question-bank DPPs';
  return `${quota} question-bank DPPs each month`;
}
