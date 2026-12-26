const FEATURE_REWRITES: Record<string, string> = {
  'doubt support': 'AI DPP practice',
  'ai-powered doubt solver': 'Higher AI DPP monthly quota',
};

export function displayPlanFeatures(features: string[] | null | undefined): string[] {
  const rewritten = (features || []).map((feat) => FEATURE_REWRITES[feat.trim().toLowerCase()] || feat);
  if (!rewritten.some((feat) => feat.toLowerCase().includes('question-bank'))) {
    return ['Unlimited question-bank DPPs', ...rewritten];
  }
  return rewritten;
}
