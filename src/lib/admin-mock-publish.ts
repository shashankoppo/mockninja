import { supabase } from '@/lib/supabase';

interface LinkedQuestion {
  id: string;
  review_status: string | null;
  licence: string | null;
}

function asQuestion(value: unknown): LinkedQuestion | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== 'object') return null;
  const question = row as { id?: string; review_status?: string | null; licence?: string | null };
  if (!question.id) return null;
  return {
    id: question.id,
    review_status: question.review_status ?? null,
    licence: question.licence ?? null,
  };
}

export interface MockPublishInspection {
  total: number;
  unpublished: LinkedQuestion[];
  unknownLicence: LinkedQuestion[];
  publishable: LinkedQuestion[];
}

export async function inspectMockPublish(mockId: string): Promise<MockPublishInspection> {
  const { data, error } = await supabase
    .from('mock_test_questions')
    .select('question_id, question:question_id(id, review_status, licence)')
    .eq('mock_test_id', mockId);
  if (error) throw error;

  const questions = (data ?? [])
    .map((row) => asQuestion((row as { question?: unknown }).question))
    .filter((question): question is LinkedQuestion => Boolean(question));

  return {
    total: questions.length,
    unpublished: questions.filter((question) => question.review_status !== 'PUBLISHED'),
    unknownLicence: questions.filter((question) => (question.licence ?? 'UNKNOWN') === 'UNKNOWN'),
    publishable: questions.filter((question) =>
      question.review_status !== 'PUBLISHED'
      && question.review_status !== 'REJECTED'
      && (question.licence ?? 'UNKNOWN') !== 'UNKNOWN',
    ),
  };
}

export function mockPublishBlocker(inspection: MockPublishInspection): string | null {
  if (inspection.total < 1) return 'Add at least one question before publishing this test.';
  if (inspection.unknownLicence.length > 0) {
    return `${inspection.unknownLicence.length} linked question(s) still have licence UNKNOWN. Set a licence, then publish.`;
  }
  if (inspection.unpublished.length > 0) {
    const review = inspection.unpublished.filter((question) => question.review_status === 'REVIEW').length;
    if (review > 0) {
      return `${inspection.unpublished.length} linked question(s) are still in review. Publish those questions first, then publish the test.`;
    }
    return `${inspection.unpublished.length} linked question(s) are not published yet. Publish them in the question bank first.`;
  }
  return null;
}

export async function publishLinkedReviewQuestions(mockId: string, reviewerId?: string): Promise<number> {
  const inspection = await inspectMockPublish(mockId);
  const ids = inspection.publishable.map((question) => question.id);
  if (ids.length === 0) return 0;
  const { error } = await supabase
    .from('questions')
    .update({ review_status: 'PUBLISHED', reviewed_by: reviewerId ?? null })
    .in('id', ids);
  if (error) throw error;
  return ids.length;
}

export async function publishMockTest(mockId: string): Promise<void> {
  const inspection = await inspectMockPublish(mockId);
  const blocker = mockPublishBlocker(inspection);
  if (blocker) throw new Error(blocker);
  const { error } = await supabase.rpc('admin_publish_mock_test', { p_mock_id: mockId });
  if (error) throw error;
}
