import { type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth, type AppRole } from '@/lib/auth';
import { LoadingScreen } from '@/components/auth/LoadingScreen';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';

interface ProtectedRouteProps {
  children: ReactNode;
  roles?: AppRole[];
}

export function ProtectedRoute({ children, roles }: ProtectedRouteProps) {
  const { session, profile, loading, needsOnboarding, mfaPending, refreshProfile } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingScreen />;

  if (!session || mfaPending) {
    const next = `${location.pathname}${location.search}`;
    const loginTo = next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
    return <Navigate to={loginTo} state={{ from: next }} replace />;
  }

  if (needsOnboarding && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />;
  }

  if (roles && !profile) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0d0e15] p-6">
        <ErrorState
          title="Couldn't confirm your role"
          description="The admin console stays closed until your account role loads."
          action={<Button variant="secondary" onClick={() => { void refreshProfile(); }}>Try again</Button>}
        />
      </div>
    );
  }

  if (roles && profile && !roles.includes(profile.role)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}
