import { Navigate } from 'react-router-dom';
import { LoadingScreen } from '@/components/auth/LoadingScreen';
import { homePathForRole, useAuth } from '@/lib/auth';

export function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { session, profile, loading, mfaPending } = useAuth();
  if (loading) return <LoadingScreen />;
  if (session && !mfaPending) return <Navigate to={homePathForRole(profile?.role)} replace />;
  return <>{children}</>;
}
