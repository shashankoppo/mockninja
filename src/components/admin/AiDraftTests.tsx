import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { toast } from '@/lib/toast';
import { inspectMockPublish, mockPublishBlocker, publishLinkedReviewQuestions, publishMockTest } from '@/lib/admin-mock-publish';
import { relationCount } from '@/lib/nested';

interface DraftTest {
  id: string;
  title: string;
  category: string;
  duration_min: number;
  question_count: number;
}

export function AiDraftTests() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data: tests = [], isLoading, error, refetch } = useQuery({
    queryKey: ['admin-ai-draft-tests'],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from('mock_tests')
        .select('id, title, category, duration_min, mock_test_questions(count)')
        .eq('status', 'DRAFT')
        .eq('kind', 'AI_STUDIO')
        .eq('visibility', 'PUBLIC')
        .order('created_at', { ascending: false })
        .limit(50);
      if (queryError) throw queryError;
      return (data ?? []).map((row) => ({
        id: row.id as string,
        title: row.title as string,
        category: row.category as string,
        duration_min: row.duration_min as number,
        question_count: relationCount(row.mock_test_questions as { count: number }[] | { count: number } | null),
      })) as DraftTest[];
    },
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-ai-draft-tests'] });
    queryClient.invalidateQueries({ queryKey: ['mock-tests'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-review-queue'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ai-review-badge'] });
    queryClient.invalidateQueries({ queryKey: ['admin-queue'] });
  };

  const publish = async (test: DraftTest) => {
    setBusyId(test.id);
    try {
      const inspection = await inspectMockPublish(test.id);
      if (inspection.publishable.length > 0) {
        const confirmed = window.confirm(
          `${inspection.publishable.length} question(s) on “${test.title}” are still in review. Publish those questions and then publish the test?`,
        );
        if (!confirmed) return;
        await publishLinkedReviewQuestions(test.id, user?.id);
      }
      const next = await inspectMockPublish(test.id);
      const blocker = mockPublishBlocker(next);
      if (blocker) throw new Error(blocker);
      await publishMockTest(test.id);
      toast.success(`Published “${test.title}”`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not publish this test');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Draft tests ready to publish</CardTitle>
          <p className="mt-1 text-sm text-navy-400">AI tests stay hidden until their questions are published and the test itself is published.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()}>Refresh</Button>
          <Link to="/admin/mocks?status=DRAFT" className="inline-flex h-9 items-center rounded-lg border border-white/10 px-3 text-xs font-semibold text-navy-100 hover:bg-white/10">
            Open mock builder
          </Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <Skeleton className="h-24 w-full" />}
        {error && <p className="text-sm text-red-300">{(error as Error).message}</p>}
        {!isLoading && tests.length === 0 && (
          <p className="text-sm text-navy-400">No AI draft tests are waiting to be published.</p>
        )}
        {tests.map((test) => (
          <div key={test.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{test.title}</p>
              <p className="text-xs text-navy-400">{test.category} · {test.duration_min} min · {test.question_count} questions</p>
            </div>
            <Button variant="primary" size="sm" onClick={() => publish(test)} disabled={busyId === test.id || test.question_count < 1}>
              {busyId === test.id ? 'Publishing…' : 'Review and publish'}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
