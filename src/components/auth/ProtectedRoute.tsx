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

function isMinorProfile(birthYear: number | null | undefined) {
  if (!birthYear) return false;
  return new Date().getFullYear() - birthYear < 18;
}

const GUARDIAN_ALLOWED = ['/onboarding', '/guardian-pending', '/settings', '/account'];

export function ProtectedRoute({ children, roles }: ProtectedRouteProps) {
  const { session, profile, loading, needsOnboarding, mfaPending, refreshProfile } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingScreen />;

  if (!session || mfaPending) {
    const next = `${location.pathname}${location.search}`;
    const loginTo = next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
    return <Navigate to={loginTo} state={{ from: next }} replace />;
  }

  if (profile?.status === 'SUSPENDED' && profile.role !== 'ADMIN') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0d0e15] p-6">
        <ErrorState
          title="This account is suspended"
          description="You cannot use the student or admin portal while this account is suspended. Contact support if you think this is a mistake."
        />
      </div>
    );
  }

  if (needsOnboarding && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />;
  }

  const pendingGuardian = Boolean(
    profile
    && profile.role !== 'ADMIN'
    && isMinorProfile(profile.birth_year)
    && !profile.guardian_consent_at,
  );
  if (pendingGuardian && !GUARDIAN_ALLOWED.includes(location.pathname)) {
    return <Navigate to="/guardian-pending" replace />;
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
