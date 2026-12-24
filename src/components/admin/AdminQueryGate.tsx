import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';

interface AdminQueryGateProps {
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  loadingFallback?: ReactNode;
  children: ReactNode;
}

export function AdminQueryGate({
  isLoading,
  isError,
  error,
  onRetry,
  isEmpty,
  emptyTitle = 'Nothing here yet',
  emptyDescription,
  loadingFallback,
  children,
}: AdminQueryGateProps) {
  if (isLoading) return <>{loadingFallback ?? <Skeleton className="h-64 w-full" />}</>;
  if (isError) {
    return (
      <ErrorState
        title="Could not load this page"
        description={error instanceof Error ? error.message : 'The request failed. Nothing was invented to fill the gap.'}
        action={onRetry ? <Button variant="secondary" onClick={onRetry}>Try again</Button> : undefined}
      />
    );
  }
  if (isEmpty) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }
  return <>{children}</>;
}
