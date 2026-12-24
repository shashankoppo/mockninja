import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save, Trash2 } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

interface SubjectOption { id: number; name: string }
interface ChapterOption { id: number; name: string; subject_id: number }
interface CardRow {
  id: string;
  subject_id: number;
  chapter_id: number | null;
  front: string;
  back: string;
  hint: string | null;
  ordinal: number;
  is_published: boolean;
}

const INPUT = 'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white focus:border-govt-400 focus:outline-none';

export function AdminFormulaCardsPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Partial<CardRow> | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: subjects = [] } = useQuery({
    queryKey: ['admin-card-subjects'],
    queryFn: async () => {
      const { data, error } = await supabase.from('subjects').select('id, name').order('id');
      if (error) throw error;
      return (data || []) as SubjectOption[];
    },
  });

  const { data: chapters = [] } = useQuery({
    queryKey: ['admin-card-chapters'],
    queryFn: async () => {
      const { data, error } = await supabase.from('chapters').select('id, name, subject_id').order('id');
      if (error) throw error;
      return (data || []) as ChapterOption[];
    },
  });

  const { data: cards = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-formula-cards'],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from('formula_cards')
        .select('id, subject_id, chapter_id, front, back, hint, ordinal, is_published')
        .order('subject_id')
        .order('ordinal');
      if (queryError) throw queryError;
      return (data || []) as CardRow[];
    },
  });

  const subjectMap = useMemo(() => new Map(subjects.map((subject) => [subject.id, subject.name])), [subjects]);
  const chapterChoices = chapters.filter((chapter) => !editing?.subject_id || chapter.subject_id === Number(editing.subject_id));

  const save = async () => {
    if (!editing?.front?.trim() || !editing.back?.trim() || !editing.subject_id) {
      toast.error('Subject, front, and back are required.');
      return;
    }
    setSaving(true);
    const payload = {
      subject_id: Number(editing.subject_id),
      chapter_id: editing.chapter_id ? Number(editing.chapter_id) : null,
      front: editing.front.trim(),
      back: editing.back.trim(),
      hint: editing.hint?.trim() || null,
      ordinal: Number(editing.ordinal) || 0,
      is_published: Boolean(editing.is_published),
      updated_at: new Date().toISOString(),
    };
    const result = editing.id
      ? await supabase.from('formula_cards').update(payload).eq('id', editing.id)
      : await supabase.from('formula_cards').insert(payload);
    setSaving(false);
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    toast.success(editing.id ? 'Card updated' : 'Card created');
    setEditing(null);
    queryClient.invalidateQueries({ queryKey: ['admin-formula-cards'] });
    queryClient.invalidateQueries({ queryKey: ['formula-cards'] });
  };

  const remove = async (id: string) => {
    const { error: deleteError } = await supabase.from('formula_cards').delete().eq('id', id);
    if (deleteError) {
      toast.error(deleteError.message);
      return;
    }
    toast.success('Card deleted');
    queryClient.invalidateQueries({ queryKey: ['admin-formula-cards'] });
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Formula cards</h1>
            <p className="text-sm text-navy-400">Create flashcards and publish them for paid students.</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setEditing({ subject_id: subjects[0]?.id, chapter_id: null, front: '', back: '', hint: '', ordinal: cards.length + 1, is_published: false })}>
            <Plus className="h-4 w-4" /> New card
          </Button>
        </div>

        {editing && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{editing.id ? 'Edit card' : 'New card'}</CardTitle>
              <CardDescription>Unpublished cards stay hidden from students.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <select className={INPUT} value={editing.subject_id ?? ''} onChange={(e) => setEditing({ ...editing, subject_id: Number(e.target.value), chapter_id: null })}>
                  {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
                </select>
                <select className={INPUT} value={editing.chapter_id ?? ''} onChange={(e) => setEditing({ ...editing, chapter_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">No chapter</option>
                  {chapterChoices.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
                </select>
              </div>
              <input className={INPUT} value={editing.front ?? ''} onChange={(e) => setEditing({ ...editing, front: e.target.value })} placeholder="Front" />
              <textarea className={INPUT} rows={4} value={editing.back ?? ''} onChange={(e) => setEditing({ ...editing, back: e.target.value })} placeholder="Back" />
              <input className={INPUT} value={editing.hint ?? ''} onChange={(e) => setEditing({ ...editing, hint: e.target.value })} placeholder="Hint (optional)" />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm text-navy-300">
                  <input type="checkbox" checked={Boolean(editing.is_published)} onChange={(e) => setEditing({ ...editing, is_published: e.target.checked })} />
                  Publish for paid students
                </label>
                <input className={`${INPUT} w-28`} type="number" value={editing.ordinal ?? 0} onChange={(e) => setEditing({ ...editing, ordinal: Number(e.target.value) })} />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
                <Button variant="primary" size="sm" onClick={save} disabled={saving}><Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save card'}</Button>
              </div>
            </CardContent>
          </Card>
        )}

        {isLoading ? <Skeleton className="h-48 w-full" /> : isError ? (
          <ErrorState title="Could not load formula cards" description={error instanceof Error ? error.message : undefined} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
        ) : cards.length === 0 ? (
          <Card><CardContent className="py-10 text-center text-sm text-navy-400">No formula cards yet. Create the first one.</CardContent></Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {cards.map((card) => (
              <Card key={card.id}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-navy-400">{subjectMap.get(card.subject_id) || 'Subject'}</p>
                    <Badge variant={card.is_published ? 'success' : 'warning'}>{card.is_published ? 'Published' : 'Draft'}</Badge>
                  </div>
                  <p className="font-semibold text-white">{card.front}</p>
                  <p className="text-sm text-navy-300">{card.back}</p>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setEditing(card)}>Edit</Button>
                    <Button variant="ghost" size="sm" onClick={() => remove(card.id)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
