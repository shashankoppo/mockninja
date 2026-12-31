import { createClient } from "npm:@supabase/supabase-js@2";
import {
  callProvider,
  chooseLiteLlmModel,
  configuredProviders,
  costPaise,
  DEFAULT_MODELS,
  isLegacyGeminiModelId,
  listLiteLlmModelsDetailed,
  missingProviderMessage,
  PROVIDER_NAMES,
  providerKeyName,
  recommendLiteLlmModel,
  resolveReadySettings,
  type ProviderName,
  type ProviderSettings,
} from "./providers.ts";
import { buildPrompt, isValidQuestion, itemType, normalizeQuestion, parsePromptSettings, type GeneratedQuestion } from "./prompt.ts";
import { corsHeadersFor } from "../_shared/cors.ts";

function isMissingRpc(error: { message?: string; code?: string } | null) {
  const message = error?.message || "";
  return error?.code === "PGRST202" || /could not find the function|schema cache/i.test(message);
}

async function resolveStudentGate(
  client: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>; from: (table: string) => any },
  userId: string,
): Promise<{ error?: string; message?: string | null }> {
  const { data, error } = await client.rpc("student_product_gate", { p_user: userId });
  if (!error) return { message: typeof data === "string" && data ? data : null };
  if (!isMissingRpc(error)) return { error: "Could not confirm account access. Try again." };
  const preferred = await client.from("profiles").select("role, status, birth_year, guardian_consent_at").eq("id", userId).maybeSingle();
  const profile = preferred.error
    ? (await client.from("profiles").select("role, birth_year, guardian_consent_at").eq("id", userId).maybeSingle()).data
    : preferred.data;
  if (!profile) return { error: "Your profile could not be found." };
  if (profile.status === "SUSPENDED") return { message: "Your account is suspended." };
  if (profile.role === "ADMIN") return { message: null };
  if (profile.birth_year == null) return { message: "Finish onboarding before using this feature." };
  const year = new Date().getFullYear();
  if (profile.birth_year > year || profile.birth_year < year - 90) return { message: "Enter a valid birth year before using this feature." };
  if (year - profile.birth_year < 18 && !profile.guardian_consent_at) {
    return { message: "A parent or guardian must approve this account first." };
  }
  return { message: null };
}

const DEFAULT_SETTINGS: ProviderSettings = {
  provider: "litellm",
  model: DEFAULT_MODELS.litellm,
  input_paise_per_million: 2500,
  output_paise_per_million: 21000,
};

type GenMode = "questions" | "dpp" | "mock_test";
const TEST_CATEGORIES = ["Full Syllabus", "Subject Test", "Chapter Test", "PYQ", "DPP"] as const;
type TestCategory = (typeof TEST_CATEGORIES)[number];
const QUESTION_TYPES = ["MCQ", "NUMERICAL", "MIXED"] as const;
const DIFFICULTIES = ["EASY", "MEDIUM", "HARD"] as const;

interface GenerationPolicy {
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
  enabled_kinds: TestCategory[];
  enabled_types: Array<(typeof QUESTION_TYPES)[number]>;
  enabled_difficulties: Array<(typeof DIFFICULTIES)[number]>;
}

const DEFAULT_POLICY: GenerationPolicy = {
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
  enabled_kinds: [...TEST_CATEGORIES],
  enabled_types: [...QUESTION_TYPES],
  enabled_difficulties: [...DIFFICULTIES],
};

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function pickList<T extends string>(value: unknown, allowed: readonly T[], fallback: readonly T[]): T[] {
  if (!Array.isArray(value)) return [...fallback];
  const picked = value.filter((item): item is T => typeof item === "string" && (allowed as readonly string[]).includes(item));
  return picked.length > 0 ? picked : [...fallback];
}

