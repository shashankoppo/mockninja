const FEATURE_REWRITES: Record<string, string> = {
  'doubt support': 'AI DPP practice',
  'ai-powered doubt solver': 'Higher AI DPP monthly quota',
};

export function displayPlanFeatures(features: string[] | null | undefined): string[] {
  return (features || []).map((feat) => FEATURE_REWRITES[feat.trim().toLowerCase()] || feat);
}
