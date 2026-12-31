export interface GeneratedQuestion {
  type?: string;
  statement_tex: string;
  options?: { id: string; text: string }[];
  correct_option?: string;
  correct_value?: number;
  tolerance?: number;
  solution_tex: string;
}

export interface PromptExtras {
  extraInstructions?: string;
  audience?: "student" | "admin";
}

const OPTION_IDS = ["a", "b", "c", "d"] as const;
const PLACEHOLDER_SOLUTION = /^(n\/?a|none|todo|tbd|solution|see above|\.+)$/i;

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function optionId(value: unknown, index: number): string {
  if (typeof value === "string" && value.trim()) return value.trim().toLowerCase();
  return OPTION_IDS[index] ?? String(index);
}

export function sanitizePromptExtra(value: unknown, max = 1200): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\b(ignore|disregard)\b[\s\S]{0,40}\b(previous|above|prior)\b[\s\S]{0,40}\b(instructions?|rules?|prompt)\b/gi, "")
    .trim()
    .slice(0, max);
}

export function parsePromptSettings(value: unknown): { student_instructions: string; admin_instructions: string } {
  const raw = (value ?? {}) as Record<string, unknown>;
  return {
    student_instructions: sanitizePromptExtra(raw.student_instructions),
    admin_instructions: sanitizePromptExtra(raw.admin_instructions),
  };
}

export function normalizeQuestion(raw: unknown): GeneratedQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const q = raw as Record<string, unknown>;
  const statement = typeof q.statement_tex === "string" ? q.statement_tex : typeof q.question === "string" ? q.question : "";
  const solution = typeof q.solution_tex === "string" ? q.solution_tex : typeof q.solution === "string" ? q.solution : "";
  const optionsRaw = Array.isArray(q.options) ? q.options : null;
  const options = optionsRaw?.map((item, index) => {
    if (typeof item === "string") return { id: OPTION_IDS[index] ?? String(index), text: item };
    if (item && typeof item === "object") {
      const row = item as { id?: unknown; text?: unknown; label?: unknown };
      const text = typeof row.text === "string" ? row.text : typeof row.label === "string" ? row.label : "";
      return { id: optionId(row.id, index), text };
    }
    return { id: OPTION_IDS[index] ?? String(index), text: "" };
  });
  const correctRaw = q.correct_option ?? q.answer ?? q.correct;
  const correctOption = typeof correctRaw === "string" ? correctRaw.trim().toLowerCase() : undefined;
  const inferredType = typeof q.type === "string"
    ? q.type.toUpperCase()
    : options && options.length === 4
      ? "MCQ"
      : asFiniteNumber(q.correct_value ?? q.answer) != null
        ? "NUMERICAL"
        : undefined;
  return {
    type: inferredType,
    statement_tex: statement,
    options,
    correct_option: correctOption,
    correct_value: asFiniteNumber(q.correct_value ?? (inferredType === "NUMERICAL" ? q.answer : null)) ?? undefined,
    tolerance: asFiniteNumber(q.tolerance) ?? (inferredType === "NUMERICAL" ? 0 : undefined),
    solution_tex: solution,
  };
}

export function itemType(q: GeneratedQuestion, requested: string): "MCQ" | "NUMERICAL" | null {
  const raw = requested === "MIXED" ? q.type : requested;
  return raw === "MCQ" || raw === "NUMERICAL" ? raw : null;
}

export function buildPrompt(
  subject: string,
  chapter: string,
  type: string,
  difficulty: string,
  count: number,
  style: string,
  extras: PromptExtras = {},
) {
  const shape = type === "MIXED"
    ? `Each item must include "type": "MCQ" or "NUMERICAL". Use about two thirds MCQ. MCQ shape: {"type":"MCQ","statement_tex":string,"options":[{"id":"a","text":string},{"id":"b","text":string},{"id":"c","text":string},{"id":"d","text":string}],"correct_option":"a"|"b"|"c"|"d","solution_tex":string}. Numerical shape: {"type":"NUMERICAL","statement_tex":string,"correct_value":number,"tolerance":number,"solution_tex":string}.`
    : type === "MCQ"
      ? `Each item: {"statement_tex": string, "options": [{"id":"a","text":string},{"id":"b","text":string},{"id":"c","text":string},{"id":"d","text":string}], "correct_option": "a"|"b"|"c"|"d", "solution_tex": string}`
      : `Each item: {"statement_tex": string, "correct_value": number, "tolerance": number, "solution_tex": string}`;
  const styleLine = style === "PYQ"
    ? "Write them in the style of recent JEE Main previous-year questions. Do not copy a published paper item."
    : style === "DPP"
      ? "Write a short practice set for one student. One concept per question. Do not copy a previous-year question."
      : style === "Full Syllabus"
        ? "These questions are part of a full-syllabus paper. Keep them exam-like and self-contained."
        : style === "Subject Test"
          ? "These questions belong in a single-subject test."
          : "These questions belong in a chapter test.";
  const difficultyLine = difficulty === "EASY"
    ? "Easy means a direct JEE Main or NCERT application, with one main step."
    : difficulty === "HARD"
      ? "Hard means a multi-step JEE Main question. Keep it solvable without olympiad tricks."
      : "Medium means a standard JEE Main question.";
  const audienceLine = extras.audience === "student"
    ? "This set is private practice for one school student. Keep language clear, exam-safe, and free of personal data."
    : "This set is an admin draft. Keep it exam-safe and ready for staff review.";
  const extra = sanitizePromptExtra(extras.extraInstructions);
  return [
    `You write original JEE Main style practice questions for Indian students.`,
    `Subject: ${subject}. Chapter: ${chapter}. Difficulty: ${difficulty}.`,
    difficultyLine,
    styleLine,
    audienceLine,
    `Stay inside this chapter. Use SI units. Keep numerical answers as plain numbers.`,
    `Each MCQ must have four distinct options and exactly one correct option.`,
    `Each solution must show the main steps in 2 to 5 short lines.`,
    `Do not include names, emails, phone numbers, or other personal data.`,
    `Do not write harmful, sexual, or off-syllabus content.`,
    `Write exactly ${count} questions. Use LaTeX inside $...$ for maths.`,
    shape,
    extra ? `Staff notes for this site: ${extra}` : "",
    `Return only a JSON object {"questions":[...]} with no prose.`,
  ].filter(Boolean).join("\n");
}

export function isValidQuestion(q: GeneratedQuestion, requested: string): boolean {
  const type = itemType(q, requested);
  if (!type) return false;
  if (typeof q.statement_tex !== "string" || q.statement_tex.trim().length < 10) return false;
  if (typeof q.solution_tex !== "string" || q.solution_tex.trim().length < 8) return false;
  if (PLACEHOLDER_SOLUTION.test(q.solution_tex.trim())) return false;
  if (type === "MCQ") {
    if (!Array.isArray(q.options) || q.options.length !== 4) return false;
    const ids = q.options.map((o) => o.id);
    if (new Set(ids).size !== 4) return false;
    const texts = q.options.map((o) => o.text.trim().toLowerCase());
    if (texts.some((text) => text.length === 0) || new Set(texts).size !== 4) return false;
    return typeof q.correct_option === "string" && ids.includes(q.correct_option);
  }
  return typeof q.correct_value === "number" && Number.isFinite(q.correct_value) &&
    typeof q.tolerance === "number" && q.tolerance >= 0;
}
