import { type ReactNode } from 'react';
import { LoadingScreen } from '@/components/auth/LoadingScreen';
import { PublicLayout } from '@/layouts/PublicLayout';
import { StudentLayout } from '@/layouts/StudentLayout';
import { useAuth } from '@/lib/auth';

export function PortalOrPublicLayout({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (session) return <StudentLayout>{children}</StudentLayout>;
  return <PublicLayout>{children}</PublicLayout>;
}
