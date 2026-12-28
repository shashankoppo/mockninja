import { supabase } from '@/lib/supabase';
import { isMissingSchemaError } from '@/lib/schema-fallback';

export interface RevisionNote {
  id: string;
  title: string;
  body: string;
  ordinal: number;
  chapter: {
    id: number;
    name: string;
    class_level: number;
    subject: { id: number; name: string };
  };
}

export interface FormulaCard {
  id: string;
  front: string;
  back: string;
  hint: string | null;
  ordinal: number;
  subject: { id: number; name: string };
  chapter: { name: string } | null;
}

const NOTE_SELECT = 'id, title, body, ordinal, chapter:chapter_id(id, name, class_level, subject:subject_id(id, name))';
const CARD_SELECT = 'id, front, back, hint, ordinal, subject:subject_id(id, name), chapter:chapter_id(name)';

function isCompleteNote(row: Partial<RevisionNote>): row is RevisionNote {
  return Boolean(row.chapter?.subject);
}

function isCompleteCard(row: Partial<FormulaCard>): row is FormulaCard {
  return Boolean(row.subject);
}

export async function fetchHasPaidAccess(userId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('has_active_paid_plan', { p_user: userId });
  if (!error) return data === true;
  if (!isMissingSchemaError(error)) throw error;
  const { data: rows, error: subError } = await supabase
    .from('user_subscriptions')
    .select('expires_at, plan:plan_id(price_inr)')
    .eq('user_id', userId)
    .eq('status', 'ACTIVE');
  if (subError) throw subError;
  const now = Date.now();
  return (rows || []).some((row) => {
    const plan = Array.isArray(row.plan) ? row.plan[0] : row.plan;
    const price = Number((plan as { price_inr?: number } | null)?.price_inr ?? 0);
    const expires = row.expires_at ? new Date(row.expires_at).getTime() : null;
    return price > 0 && (expires == null || expires > now);
  });
}

export async function fetchProductGate(userId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('student_product_gate', { p_user: userId });
  if (error) throw error;
  return typeof data === 'string' && data ? data : null;
}

export async function fetchRevisionNotes(): Promise<RevisionNote[]> {
  const { data, error } = await supabase
    .from('revision_notes')
    .select(NOTE_SELECT)
    .eq('is_published', true)
    .order('ordinal');
  if (error) throw error;
  return ((data ?? []) as unknown as Partial<RevisionNote>[]).filter(isCompleteNote);
}

export async function fetchFormulaCards(): Promise<FormulaCard[]> {
  const { data, error } = await supabase
    .from('formula_cards')
    .select(CARD_SELECT)
    .eq('is_published', true)
    .order('ordinal');
  if (error) throw error;
  return ((data ?? []) as unknown as Partial<FormulaCard>[]).filter(isCompleteCard);
}
