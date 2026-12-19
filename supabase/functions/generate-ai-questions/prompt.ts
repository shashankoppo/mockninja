export interface GeneratedQuestion {
  type?: string;
  statement_tex: string;
  options?: { id: string; text: string }[];
  correct_option?: string;
  correct_value?: number;
  tolerance?: number;
  solution_tex: string;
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
) {
  const shape = type === "MIXED"
    ? `Each item must include "type": "MCQ" or "NUMERICAL". Use about two thirds MCQ. MCQ shape: {"type":"MCQ","statement_tex":string,"options":[{"id":"a","text":string},{"id":"b","text":string},{"id":"c","text":string},{"id":"d","text":string}],"correct_option":"a"|"b"|"c"|"d","solution_tex":string}. Numerical shape: {"type":"NUMERICAL","statement_tex":string,"correct_value":number,"tolerance":number,"solution_tex":string}.`
    : type === "MCQ"
      ? `Each item: {"statement_tex": string, "options": [{"id":"a","text":string},{"id":"b","text":string},{"id":"c","text":string},{"id":"d","text":string}], "correct_option": "a"|"b"|"c"|"d", "solution_tex": string}`
      : `Each item: {"statement_tex": string, "correct_value": number, "tolerance": number, "solution_tex": string}`;
  const styleLine = style === "PYQ"
    ? "Write them in the style of recent JEE Main previous-year questions."
    : style === "DPP"
      ? "Write a short daily practice set. One idea per question."
      : style === "Full Syllabus"
        ? "These questions are part of a full-syllabus paper. Keep them exam-like and self-contained."
        : style === "Subject Test"
          ? "These questions belong in a single-subject test."
          : "These questions belong in a chapter test.";
  return [
    `You write original JEE Main style practice questions.`,
    `Subject: ${subject}. Chapter: ${chapter}. Difficulty: ${difficulty}.`,
    styleLine,
    `Write exactly ${count} questions. Use LaTeX inside $...$ for maths.`,
    shape,
    `Return only a JSON array, with no prose. If your API requires a JSON object, return {"questions":[...]} and nothing else.`,
  ].join("\n");
}

export function isValidQuestion(q: GeneratedQuestion, requested: string): boolean {
  const type = itemType(q, requested);
  if (!type) return false;
  if (typeof q.statement_tex !== "string" || q.statement_tex.trim().length < 10) return false;
  if (typeof q.solution_tex !== "string" || q.solution_tex.trim().length < 3) return false;
  if (type === "MCQ") {
    if (!Array.isArray(q.options) || q.options.length !== 4) return false;
    const ids = q.options.map((o) => o.id);
    if (new Set(ids).size !== 4) return false;
    return q.options.every((o) => typeof o.text === "string" && o.text.trim().length > 0) &&
      typeof q.correct_option === "string" && ids.includes(q.correct_option);
  }
  return typeof q.correct_value === "number" && Number.isFinite(q.correct_value) &&
    typeof q.tolerance === "number" && q.tolerance >= 0;
}
