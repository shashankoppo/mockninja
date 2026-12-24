import { Navigate, useSearchParams } from 'react-router-dom';
import { LoadingScreen } from '@/components/auth/LoadingScreen';
import { homePathForRole, useAuth } from '@/lib/auth';
import { isSafeInternalPath } from '@/lib/post-login';

export function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { session, profile, loading, mfaPending } = useAuth();
  const [searchParams] = useSearchParams();
  if (loading) return <LoadingScreen />;
  if (session && !mfaPending) {
    const next = searchParams.get('next') || '';
    const safeNext = isSafeInternalPath(next) ? next : '';
    const dest = !safeNext || safeNext === '/' || (safeNext.startsWith('/admin') && profile?.role !== 'ADMIN')
      ? homePathForRole(profile?.role)
      : safeNext;
    return <Navigate to={dest} replace />;
  }
  return <>{children}</>;
}
