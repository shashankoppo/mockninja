import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { PublicLayout } from '@/layouts/PublicLayout';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { isMissingSchemaError } from '@/lib/schema-fallback';

export function UnsubscribePage() {
  const [params] = useSearchParams();
  const token = useMemo(() => (params.get('token') || '').trim(), [params]);
  const [status, setStatus] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const unsubscribe = async () => {
    if (token.length < 16) {
      setStatus('error');
      setMessage('This unsubscribe link is incomplete.');
      return;
    }
    setStatus('working');
    const { data, error } = await supabase.rpc('consume_mail_unsubscribe', { p_token: token });
    if (error) {
      setStatus('error');
      setMessage(isMissingSchemaError(error)
        ? 'Email preferences are not available on this server yet. Try again after the next update.'
        : error.message);
      return;
    }
    if (data !== true) {
      setStatus('error');
      setMessage('This unsubscribe link is invalid or has already been replaced.');
      return;
    }
    setStatus('done');
    setMessage('Engagement emails are off. Billing, guardian, and support mail will still be sent.');
  };

  return (
    <PublicLayout>
      <div className="container-app py-16">
        <div className="mx-auto max-w-lg rounded-2xl border border-white/10 bg-white/[.04] p-8 text-center">
          <Mail className="mx-auto h-8 w-8 text-govt-300" />
          <h1 className="mt-4 text-2xl font-bold text-white">Email preferences</h1>
          <p className="mt-2 text-sm text-navy-300">
            Stop practice and inactivity reminder emails. Account, payment, and support messages stay on.
          </p>
          {status === 'idle' || status === 'working' ? (
            <Button className="mt-6" variant="primary" onClick={() => void unsubscribe()} disabled={status === 'working'}>
              {status === 'working' ? 'Updating…' : 'Stop engagement emails'}
            </Button>
          ) : (
            <p className={`mt-6 text-sm ${status === 'done' ? 'text-emerald-300' : 'text-red-300'}`}>{message}</p>
          )}
          <p className="mt-6 text-xs text-navy-400">
            You can turn reminders back on later in <Link to="/settings" className="underline">Settings</Link>.
          </p>
        </div>
      </div>
    </PublicLayout>
  );
}