function parsePolicy(value: unknown): GenerationPolicy {
  const raw = (value ?? {}) as Record<string, unknown>;
  const studentMax = clampInt(raw.student_max_questions, 1, 20, DEFAULT_POLICY.student_max_questions);
  const adminMax = clampInt(raw.admin_max_questions, 1, 30, DEFAULT_POLICY.admin_max_questions);
  return {
    admin_studio_enabled: raw.admin_studio_enabled !== false,
    student_ai_dpp_enabled: raw.student_ai_dpp_enabled !== false,
    student_max_questions: studentMax,
    student_min_questions: clampInt(raw.student_min_questions, 1, studentMax, Math.min(DEFAULT_POLICY.student_min_questions, studentMax)),
    student_max_chapters: clampInt(raw.student_max_chapters, 1, 8, DEFAULT_POLICY.student_max_chapters),
    student_minutes_per_question: clampInt(raw.student_minutes_per_question, 1, 15, DEFAULT_POLICY.student_minutes_per_question),
    student_min_duration_min: clampInt(raw.student_min_duration_min, 5, 180, DEFAULT_POLICY.student_min_duration_min),
    admin_max_questions: adminMax,
    admin_questions_only_max: clampInt(raw.admin_questions_only_max, 1, adminMax, Math.min(DEFAULT_POLICY.admin_questions_only_max, adminMax)),
    admin_max_chapters: clampInt(raw.admin_max_chapters, 1, 12, DEFAULT_POLICY.admin_max_chapters),
    admin_max_duration_min: clampInt(raw.admin_max_duration_min, 15, 360, DEFAULT_POLICY.admin_max_duration_min),
    enabled_kinds: pickList(raw.enabled_kinds, TEST_CATEGORIES, TEST_CATEGORIES),
    enabled_types: pickList(raw.enabled_types, QUESTION_TYPES, QUESTION_TYPES),
    enabled_difficulties: pickList(raw.enabled_difficulties, DIFFICULTIES, DIFFICULTIES),
  };
}

function parseSettings(value: unknown): ProviderSettings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const provider = v.provider;
  if (typeof provider !== "string" || !PROVIDER_NAMES.includes(provider as ProviderName)) return null;
  if (typeof v.model !== "string" || v.model.trim().length === 0) return null;
  const inPrice = Number(v.input_paise_per_million);
  const outPrice = Number(v.output_paise_per_million);
  if (!Number.isFinite(inPrice) || !Number.isFinite(outPrice) || inPrice < 0 || outPrice < 0) return null;
  return {
    provider: provider as ProviderName,
    model: v.model.trim(),
    input_paise_per_million: Math.round(inPrice),
    output_paise_per_million: Math.round(outPrice),
  };
}

function parseAiText(text: string): unknown[] | null {
  const cleaned = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const candidates = [cleaned];
  const objectMatch = cleaned.match(/\{[\s\S]*\}/);
  const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
  if (objectMatch) candidates.push(objectMatch[0]);
  if (arrayMatch) candidates.push(arrayMatch[0]);
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        for (const key of ["questions", "items", "data"]) {
          if (Array.isArray(record[key])) return record[key] as unknown[];
        }
      }
    } catch {
      // try the next candidate
    }
  }
  return null;
}

