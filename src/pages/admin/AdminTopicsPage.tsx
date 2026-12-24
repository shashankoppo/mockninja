import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookMarked, Plus, Search, Pencil, Trash2, X, Loader2, AlertCircle, ChevronUp, ChevronDown } from 'lucide-react';
import { AdminLayout } from '@/layouts/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { supabase } from '@/lib/supabase';

interface Subject {
  id: number;
  name: string;
}

interface Chapter {
  id: number;
  subject_id: number;
  name: string;
  class_level: number;
  ordinal: number;
}

export function AdminTopicsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState<number | 'all'>('all');
  const [subjectName, setSubjectName] = useState('');
  const [renamingSubject, setRenamingSubject] = useState<Subject | null>(null);
  const [addingSubject, setAddingSubject] = useState(false);
  const [editing, setEditing] = useState<Chapter | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [chapterName, setChapterName] = useState('');
  const [classLevel, setClassLevel] = useState(11);
  const [subjectId, setSubjectId] = useState<number | null>(null);
  const [ordinal, setOrdinal] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: subjects, isLoading: subjectsLoading, isError: subjectsError, error: subjectsLoadError, refetch: refetchSubjects } = useQuery({
    queryKey: ['subjects'],
    queryFn: async () => {
      const { data, error } = await supabase.from('subjects').select('id, name').order('id');
      if (error) throw error;
      return data as Subject[];
    },
  });

  const { data: questionCounts = {} } = useQuery({
    queryKey: ['chapter-question-counts'],
    queryFn: async () => {
      const { data, error } = await supabase.from('questions').select('chapter_id');
      if (error) throw error;
      const counts: Record<number, number> = {};
      for (const row of data ?? []) {
        const id = row.chapter_id as number;
        counts[id] = (counts[id] ?? 0) + 1;
      }
      return counts;
    },
  });

  const { data: chapters, isLoading: chaptersLoading, isError: chaptersError, error: chaptersLoadError, refetch: refetchChapters } = useQuery({
    queryKey: ['chapters-admin'],
    queryFn: async () => {
      const { data, error } = await supabase.from('chapters').select('id, subject_id, name, class_level, ordinal').order('subject_id').order('ordinal');
      if (error) throw error;
      return data as Chapter[];
    },
  });

  const handleSave = async () => {
    if (!chapterName.trim()) return;
    setError(null);
    setSaving(true);

    try {
      if (editing) {
        const { error } = await supabase
          .from('chapters')
          .update({ name: chapterName.trim(), class_level: classLevel, ordinal, subject_id: subjectId ?? editing.subject_id })
          .eq('id', editing.id);
        if (error) throw error;
      } else if (adding !== null) {
        const nextId = (chapters ?? []).reduce((max, chapter) => Math.max(max, chapter.id), 0) + 1;
        const targetSubject = subjectId ?? adding;
        const nextOrdinal = (chapters ?? []).filter((chapter) => chapter.subject_id === targetSubject).reduce((max, chapter) => Math.max(max, chapter.ordinal), 0) + 1;
        const { error } = await supabase
          .from('chapters')
          .insert({ id: nextId, subject_id: targetSubject, name: chapterName.trim(), class_level: classLevel, ordinal: ordinal || nextOrdinal });
        if (error) throw error;
      }
      queryClient.invalidateQueries({ queryKey: ['chapters-admin'] });
      setEditing(null);
      setAdding(null);
      setChapterName('');
      setOrdinal(0);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<Chapter | null>(null);

  const handleDelete = async (chapter: Chapter) => {
    const { error } = await supabase.from('chapters').delete().eq('id', chapter.id);
    if (error) {
      setError(error.message);
      return;
    }
    queryClient.invalidateQueries({ queryKey: ['chapters-admin'] });
  };

  const openEdit = (ch: Chapter) => {
    setEditing(ch);
    setAdding(null);
    setChapterName(ch.name);
    setClassLevel(ch.class_level);
    setSubjectId(ch.subject_id);
    setOrdinal(ch.ordinal);
  };

  const saveSubject = async () => {
    const name = subjectName.trim();
    if (!name) return;
    setSaving(true);
    setError(null);
    try {
      if (renamingSubject) {
        const { error: updateError } = await supabase.from('subjects').update({ name }).eq('id', renamingSubject.id);
        if (updateError) throw updateError;
      } else {
        const nextId = (subjects ?? []).reduce((max, subject) => Math.max(max, subject.id), 0) + 1;
        const { error: insertError } = await supabase.from('subjects').insert({ id: nextId, name });
        if (insertError) throw insertError;
      }
      queryClient.invalidateQueries({ queryKey: ['subjects'] });
      setRenamingSubject(null);
      setAddingSubject(false);
      setSubjectName('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'The subject could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const moveChapter = async (chapter: Chapter, direction: -1 | 1) => {
    const siblings = (chapters ?? [])
      .filter((item) => item.subject_id === chapter.subject_id)
      .sort((a, b) => a.ordinal - b.ordinal || a.id - b.id);
    const index = siblings.findIndex((item) => item.id === chapter.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) return;
    const next = siblings.slice();
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    const results = await Promise.all(next.map((item, position) => supabase.from('chapters').update({ ordinal: position + 1 }).eq('id', item.id)));
    const failed = results.find((result) => result.error);
    if (failed?.error) setError(failed.error.message);
    queryClient.invalidateQueries({ queryKey: ['chapters-admin'] });
  };

  const openAdd = (subjectIdValue: number) => {
    setAdding(subjectIdValue);
    setEditing(null);
    setChapterName('');
    setClassLevel(11);
    setSubjectId(subjectIdValue);
    setOrdinal(0);
  };

  const closeModal = () => {
    setEditing(null);
    setAdding(null);
    setChapterName('');
  };

  const filteredChapters = (chapters || []).filter((ch) => {
    if (classFilter !== 'all' && ch.class_level !== classFilter) return false;
    return !search || ch.name.toLowerCase().includes(search.toLowerCase());
  });

  const chaptersBySubject = (subjectId: number) =>
    filteredChapters.filter((ch) => ch.subject_id === subjectId);

  const loading = subjectsLoading || chaptersLoading;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">{t('admin.topicsTitle' as string) || 'Topics'}</h1>
            <p className="text-sm text-navy-400">Subjects and chapters are the map every mock, DPP, and AI paper is built from.</p>
          </div>
          <Button variant="primary" onClick={() => { setAddingSubject(true); setRenamingSubject(null); setSubjectName(''); }}>
            <Plus className="h-4 w-4" /> Add subject
          </Button>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[.04] px-4 py-3 text-sm text-navy-300">
          Keep chapter names stable — questions, mocks, and student practice all key off this list. Reorder with the arrows; rename without changing IDs.
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 11, 12] as const).map((level) => (
              <button key={String(level)} type="button" onClick={() => setClassFilter(level)} className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${classFilter === level ? 'bg-govt-600 text-white' : 'bg-white/5 text-navy-300 hover:bg-white/10'}`}>
                {level === 'all' ? 'All classes' : `Class ${level}`}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
            <input
              type="text"
              placeholder="Search chapters..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-white/5 py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-navy-500 focus:border-govt-500 focus:outline-none focus:ring-1 focus:ring-govt-500"
            />
          </div>
        </div>

        {subjectsError || chaptersError ? (
          <ErrorState title="Could not load topics" description={(subjectsLoadError instanceof Error ? subjectsLoadError.message : chaptersLoadError instanceof Error ? chaptersLoadError.message : undefined)} action={<Button variant="secondary" onClick={() => { void refetchSubjects(); void refetchChapters(); }}>Try again</Button>} />
        ) : loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => <Skeleton key={i} className="h-40 w-full" />)}
          </div>
        ) : (
          <div className="space-y-4">
            {(subjects || []).filter((subj) => (search === '' && classFilter === 'all') || chaptersBySubject(subj.id).length > 0).map((subj) => {
              const subjChapters = chaptersBySubject(subj.id).sort((a, b) => a.ordinal - b.ordinal || a.id - b.id);
              return (
                <Card key={subj.id}>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <BookMarked className="h-5 w-5 text-govt-600" />
                        <CardTitle className="text-lg">{subj.name}</CardTitle>
                        <Badge variant="neutral">{subjChapters.length} chapters</Badge>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" onClick={() => { setRenamingSubject(subj); setAddingSubject(false); setSubjectName(subj.name); }}>
                          <Pencil className="h-4 w-4" /> Rename
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => openAdd(subj.id)}>
                          <Plus className="h-4 w-4" /> Add Chapter
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {subjChapters.length === 0 ? (
                      <p className="py-4 text-center text-sm text-navy-400">No chapters yet. Click "Add Chapter" to create one.</p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {subjChapters.map((ch) => (
                          <div key={ch.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 p-3">
                            <div className="min-w-0">
                              <span className="block truncate text-sm font-medium text-white">{ch.name}</span>
                              <div className="mt-0.5 text-xs text-navy-400">Class {ch.class_level} · {questionCounts[ch.id] ?? 0} questions</div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button type="button" aria-label={`Move ${ch.name} up`} onClick={() => moveChapter(ch, -1)} className="rounded p-1.5 text-navy-300 hover:bg-white/10">
                                <ChevronUp className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" aria-label={`Move ${ch.name} down`} onClick={() => moveChapter(ch, 1)} className="rounded p-1.5 text-navy-300 hover:bg-white/10">
                                <ChevronDown className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" aria-label={`Edit ${ch.name}`} onClick={() => openEdit(ch)} className="rounded p-1.5 text-navy-300 hover:bg-white/10">
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" aria-label={`Delete ${ch.name}`} onClick={() => setDeleteTarget(ch)} className="rounded p-1.5 text-red-300 hover:bg-red-500/10">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Add/Edit modal */}
      {(editing || adding !== null) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={closeModal}>
          <div
            className="w-full max-w-md rounded-xl border border-white/10 bg-[#11121c] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">
                {editing ? 'Edit Chapter' : 'Add Chapter'}
              </h2>
              <button onClick={closeModal}>
                <X className="h-5 w-5 text-navy-500" />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-navy-200">Chapter Name</label>
                <input
                  type="text"
                  value={chapterName}
                  onChange={(e) => setChapterName(e.target.value)}
                  className="w-full rounded-lg border border-navy-300 px-3 py-2 text-sm focus:border-govt-500 focus:outline-none focus:ring-1 focus:ring-govt-500"
                  placeholder="e.g. Kinematics"
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium text-navy-200">Subject</label>
                  <select value={subjectId ?? ''} onChange={(e) => setSubjectId(Number(e.target.value))} className="mb-3 w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white focus:border-govt-500 focus:outline-none">
                    {(subjects ?? []).map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
                  </select>
                  <label className="mb-1 block text-sm font-medium text-navy-200">Class Level</label>
                  <select
                    value={classLevel}
                    onChange={(e) => setClassLevel(Number(e.target.value))}
                    className="w-full rounded-lg border border-navy-300 px-3 py-2 text-sm focus:border-govt-500 focus:outline-none"
                  >
                    <option value={11}>Class 11</option>
                    <option value={12}>Class 12</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-navy-200">Order</label>
                  <input
                    type="number"
                    value={ordinal}
                    onChange={(e) => setOrdinal(Number(e.target.value))}
                    className="w-full rounded-lg border border-navy-300 px-3 py-2 text-sm focus:border-govt-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="outline" onClick={closeModal}>Cancel</Button>
              <Button variant="primary" onClick={handleSave} disabled={saving || !chapterName.trim()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? 'Save Changes' : 'Add Chapter'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {(addingSubject || renamingSubject) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => { setAddingSubject(false); setRenamingSubject(null); }}>
          <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#11121c] p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-white">{renamingSubject ? 'Rename subject' : 'Add subject'}</h2>
            <input value={subjectName} onChange={(e) => setSubjectName(e.target.value)} className="mt-4 w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white" placeholder="Physics" autoFocus />
            <div className="mt-4 flex justify-end gap-3">
              <Button variant="outline" onClick={() => { setAddingSubject(false); setRenamingSubject(null); }}>Cancel</Button>
              <Button variant="primary" onClick={saveSubject} disabled={saving || !subjectName.trim()}>{renamingSubject ? 'Save' : 'Add subject'}</Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && handleDelete(deleteTarget)}
        title="Delete chapter"
        message={deleteTarget ? `Delete "${deleteTarget.name}"? This also deletes its ${questionCounts[deleteTarget.id] ?? 0} questions.` : ''}
        confirmLabel="Delete"
        destructive
      />
    </AdminLayout>
  );
}
