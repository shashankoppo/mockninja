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

interface ChapterOption {
  id: number;
  name: string;
  class_level: number;
  subject: { name: string } | { name: string }[] | null;
}

interface NoteRow {
  id: string;
  chapter_id: number;
  title: string;
  body: string;
  ordinal: number;
  is_published: boolean;
}

const INPUT = 'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white focus:border-govt-400 focus:outline-none';

function subjectName(subject: ChapterOption['subject']) {
  if (!subject) return 'Subject';
  return Array.isArray(subject) ? subject[0]?.name || 'Subject' : subject.name;
}

export function AdminRevisionNotesPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Partial<NoteRow> | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: chapters = [] } = useQuery({
    queryKey: ['admin-note-chapters'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chapters')
        .select('id, name, class_level, subject:subject_id(name)')
        .order('id');
      if (error) throw error;
      return (data || []) as ChapterOption[];
    },
  });

  const { data: notes = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-revision-notes'],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from('revision_notes')
        .select('id, chapter_id, title, body, ordinal, is_published')
        .order('chapter_id')
        .order('ordinal');
      if (queryError) throw queryError;
      return (data || []) as NoteRow[];
    },
  });

  const chapterMap = useMemo(() => new Map(chapters.map((chapter) => [chapter.id, chapter])), [chapters]);

  const save = async () => {
    if (!editing?.title?.trim() || !editing.body?.trim() || !editing.chapter_id) {
      toast.error('Chapter, title, and notes are required.');
      return;
    }
    setSaving(true);
    const payload = {
      chapter_id: Number(editing.chapter_id),
      title: editing.title.trim(),
      body: editing.body.trim(),
      ordinal: Number(editing.ordinal) || 0,
      is_published: Boolean(editing.is_published),
      updated_at: new Date().toISOString(),
    };
    const result = editing.id
      ? await supabase.from('revision_notes').update(payload).eq('id', editing.id)
      : await supabase.from('revision_notes').insert(payload);
    setSaving(false);
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    toast.success(editing.id ? 'Note updated' : 'Note created');
    setEditing(null);
    queryClient.invalidateQueries({ queryKey: ['admin-revision-notes'] });
    queryClient.invalidateQueries({ queryKey: ['revision-notes'] });
  };

  const remove = async (id: string) => {
    const { error: deleteError } = await supabase.from('revision_notes').delete().eq('id', id);
    if (deleteError) {
      toast.error(deleteError.message);
      return;
    }
    toast.success('Note deleted');
    queryClient.invalidateQueries({ queryKey: ['admin-revision-notes'] });
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Chapter notes</h1>
            <p className="text-sm text-navy-400">Write revision notes and publish them for paid students.</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setEditing({ chapter_id: chapters[0]?.id, title: '', body: '', ordinal: notes.length + 1, is_published: false })}>
            <Plus className="h-4 w-4" /> New note
          </Button>
        </div>

        {editing && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{editing.id ? 'Edit note' : 'New note'}</CardTitle>
              <CardDescription>Unpublished notes stay hidden from students.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <select className={INPUT} value={editing.chapter_id ?? ''} onChange={(e) => setEditing({ ...editing, chapter_id: Number(e.target.value) })}>
                {chapters.map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>{subjectName(chapter.subject)} · Class {chapter.class_level} · {chapter.name}</option>
                ))}
              </select>
              <input className={INPUT} value={editing.title ?? ''} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Note title" />
              <textarea className={INPUT} rows={8} value={editing.body ?? ''} onChange={(e) => setEditing({ ...editing, body: e.target.value })} placeholder="Write the chapter notes. Separate paragraphs with a blank line." />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm text-navy-300">
                  <input type="checkbox" checked={Boolean(editing.is_published)} onChange={(e) => setEditing({ ...editing, is_published: e.target.checked })} />
                  Publish for paid students
                </label>
                <input className={`${INPUT} w-28`} type="number" value={editing.ordinal ?? 0} onChange={(e) => setEditing({ ...editing, ordinal: Number(e.target.value) })} />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
                <Button variant="primary" size="sm" onClick={save} disabled={saving}><Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save note'}</Button>
              </div>
            </CardContent>
          </Card>
        )}

        {isLoading ? <Skeleton className="h-48 w-full" /> : isError ? (
          <ErrorState title="Could not load revision notes" description={error instanceof Error ? error.message : undefined} action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
        ) : notes.length === 0 ? (
          <Card><CardContent className="py-10 text-center text-sm text-navy-400">No chapter notes yet. Create the first one.</CardContent></Card>
        ) : (
          <div className="space-y-3">
            {notes.map((note) => {
              const chapter = chapterMap.get(note.chapter_id);
              return (
                <Card key={note.id}>
                  <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4">
                    <div>
                      <p className="font-semibold text-white">{note.title}</p>
                      <p className="text-xs text-navy-400">{chapter ? `${subjectName(chapter.subject)} · ${chapter.name}` : `Chapter ${note.chapter_id}`}</p>
                      <p className="mt-2 line-clamp-2 text-sm text-navy-300">{note.body}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={note.is_published ? 'success' : 'warning'}>{note.is_published ? 'Published' : 'Draft'}</Badge>
                      <Button variant="outline" size="sm" onClick={() => setEditing(note)}>Edit</Button>
                      <Button variant="ghost" size="sm" onClick={() => remove(note.id)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
