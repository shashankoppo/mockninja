import { type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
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
  const year = new Date().getFullYear();
  if (birthYear > year || birthYear < year - 90) return true;
  return year - birthYear < 18;
}

const GUARDIAN_ALLOWED = ['/onboarding', '/guardian-pending'];

export function ProtectedRoute({ children, roles }: ProtectedRouteProps) {
  const { session, profile, profileError, loading, needsOnboarding, mfaPending, refreshProfile } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingScreen />;

  if (!session || mfaPending) {
    const next = `${location.pathname}${location.search}`;
    const loginTo = next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
    return <Navigate to={loginTo} state={{ from: next }} replace />;
  }

  if (profileError || !profile) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0d0e15] p-6">
        <ErrorState
          title="Couldn't load your account"
          description="The student portal stays closed until your profile loads. Try again, or sign in again if this continues."
          action={<Button variant="secondary" onClick={() => { void refreshProfile(); }}>Try again</Button>}
        />
      </div>
    );
  }

  if (profile.status === 'SUSPENDED') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0d0e15] p-6">
        <ErrorState
          title="This account is suspended"
          description="You cannot use the student or admin portal while this account is suspended. Contact support if you think this is a mistake."
          action={(
            <Link to="/contact">
              <Button variant="secondary">Contact support</Button>
            </Link>
          )}
        />
      </div>
    );
  }

  if (needsOnboarding && location.pathname !== '/onboarding') {
    const next = `${location.pathname}${location.search}`;
    const onboardingTo = next && next !== '/' ? `/onboarding?next=${encodeURIComponent(next)}` : '/onboarding';
    return <Navigate to={onboardingTo} replace />;
  }

  const pendingGuardian = Boolean(
    profile.role !== 'ADMIN'
    && isMinorProfile(profile.birth_year)
    && !profile.guardian_consent_at,
  );
  if (pendingGuardian && !GUARDIAN_ALLOWED.includes(location.pathname)) {
    return <Navigate to="/guardian-pending" replace />;
  }

  if (roles && !roles.includes(profile.role)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}
