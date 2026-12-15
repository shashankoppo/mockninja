import { Navigate } from 'react-router-dom';
import { LoadingScreen } from '@/components/auth/LoadingScreen';
import { useAuth } from '@/lib/auth';

export function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { session, loading, mfaPending } = useAuth();
  if (loading) return <LoadingScreen />;
  if (session && !mfaPending) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}