async function studentDppAllowance(admin: ReturnType<typeof createClient>, userId: string) {
  const { data: sub } = await admin
    .from("user_subscriptions")
    .select("expires_at, plan:plan_id(name, ai_dpp_monthly_quota)")
    .eq("user_id", userId)
    .eq("status", "ACTIVE")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const rawPlan = sub?.plan as { name?: string; ai_dpp_monthly_quota?: number } | { name?: string; ai_dpp_monthly_quota?: number }[] | null;
  const plan = Array.isArray(rawPlan) ? rawPlan[0] : rawPlan;
  const expired = Boolean(sub?.expires_at && new Date(sub.expires_at).getTime() < Date.now());
  let quota = !expired && plan ? Number(plan.ai_dpp_monthly_quota ?? 0) : 0;
  let planName = !expired && plan?.name ? plan.name : "Free";
  if (!plan || expired) {
    const { data: freePlan } = await admin
      .from("subscription_plans")
      .select("name, ai_dpp_monthly_quota")
      .eq("slug", "free")
      .maybeSingle();
    quota = Number(freePlan?.ai_dpp_monthly_quota ?? 0);
    planName = freePlan?.name ?? "Free";
  }
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const { count: ledgerCount } = await admin
    .from("ai_usage_ledger")
    .select("id", { count: "exact", head: true })
    .eq("created_by", userId)
    .eq("purpose", "STUDENT_DPP")
    .gte("created_at", start.toISOString());
  const { count: setCount } = await admin
    .from("mock_tests")
    .select("id", { count: "exact", head: true })
    .eq("owner_user_id", userId)
    .eq("kind", "AI_STUDIO")
    .gte("created_at", start.toISOString());
  const used = Math.max(ledgerCount ?? 0, setCount ?? 0);
  return { quota, used, remaining: Math.max(0, quota - used), plan_name: planName };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceKey);
  let jobId: string | null = null;
  let reservedLedgerId: string | null = null;
  let studentRequest = false;

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);

    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return json({ error: "Sign in required" }, 401);
    const userId = userData.user.id;

    if (req.method === "GET") {
      const { data: staffProfile } = await admin.from("profiles").select("role, status").eq("id", userId).maybeSingle();
      if (staffProfile?.role !== "ADMIN" || staffProfile?.status === "SUSPENDED") return json({ error: "Admin access required" }, 403);
      const { data: settingRow } = await admin
        .from("platform_settings")
        .select("value")
        .eq("key", "AI_PROVIDER_SETTINGS")
        .maybeSingle();
      const selected = parseSettings(settingRow?.value) ?? DEFAULT_SETTINGS;
      const listed = await listLiteLlmModelsDetailed();
      const ready = resolveReadySettings(selected);
      const resolvedModel = ready ? chooseLiteLlmModel(ready.model, listed.models) : null;
      const shouldRewrite = selected.provider !== "litellm" || isLegacyGeminiModelId(selected.model);
      if (ready && resolvedModel && shouldRewrite) {
        await admin.from("platform_settings").upsert({
          key: "AI_PROVIDER_SETTINGS",
          value: {
            ...selected,
            provider: "litellm",
            model: resolvedModel,
          },
          updated_at: new Date().toISOString(),
        });
      }
      return json({
        selected_provider: "litellm",
        selected_model: resolvedModel ?? selected.model,
        configured: configuredProviders(),
        ready_provider: ready?.provider ?? null,
        ready_model: resolvedModel,
        available_models: listed.models,
        recommended_model: recommendLiteLlmModel(listed.models, resolvedModel ?? selected.model),
        models_error: listed.error,
      });
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role, status")
      .eq("id", userId)
      .maybeSingle();
    if (profileError) throw profileError;
    if (profile?.status === "SUSPENDED") return json({ error: "Your account is suspended." }, 403);
    const isAdmin = profile?.role === "ADMIN";
    const isStudent = profile?.role === "STUDENT";
    studentRequest = isStudent;
    if (!isAdmin && !isStudent) return json({ error: "Sign in required" }, 403);
    if (isStudent) {
      const gate = await resolveStudentGate(admin, userId);
      if (gate.error) return json({ error: gate.error }, 403);
      if (gate.message) return json({ error: gate.message }, 403);
    }

    const { data: policyRow, error: policyError } = await admin
      .from("platform_settings")
      .select("value")
      .eq("key", "AI_GENERATION_POLICY")
      .maybeSingle();
    if (policyError) throw policyError;
    const policy = parsePolicy(policyRow?.value);
    if (isStudent && !policy.student_ai_dpp_enabled) {
      return json({ error: "AI practice is turned off right now. Use the question bank, or try again later." }, 403);
    }
    if (isAdmin && !policy.admin_studio_enabled) {
      return json({ error: "AI studio is turned off in generation rules." }, 403);
    }

    const body = await req.json().catch(() => null);
    const mode: GenMode = isStudent
      ? "dpp"
      : body?.mode === "dpp" || body?.mode === "mock_test" ? body.mode : "questions";
    const requestedCategory = typeof body?.category === "string" ? body.category : "";
    const category: TestCategory = isStudent
      ? "DPP"
      : TEST_CATEGORIES.includes(requestedCategory as TestCategory)
        ? requestedCategory as TestCategory
        : mode === "dpp" ? "DPP" : "Chapter Test";
    const chapterCap = isStudent
      ? policy.student_max_chapters
      : category === "Chapter Test" || mode === "questions" ? 1 : policy.admin_max_chapters;
    const rawIds = Array.isArray(body?.chapter_ids) ? body.chapter_ids : [body?.chapter_id];
    const chapterIds = [...new Set(rawIds.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0))]
      .slice(0, chapterCap);
    const count = Number(body?.count);
    const type = body?.type === "MIXED" && mode !== "questions" ? "MIXED" : body?.type;
    const difficulty = body?.difficulty;
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const maxCount = isStudent
      ? policy.student_max_questions
      : mode === "questions" ? policy.admin_questions_only_max : policy.admin_max_questions;
    const minCount = isStudent ? policy.student_min_questions : 1;
    const fallbackDuration = category === "DPP" ? 30 : category === "Full Syllabus" || category === "PYQ" ? 180 : 60;
    const durationMin = isStudent
      ? Math.max(policy.student_min_duration_min, count * policy.student_minutes_per_question)
      : Math.min(policy.admin_max_duration_min, Math.max(5, Number(body?.duration_min) || fallbackDuration));

    if (!isStudent && (mode === "dpp" || mode === "mock_test") && !policy.enabled_kinds.includes(category)) {
      return json({ error: `${category} is turned off in generation rules.` }, 403);
    }
    if (chapterIds.length === 0) return json({ error: "Choose a chapter" }, 400);
    if (!Number.isInteger(count) || count < minCount || count > maxCount) return json({ error: `Ask for ${minCount} to ${maxCount} questions` }, 400);
    if (!policy.enabled_types.includes(type)) return json({ error: "That question type is turned off." }, 400);
    if (!policy.enabled_difficulties.includes(difficulty)) return json({ error: "That difficulty is turned off." }, 400);
    if (!isStudent && (mode === "dpp" || mode === "mock_test") && !title) return json({ error: "A title is required for tests and DPPs" }, 400);
    const dppTitle = title || `AI DPP — ${new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}`;

    if (isStudent) {
      const allowance = await studentDppAllowance(admin, userId);
      if (allowance.quota <= 0) {
        return json({ error: "Your plan does not include AI DPPs. Upgrade to create one." }, 403);
      }
      if (allowance.remaining <= 0) {
        return json({ error: `You have used ${allowance.used} of ${allowance.quota} AI DPPs this month.` }, 403);
      }
    }

    const [{ data: settingRow, error: settingError }, { data: promptRow }] = await Promise.all([
      admin.from("platform_settings").select("value").eq("key", "AI_PROVIDER_SETTINGS").maybeSingle(),
      admin.from("platform_settings").select("value").eq("key", "AI_PROMPT_SETTINGS").maybeSingle(),
    ]);
    if (settingError) throw settingError;
    const selectedSettings = parseSettings(settingRow?.value) ?? DEFAULT_SETTINGS;
    const promptSettings = parsePromptSettings(promptRow?.value);
    const readySettings = resolveReadySettings(selectedSettings);
    if (!readySettings) {
      return json({
        error: isStudent
          ? "AI practice is not available right now. Try again later."
          : missingProviderMessage(selectedSettings.provider),
      }, 503);
    }
    const listed = await listLiteLlmModelsDetailed();
    const settings = {
      ...readySettings,
      model: chooseLiteLlmModel(readySettings.model, listed.models),
    };

    const staleBefore = new Date(Date.now() - 3 * 60 * 1000).toISOString();
    await admin
      .from("ai_generation_jobs")
      .update({ status: "FAILED", error_message: "Timed out before it finished", finished_at: new Date().toISOString() })
      .eq("status", "RUNNING")
      .lt("started_at", staleBefore);

    const { data: chapterRows, error: chapterError } = await admin
      .from("chapters")
      .select("id, name, subject:subject_id(name)")
      .in("id", chapterIds);
    if (chapterError) throw chapterError;
    const chapterMap = new Map((chapterRows ?? []).map((row) => {
      const subject = (row as { subject?: { name?: string } | { name?: string }[] | null }).subject;
      const subjectRecord = Array.isArray(subject) ? subject[0] : subject;
      return [(row as { id: number }).id, {
        id: (row as { id: number }).id,
        name: (row as { name: string }).name,
        subjectName: subjectRecord?.name ?? "",
      }] as const;
    }));
    const chapters = chapterIds.map((id) => chapterMap.get(id)).filter((chapter): chapter is { id: number; name: string; subjectName: string } => Boolean(chapter));
    if (chapters.length !== chapterIds.length) return json({ error: "Chapter not found" }, 404);

    const jobRow = {
      requested_by: userId,
      chapter_id: chapterIds[0],
      question_type: type === "MIXED" ? "MCQ" : type,
      difficulty,
      provider: settings.provider,
      model: settings.model,
      status: "RUNNING",
      started_at: new Date().toISOString(),
    };
    let jobResult = await admin.from("ai_generation_jobs").insert({ ...jobRow, requested_count: Math.min(count, 30) }).select("id").single();
    if (jobResult.error && count > 10) {
      jobResult = await admin.from("ai_generation_jobs").insert({ ...jobRow, requested_count: 10 }).select("id").single();
    }
    if (jobResult.error || !jobResult.data) throw jobResult.error ?? new Error("The generation job could not be started");
    const job = jobResult.data;
    jobId = job.id;

    if (isStudent) {
      const reserved = await admin.rpc("reserve_student_ai_dpp", { p_user: userId });
      if (reserved.error || typeof reserved.data !== "string") {
        const reserveMessage = reserved.error?.message || "AI DPP allowance could not be reserved";
        await admin.from("ai_generation_jobs").update({
          status: "FAILED",
          error_message: reserveMessage,
          finished_at: new Date().toISOString(),
        }).eq("id", jobId);
        const studentReserve = /used \d+|quota|allowance|does not include/i.test(reserveMessage)
          ? reserveMessage
          : "AI DPP usage could not be reserved, so this set was not created.";
        return json({ error: studentReserve }, 403);
      }
      reservedLedgerId = reserved.data;
    }

    const perChapter = Math.max(1, Math.ceil(count / chapters.length));
    let tokensIn = 0;
    let tokensOut = 0;
    let parsedOk = true;
    let skipped = 0;
    const valid: { q: GeneratedQuestion; chapterId: number; itemType: "MCQ" | "NUMERICAL" }[] = [];
    const apiKey = (Deno.env.get(providerKeyName(settings.provider)) ?? "").trim();

    const extraInstructions = isStudent ? promptSettings.student_instructions : promptSettings.admin_instructions;
    const chapterResults = await Promise.all(chapters.map(async (chapter, index) => {
      const already = index * perChapter;
      const ask = Math.min(perChapter, Math.max(0, count - already));
      if (ask <= 0) return { parsed: [] as unknown[], tokensIn: 0, tokensOut: 0, parsedOk: true, chapterId: chapter.id };
      const prompt = buildPrompt(chapter.subjectName, chapter.name, type, difficulty, ask, category, {
        extraInstructions,
        audience: isStudent ? "student" : "admin",
      });
      try {
        const result = await callProvider(settings.provider, settings.model, prompt, apiKey);
        let parsed = parseAiText(result.text);
        let tokensIn = result.tokensIn;
        let tokensOut = result.tokensOut;
        if (!parsed) {
          const retry = await callProvider(settings.provider, settings.model, `${prompt}\nReturn only JSON. No markdown.`, apiKey);
          parsed = parseAiText(retry.text);
          tokensIn += retry.tokensIn;
          tokensOut += retry.tokensOut;
        }
        return { parsed, tokensIn, tokensOut, parsedOk: Boolean(parsed), chapterId: chapter.id };
      } catch (chapterError) {
        console.error("AI chapter generation failed", chapter.id, chapterError);
        return { parsed: null, tokensIn: 0, tokensOut: 0, parsedOk: false, chapterId: chapter.id, error: chapterError };
      }
    }));
    const chapterFailure = chapterResults.find((result) => "error" in result && result.error)?.error;
    if (chapterFailure && chapterResults.every((result) => !result.parsed)) throw chapterFailure;

    for (const [index, chapter] of chapters.entries()) {
      const result = chapterResults[index];
      tokensIn += result.tokensIn;
      tokensOut += result.tokensOut;
      if (!result.parsed) {
        parsedOk = false;
        continue;
      }
      const normalized = result.parsed.map((item) => normalizeQuestion(item)).filter((item): item is GeneratedQuestion => Boolean(item));
      const accepted = normalized.filter((q) => isValidQuestion(q, type) && (!isStudent || q.solution_tex.trim().length >= 12));
      skipped += result.parsed.length - accepted.length;
      for (const q of accepted) {
        if (valid.length >= count) break;
        const kind = itemType(q, type);
        if (!kind) continue;
        valid.push({ q, chapterId: chapter.id, itemType: kind });
      }
    }
    const cost = costPaise(tokensIn, tokensOut, settings);

    let created = 0;
    let mockTestId: string | null = null;

    if (valid.length > 0) {
      const questionRows = valid.map(({ q, chapterId, itemType: kind }) => ({
        chapter_id: chapterId,
        type: kind,
        difficulty,
        statement_tex: q.statement_tex.trim(),
        options_json: kind === "MCQ" ? q.options : null,
        answer_json: kind === "MCQ" ? { option: q.correct_option } : { value: q.correct_value },
        tolerance: kind === "NUMERICAL" ? q.tolerance : null,
        solution_tex: q.solution_tex.trim(),
        review_status: "REVIEW",
        source: "AI_GENERATED",
        created_by: userId,
        ai_validation_json: {
          provider: settings.provider,
          model: settings.model,
          job_id: jobId,
          generated_at: new Date().toISOString(),
          reviewed: false,
          category,
          private: isStudent,
        },
        licence: "OWNED",
      }));
      const { data: inserted, error: insertError } = await admin.from("questions").insert(questionRows).select("id");
      if (insertError) throw insertError;
      created = inserted?.length ?? 0;

      if (created > 0 && (mode === "dpp" || mode === "mock_test")) {
        const { data: mock, error: mockError } = await admin
          .from("mock_tests")
          .insert({
            title: isStudent ? dppTitle : title,
            category,
            mode: "EXAM",
            duration_min: durationMin,
            total_marks: created * 4,
            access: "FREE",
            status: isStudent ? "PUBLISHED" : "DRAFT",
            kind: "AI_STUDIO",
            visibility: isStudent ? "PRIVATE" : "PUBLIC",
            owner_user_id: userId,
            marking_scheme: {
              mcq: { correct: 4, wrong: -1 },
              numerical: { correct: 4, wrong: 0 },
            },
            meta_json: { ai_job_id: jobId, chapter_ids: chapterIds, difficulty, question_type: type },
          })
          .select("id")
          .single();
        if (mockError) throw mockError;
        mockTestId = mock.id;

        const mtqRows = (inserted ?? []).map((q, i) => ({
          mock_test_id: mockTestId,
          question_id: q.id,
          position: i + 1,
          section: "A",
        }));
        const { error: mtqError } = await admin.from("mock_test_questions").insert(mtqRows);
        if (mtqError) throw mtqError;
        if (isStudent && mockTestId) {
          const { error: setError } = await admin.from("custom_practice_sets").insert({
            user_id: userId,
            mock_test_id: mockTestId,
            chapter_ids: chapterIds,
            difficulty,
            question_count: created,
          });
          if (setError) throw setError;
        }
      }
    }

    if (isStudent && reservedLedgerId) {
      if (created > 0) {
        const { error: ledgerError } = await admin.from("ai_usage_ledger").update({
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          cost_paise: cost,
        }).eq("id", reservedLedgerId);
        if (ledgerError) console.error("AI usage was not updated", ledgerError.message);
      } else {
        await admin.from("ai_usage_ledger").delete().eq("id", reservedLedgerId);
        reservedLedgerId = null;
      }
    } else if (!isStudent) {
      const { error: ledgerError } = await admin.from("ai_usage_ledger").insert({
        purpose: "STUDIO",
        tokens_in: tokensIn,
        tokens_out: tokensOut,
        cost_paise: cost,
        created_by: userId,
      });
      if (ledgerError) console.error("AI usage was not recorded", ledgerError.message);
    }

    const finalStatus = created === 0 ? "FAILED" : "SUCCEEDED";
    const errorMessage = created > 0
      ? null
      : !parsedOk
        ? "The AI response could not be read"
        : "No usable questions were generated";
    const { error: finishError } = await admin
      .from("ai_generation_jobs")
      .update({
        status: finalStatus,
        created_count: created,
        skipped_count: skipped,
        tokens_in: tokensIn,
        tokens_out: tokensOut,
        cost_paise: cost,
        error_message: errorMessage,
        finished_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    if (finishError) throw finishError;

    if (finalStatus === "FAILED") {
      if (reservedLedgerId) {
        await admin.from("ai_usage_ledger").delete().eq("id", reservedLedgerId);
        reservedLedgerId = null;
      }
      return json({
        job_id: jobId,
        status: "FAILED",
        error: isStudent
          ? "The questions were not usable this time. Try one chapter and 5 questions."
          : `${errorMessage}. Try again.`,
      }, 502);
    }

    const modeMessage = mode === "questions"
      ? "Questions were saved for review. Students see them only after you publish each question."
      : isStudent
        ? `Your AI DPP is ready with ${created} questions.`
        : `${category} "${title}" is a draft with ${created} questions${skipped > 0 ? ` (${skipped} were rejected)` : ""}. Review the questions, then publish the test.`;

    return json({
      job_id: jobId,
      status: "SUCCEEDED",
      mode,
      created,
      skipped,
      mock_test_id: mockTestId,
      message: modeMessage,
    });
  } catch (err) {
    console.error("generate-ai-questions failed", err);
    if (jobId) {
      await admin
        .from("ai_generation_jobs")
        .update({
          status: "FAILED",
          error_message: err instanceof Error ? err.message.slice(0, 500) : "Unknown error",
          finished_at: new Date().toISOString(),
        })
        .eq("id", jobId);
    }
    if (reservedLedgerId) {
      await admin.from("ai_usage_ledger").delete().eq("id", reservedLedgerId);
    }
    const detail = err instanceof Error ? err.message.slice(0, 220) : "Unknown error";
    const studentSafe = /timeout|aborted|took too long/i.test(detail)
      ? "This took too long. Try one chapter and fewer questions."
      : /not configured|LITELLM|API key|virtual key|Coolify|status \d+|sk-/i.test(detail)
        ? "AI practice is not available right now. Try again later."
        : "The practice set could not be created. Try again.";
    return json({
      job_id: jobId,
      status: "FAILED",
      error: studentRequest ? studentSafe : `Question generation failed. ${detail}`,
    }, 500);
  }
});
