import { supabase } from '@/lib/supabase';
import { isMissingSchemaError } from '@/lib/schema-fallback';

export interface StudentConsoleCounts {
  submitted_attempts: number;
  in_progress_attempts: number;
  daily_mocks: number;
  custom_sets: number;
}

export async function fetchStudentConsoleCounts(userId: string): Promise<StudentConsoleCounts> {
  const rpc = await supabase.rpc('student_console_counts');
  if (!rpc.error && rpc.data && typeof rpc.data === 'object') {
    const row = rpc.data as Record<string, unknown>;
    return {
      submitted_attempts: Number(row.submitted_attempts ?? 0),
      in_progress_attempts: Number(row.in_progress_attempts ?? 0),
      daily_mocks: Number(row.daily_mocks ?? 0),
      custom_sets: Number(row.custom_sets ?? 0),
    };
  }
  if (rpc.error && !isMissingSchemaError(rpc.error)) throw rpc.error;

  const [submitted, inProgress, daily, custom] = await Promise.all([
    supabase.from('attempts').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'SUBMITTED'),
    supabase.from('attempts').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'IN_PROGRESS'),
    supabase.from('user_daily_mocks').select('mock_test_id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('custom_practice_sets').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ]);
  if (submitted.error) throw submitted.error;
  if (inProgress.error) throw inProgress.error;
  if (daily.error) throw daily.error;
  if (custom.error && !isMissingSchemaError(custom.error)) throw custom.error;
  return {
    submitted_attempts: submitted.count ?? 0,
    in_progress_attempts: inProgress.count ?? 0,
    daily_mocks: daily.count ?? 0,
    custom_sets: custom.error ? 0 : custom.count ?? 0,
  };
}
