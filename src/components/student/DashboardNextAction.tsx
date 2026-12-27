import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Clock, Flame, NotebookPen, Play } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

function istDateKey(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

export function DashboardNextAction({
  resumeAttempt,
  lastAttemptId,
  wrongCount,
}: {
  resumeAttempt?: { id: string; mock_test?: { title?: string } | null } | null;
  lastAttemptId?: string | null;
  wrongCount: number;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const today = istDateKey();

  const { data: daily } = useQuery({
    queryKey: ['dashboard-next-daily', user?.id, today],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase
        .from('user_daily_mocks')
        .select('mock_test_id, for_date')
        .eq('user_id', user.id)
        .eq('for_date', today)
        .maybeSingle();
      if (error) throw error;
      if (!data) return { ready: false, submitted: false, attemptId: null as string | null };
      const { data: attempt, error: attemptError } = await supabase
        .from('attempts')
        .select('id, status')
        .eq('user_id', user.id)
        .eq('mock_test_id', data.mock_test_id)
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (attemptError) throw attemptError;
      return {
        ready: true,
        submitted: attempt?.status === 'SUBMITTED',
        attemptId: attempt?.id ?? null,
        inProgress: attempt?.status === 'IN_PROGRESS',
      };
    },
    enabled: !!user,
  });

  const next = (() => {
    if (resumeAttempt?.id) {
      return {
        eyebrow: 'Continue where you left off',
        title: resumeAttempt.mock_test?.title || 'Resume your open test',
        description: 'Your answers are saved. Finish this paper before starting something new.',
        action: 'Resume test',
        icon: Clock,
        onClick: () => navigate(`/exam/${resumeAttempt.id}`),
      };
    }
    if (daily?.inProgress && daily.attemptId) {
      return {
        eyebrow: "Today's practice",
        title: 'Finish today’s daily set',
        description: 'You already started today’s practice. Resume it to keep the streak.',
        action: 'Resume daily practice',
        icon: Flame,
        onClick: () => navigate(`/exam/${daily.attemptId}`),
      };
    }
    if (!daily?.submitted) {
      return {
        eyebrow: 'Next step',
        title: daily?.ready ? 'Start today’s daily practice' : 'Open today’s daily practice',
        description: 'A short set for today. This stays available on every plan.',
        action: 'Start daily practice',
        icon: Flame,
        onClick: () => navigate('/dpp'),
      };
    }
    if (wrongCount > 0) {
      return {
        eyebrow: 'Review',
        title: `Retry ${wrongCount} mistake${wrongCount === 1 ? '' : 's'}`,
        description: 'Turn the questions you missed into the next practice set.',
        action: 'Open mistake notebook',
        icon: NotebookPen,
        onClick: () => navigate('/mistake-notebook'),
      };
    }
    if (lastAttemptId) {
      return {
        eyebrow: 'Keep going',
        title: 'Take the next mock test',
        description: 'Today’s practice is done. Sit another paper while the material is fresh.',
        action: 'Browse mock tests',
        icon: Play,
        onClick: () => navigate('/mocks'),
      };
    }
    return {
      eyebrow: 'Start here',
      title: 'Take your first mock test',
      description: 'Sit a free paper, then review the questions that cost marks.',
      action: 'Browse mock tests',
      icon: Play,
      onClick: () => navigate('/mocks'),
    };
  })();

  const Icon = next.icon;

  return (
    <Card className="overflow-hidden border-govt-400/30 bg-govt-500/10">
      <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-govt-500/20 text-govt-300">
            <Icon className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-govt-300">{next.eyebrow}</p>
            <h2 className="mt-1 text-base font-bold text-white">{next.title}</h2>
            <p className="mt-1 text-sm text-navy-300">{next.description}</p>
          </div>
        </div>
        <Button variant="primary" className="shrink-0" onClick={next.onClick}>
          {next.action}
          <ArrowRight className="h-4 w-4" />
        </Button>
      </CardContent>
    </Card>
  );
}
