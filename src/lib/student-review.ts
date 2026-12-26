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

export async function fetchStudentReviewQuestions(questionIds: string[]): Promise<Map<string, StudentReviewQuestion>> {
  const unique = [...new Set(questionIds.filter(Boolean))];
  const map = new Map<string, StudentReviewQuestion>();
  if (unique.length === 0) return map;

  const { data, error } = await supabase.rpc('get_student_review_questions', {
    p_question_ids: unique,
  });
  if (error) throw error;

  for (const row of (data || []) as StudentReviewQuestion[]) {
    map.set(row.id, row);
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
