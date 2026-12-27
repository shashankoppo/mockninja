import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { rememberPostLoginPath } from '@/lib/post-login';
import { fetchAuthProviderSettings } from '@/lib/auth-settings';

interface GoogleSignInButtonProps {
  onError: (message: string) => void;
  returnTo?: string;
}

export function GoogleSignInButton({ onError, returnTo }: GoogleSignInButtonProps) {
  const [loading, setLoading] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let mounted = true;
    void fetchAuthProviderSettings().then((settings) => {
      if (!mounted) return;
      setEnabled(settings.googleEnabled);
      setChecked(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  if (!checked || !enabled) return null;

  const divider = (
    <div className="my-5 flex items-center gap-3 text-xs text-navy-400">
      <span className="h-px flex-1 bg-current opacity-20" />
      or
      <span className="h-px flex-1 bg-current opacity-20" />
    </div>
  );

  const handleClick = async () => {
    setLoading(true);
    const next = returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '';
    if (next) rememberPostLoginPath(next);
    const redirectTo = next
      ? `${window.location.origin}/?next=${encodeURIComponent(next)}`
      : `${window.location.origin}/`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    if (error) {
      setLoading(false);
      onError(error.message);
    }
  };

  return (
    <>
      {divider}
      <Button type="button" variant="outline" fullWidth loading={loading} onClick={handleClick}>
        Continue with Google
      </Button>
    </>
  );
}
