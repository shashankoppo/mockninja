export const AI_KINDS = ['DPP', 'Chapter Test', 'Subject Test', 'Full Syllabus', 'PYQ'] as const;
export const AI_TYPES = ['MCQ', 'NUMERICAL', 'MIXED'] as const;
export const AI_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;

export type AiKind = (typeof AI_KINDS)[number];
export type AiType = (typeof AI_TYPES)[number];
export type AiDifficulty = (typeof AI_DIFFICULTIES)[number];

export interface AiGenerationPolicy {
  admin_studio_enabled: boolean;
  student_ai_dpp_enabled: boolean;
  student_max_questions: number;
  student_min_questions: number;
  student_max_chapters: number;
  student_minutes_per_question: number;
  student_min_duration_min: number;
  admin_max_questions: number;
  admin_questions_only_max: number;
  admin_max_chapters: number;
  admin_max_duration_min: number;
  enabled_kinds: AiKind[];
  enabled_types: AiType[];
  enabled_difficulties: AiDifficulty[];
}

export interface StudentAiLimits {
  enabled: boolean;
  max_questions: number;
  min_questions: number;
  max_chapters: number;
  minutes_per_question: number;
  min_duration_min: number;
  types: AiType[];
  difficulties: AiDifficulty[];
}

export const DEFAULT_AI_POLICY: AiGenerationPolicy = {
  admin_studio_enabled: true,
  student_ai_dpp_enabled: true,
  student_max_questions: 10,
  student_min_questions: 5,
  student_max_chapters: 3,
  student_minutes_per_question: 2,
  student_min_duration_min: 15,
  admin_max_questions: 15,
  admin_questions_only_max: 10,
  admin_max_chapters: 4,
  admin_max_duration_min: 300,
  enabled_kinds: [...AI_KINDS],
  enabled_types: [...AI_TYPES],
  enabled_difficulties: [...AI_DIFFICULTIES],
};

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function pickList<T extends string>(value: unknown, allowed: readonly T[], fallback: readonly T[]): T[] {
  if (!Array.isArray(value)) return [...fallback];
  const picked = value.filter((item): item is T => typeof item === 'string' && allowed.includes(item as T));
  return picked.length > 0 ? picked : [...fallback];
}

export function parseAiGenerationPolicy(value: unknown): AiGenerationPolicy {
  const raw = (value ?? {}) as Partial<AiGenerationPolicy>;
  const studentMax = clampInt(raw.student_max_questions, 1, 20, DEFAULT_AI_POLICY.student_max_questions);
  const adminMax = clampInt(raw.admin_max_questions, 1, 30, DEFAULT_AI_POLICY.admin_max_questions);
  return {
    admin_studio_enabled: raw.admin_studio_enabled !== false,
    student_ai_dpp_enabled: raw.student_ai_dpp_enabled !== false,
    student_max_questions: studentMax,
    student_min_questions: clampInt(raw.student_min_questions, 1, studentMax, Math.min(DEFAULT_AI_POLICY.student_min_questions, studentMax)),
    student_max_chapters: clampInt(raw.student_max_chapters, 1, 8, DEFAULT_AI_POLICY.student_max_chapters),
    student_minutes_per_question: clampInt(raw.student_minutes_per_question, 1, 15, DEFAULT_AI_POLICY.student_minutes_per_question),
    student_min_duration_min: clampInt(raw.student_min_duration_min, 5, 180, DEFAULT_AI_POLICY.student_min_duration_min),
    admin_max_questions: adminMax,
    admin_questions_only_max: clampInt(raw.admin_questions_only_max, 1, adminMax, Math.min(DEFAULT_AI_POLICY.admin_questions_only_max, adminMax)),
    admin_max_chapters: clampInt(raw.admin_max_chapters, 1, 12, DEFAULT_AI_POLICY.admin_max_chapters),
    admin_max_duration_min: clampInt(raw.admin_max_duration_min, 15, 360, DEFAULT_AI_POLICY.admin_max_duration_min),
    enabled_kinds: pickList(raw.enabled_kinds, AI_KINDS, AI_KINDS),
    enabled_types: pickList(raw.enabled_types, AI_TYPES, AI_TYPES),
    enabled_difficulties: pickList(raw.enabled_difficulties, AI_DIFFICULTIES, AI_DIFFICULTIES),
  };
}

export function studentLimitsFromPolicy(policy: AiGenerationPolicy): StudentAiLimits {
  return {
    enabled: policy.student_ai_dpp_enabled,
    max_questions: policy.student_max_questions,
    min_questions: policy.student_min_questions,
    max_chapters: policy.student_max_chapters,
    minutes_per_question: policy.student_minutes_per_question,
    min_duration_min: policy.student_min_duration_min,
    types: policy.enabled_types,
    difficulties: policy.enabled_difficulties,
  };
}

export function parseStudentAiLimits(value: unknown): StudentAiLimits {
  return studentLimitsFromPolicy(parseAiGenerationPolicy({
    student_ai_dpp_enabled: (value as { enabled?: boolean } | null)?.enabled,
    student_max_questions: (value as { max_questions?: number } | null)?.max_questions,
    student_min_questions: (value as { min_questions?: number } | null)?.min_questions,
    student_max_chapters: (value as { max_chapters?: number } | null)?.max_chapters,
    student_minutes_per_question: (value as { minutes_per_question?: number } | null)?.minutes_per_question,
    student_min_duration_min: (value as { min_duration_min?: number } | null)?.min_duration_min,
    enabled_types: (value as { types?: unknown } | null)?.types,
    enabled_difficulties: (value as { difficulties?: unknown } | null)?.difficulties,
  }));
}

export function questionCountChoices(min: number, max: number) {
  const values = new Set<number>([min, max]);
  for (let n = Math.ceil(min / 5) * 5; n <= max; n += 5) values.add(n);
  return [...values].sort((a, b) => a - b);
}

export const AI_POLICY_QUERY_KEY = ['admin-ai-generation-policy', 'v2'] as const;

export type AiPolicyQueryResult = {
  policy: AiGenerationPolicy;
  updatedAt?: string;
  rowPresent: boolean;
};

/** Normalise any cached/query shape into a safe policy object. */
export function coerceAiPolicyQuery(data: unknown): AiPolicyQueryResult {
  if (!data || typeof data !== 'object') {
    return { policy: DEFAULT_AI_POLICY, rowPresent: false };
  }
  const record = data as Record<string, unknown>;
  if ('policy' in record) {
    return {
      policy: parseAiGenerationPolicy(record.policy),
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : undefined,
      rowPresent: record.rowPresent !== false,
    };
  }
  return {
    policy: parseAiGenerationPolicy(data),
    rowPresent: true,
  };
}
