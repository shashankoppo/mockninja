import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Mail, ShieldCheck, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

function isMinor(birthYear: number | null | undefined) {
  if (!birthYear) return false;
  return new Date().getFullYear() - birthYear < 18;
}

export function GuardianPendingPage() {
  const { profile, refreshProfile, signOut } = useAuth();
  const [email, setEmail] = useState(profile?.guardian_email || '');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setEmail(profile?.guardian_email || '');
  }, [profile?.guardian_email]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshProfile();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [refreshProfile]);

  if (profile?.role === 'ADMIN' || !isMinor(profile?.birth_year) || profile?.guardian_consent_at) {
    return <Navigate to={profile?.role === 'ADMIN' ? '/admin' : '/dashboard'} replace />;
  }

  const resend = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    const { data, error: fnError } = await supabase.functions.invoke('guardian-consent', {
      body: { guardian_email: email.trim() },
    });
    setLoading(false);
    if (fnError || data?.error) {
      setError(data?.error || fnError?.message || 'Could not send the guardian request.');
      return;
    }
    await refreshProfile();
    if (data?.already_approved) {
      setMessage('Guardian consent is already approved.');
      return;
    }
    setMessage(
      data?.emailed
        ? 'A new approval link was emailed to your parent or guardian.'
        : data?.email_configured
          ? 'The request was saved, but the approval email could not be sent. Try again in a few minutes.'
          : 'The request was saved. Email delivery is not configured on this server yet, so ask staff to confirm when the approval email can be sent.',
    );
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0d0e15] p-6">
      <Card className="w-full max-w-lg border-white/10 bg-[#11121c]">
        <CardContent className="space-y-5 p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white">Waiting for guardian approval</h1>
              <p className="text-sm text-navy-300">Practice stays locked until a parent or guardian approves this account.</p>
            </div>
          </div>
          {profile?.guardian_declined_at && (
            <div className="flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-500/10 p-3 text-sm text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                A parent or guardian declined this account. You can send a new request, or{' '}
                <Link to="/contact" className="font-semibold underline">contact support</Link>.
              </span>
            </div>
          )}
          <form onSubmit={(event) => void resend(event)} className="space-y-3">
            <label className="block text-sm text-navy-300">
              Guardian email
              <span className="relative mt-1 block">
                <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-400" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-white/5 py-2.5 pl-10 pr-3 text-sm text-white"
                />
              </span>
            </label>
            {error && <p className="text-sm text-red-300">{error}</p>}
            {message && <p className="text-sm text-emerald-200">{message}</p>}
            <Button type="submit" variant="primary" fullWidth loading={loading}>Resend approval request</Button>
          </form>
          <Button variant="outline" fullWidth onClick={() => void refreshProfile()}>Check approval status</Button>
          <Link to="/contact" className="block">
            <Button variant="secondary" fullWidth>Contact support</Button>
          </Link>
          <Button variant="ghost" fullWidth onClick={() => void signOut()}>Sign out</Button>
        </CardContent>
      </Card>
    </div>
  );
}
