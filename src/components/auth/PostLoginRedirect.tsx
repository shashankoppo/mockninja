import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { homePathForRole, useAuth } from '@/lib/auth';
import { takePostLoginPath } from '@/lib/post-login';

export function PostLoginRedirect() {
  const navigate = useNavigate();
  const { session, profile, loading, mfaPending } = useAuth();

  useEffect(() => {
    if (loading || !session || mfaPending) return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('next') || '';
    const next = takePostLoginPath() || (fromUrl.startsWith('/') && !fromUrl.startsWith('//') ? fromUrl : '');
    if (!next) return;
    const dest = next.startsWith('/admin') && profile?.role !== 'ADMIN'
      ? homePathForRole(profile?.role)
      : next;
    navigate(dest, { replace: true });
  }, [loading, session, profile, mfaPending, navigate]);

  return null;
}
