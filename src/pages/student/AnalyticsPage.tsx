import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { StudentLayout } from '@/layouts/StudentLayout';
import { PerformanceAnalytics } from '@/components/student/PerformanceAnalytics';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import { fetchHasPaidAccess } from '@/lib/revision';
import { ErrorState } from '@/components/common/ErrorState';

export function AnalyticsPage() {
  const { user } = useAuth();
  const { data: hasPaidAccess, isLoading, isError, refetch } = useQuery({
    queryKey: ['paid-access', user?.id],
    queryFn: () => fetchHasPaidAccess(user!.id),
    enabled: !!user,
  });

  return (
    <StudentLayout>
      <div className="space-y-4 sm:space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Performance Analytics</h1>
          <p className="text-sm text-navy-400">Detailed breakdown of your accuracy, speed, and subject-wise trends.</p>
        </div>
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : isError ? (
          <ErrorState title="Could not confirm plan access" action={<Button variant="secondary" onClick={() => { void refetch(); }}>Try again</Button>} />
        ) : hasPaidAccess ? (
          <PerformanceAnalytics />
        ) : (
          <Card className="border-white/10 bg-[#11121c]">
            <CardContent className="space-y-3 p-6">
              <p className="text-sm text-navy-300">Full performance analytics are included with a paid plan. Free practice results and the daily set stay available.</p>
              <Link to="/subscription">
                <Button>View plans</Button>
              </Link>
            </CardContent>
          </Card>
        )}
      </div>
    </StudentLayout>
  );
}
