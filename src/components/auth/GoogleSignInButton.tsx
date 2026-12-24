import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { rememberPostLoginPath } from '@/lib/post-login';

interface GoogleSignInButtonProps {
  onError: (message: string) => void;
  returnTo?: string;
}

export function GoogleSignInButton({ onError, returnTo }: GoogleSignInButtonProps) {
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    setLoading(true);
    if (returnTo) rememberPostLoginPath(returnTo);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/` },
    });
    if (error) {
      setLoading(false);
      onError(error.message);
    }
  };

  return (
    <Button type="button" variant="outline" fullWidth loading={loading} onClick={handleClick}>
      Continue with Google
    </Button>
  );
}
