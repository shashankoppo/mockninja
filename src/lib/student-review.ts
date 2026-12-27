import { examResults } from '@/lib/exam-api';
import { firstRelation } from '@/lib/nested';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { supabase } from '@/lib/supabase';

export interface StudentReviewQuestion {
  id: string;
  type: string;
  difficulty: string;
  statement_tex: string;
  options_json: { id: string; text: string }[] | null;
  answer_json: Record<string, unknown> | null;
  solution_tex: string | null;
  chapter_id: number | null;
  chapter_name: string | null;
  subject_name: string | null;
  reveal_answers: boolean;
}

export interface ReviewQuestionView {
  id: string;
  type: string;
  difficulty: string;
  statement_tex: string;
  options_json: { id: string; text: string }[] | null;
  answer_json: Record<string, unknown> | null;
  solution_tex: string | null;
  chapter: {
    id: number;
    name: string;
    subject_id: number;
    subject: { name: string };
  };
}

type QuestionRow = {
  id: string;
  type: string;
  difficulty: string;
  statement_tex: string;
  options_json: { id: string; text: string }[] | null;
  answer_json: Record<string, unknown> | null;
  solution_tex: string | null;
  chapter_id: number | null;
  chapter: { name: string; subject_id: number; subject: { name: string } | { name: string }[] | null } | { name: string; subject_id: number; subject: { name: string } | { name: string }[] | null }[] | null;
};

async function hydrateFromQuestionsTable(questionIds: string[]): Promise<Map<string, StudentReviewQuestion>> {
  const map = new Map<string, StudentReviewQuestion>();
  const { data, error } = await supabase
    .from('questions')
    .select('id, type, difficulty, statement_tex, options_json, answer_json, solution_tex, chapter_id, chapter:chapter_id(name, subject_id, subject:subject_id(name))')
    .in('id', questionIds);
  if (error || !data) return map;
  for (const row of data as unknown as QuestionRow[]) {
    const chapter = firstRelation(row.chapter);
    const subject = firstRelation(chapter?.subject ?? null);
    map.set(row.id, {
      id: row.id,
      type: row.type,
      difficulty: row.difficulty,
      statement_tex: row.statement_tex,
      options_json: row.options_json,
      answer_json: row.answer_json,
      solution_tex: row.solution_tex,
      chapter_id: row.chapter_id,
      chapter_name: chapter?.name || null,
      subject_name: subject?.name || null,
      reveal_answers: true,
    });
  }
  return map;
}

async function fallbackReviewQuestions(questionIds: string[]): Promise<Map<string, StudentReviewQuestion>> {
  const map = await hydrateFromQuestionsTable(questionIds);
  if (map.size === questionIds.length) return map;

  const missing = questionIds.filter((id) => !map.has(id));
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId || missing.length === 0) return map;

  const { data: responses } = await supabase
    .from('responses')
    .select('question_id, attempt_id, attempt:attempt_id!inner(id, status, user_id)')
    .in('question_id', missing)
    .eq('attempt.user_id', userId)
    .eq('attempt.status', 'SUBMITTED');

  const attemptIds = [...new Set((responses || []).map((row) => row.attempt_id as string))];
  const wanted = new Set(missing);

  for (const attemptId of attemptIds) {
    const result = await examResults(attemptId);
    if ('error' in result) continue;
    for (const item of result.results) {
      if (!wanted.has(item.question_id) || map.has(item.question_id)) continue;
      map.set(item.question_id, {
        id: item.question_id,
        type: item.type,
        difficulty: item.difficulty,
        statement_tex: item.statement_tex,
        options_json: item.options_json,
        answer_json: item.answer_json,
        solution_tex: item.solution_tex,
        chapter_id: item.chapter_id ?? null,
        chapter_name: item.chapter_name || null,
        subject_name: item.subject_name || null,
        reveal_answers: true,
      });
    }
  }
  return map;
}

export async function fetchStudentReviewQuestions(questionIds: string[]): Promise<Map<string, StudentReviewQuestion>> {
  const unique = [...new Set(questionIds.filter(Boolean))];
  const map = new Map<string, StudentReviewQuestion>();
  if (unique.length === 0) return map;

  const chunkSize = 200;
  for (let index = 0; index < unique.length; index += chunkSize) {
    const chunk = unique.slice(index, index + chunkSize);
    const { data, error } = await supabase.rpc('get_student_review_questions', {
      p_question_ids: chunk,
    });
    if (error) {
      if (!isMissingSchemaError(error)) throw error;
      return fallbackReviewQuestions(unique);
    }
    for (const row of (data || []) as StudentReviewQuestion[]) {
      map.set(row.id, row);
    }
  }
  return map;
}

export function toReviewQuestionView(row: StudentReviewQuestion | undefined): ReviewQuestionView | null {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    difficulty: row.difficulty,
    statement_tex: row.statement_tex,
    options_json: row.options_json,
    answer_json: row.reveal_answers ? row.answer_json : null,
    solution_tex: row.reveal_answers ? row.solution_tex : null,
    chapter: {
      id: row.chapter_id ?? 0,
      name: row.chapter_name || '',
      subject_id: 0,
      subject: { name: row.subject_name || '' },
    },
  };
}
