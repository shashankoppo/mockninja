import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { homePathForRole, useAuth } from '@/lib/auth';
import { takePostLoginPath } from '@/lib/post-login';

export function PostLoginRedirect() {
  const navigate = useNavigate();
  const { session, profile, loading, mfaPending } = useAuth();

  useEffect(() => {
    if (loading || !session || mfaPending) return;
    const next = takePostLoginPath();
    if (!next) return;
    const dest = next.startsWith('/admin') && profile?.role !== 'ADMIN'
      ? homePathForRole(profile?.role)
      : next;
    navigate(dest, { replace: true });
  }, [loading, session, profile, mfaPending, navigate]);

  return null;
}
