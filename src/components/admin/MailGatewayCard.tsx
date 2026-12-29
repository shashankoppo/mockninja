import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Save } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { isMissingSchemaError } from '@/lib/schema-fallback';

interface MailStatus {
  resend_key_set: boolean;
  from_email: string;
  webhook_secret_set?: boolean;
  dispatch_secret_set?: boolean;
  dispatch_url?: string;
  webhook_url?: string;
}

const inputClass =
  'mt-1 w-full rounded-lg border border-navy-300 bg-white px-3 py-2 text-sm text-navy-900';

export function MailGatewayCard() {
  const queryClient = useQueryClient();
  const [apiKey, setApiKey] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [dispatchSecret, setDispatchSecret] = useState('');
  const [dispatchUrl, setDispatchUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-mail-settings'],
    queryFn: async () => {
      const { data: status, error: rpcError } = await supabase.rpc('admin_mail_settings_status');
      if (rpcError) throw rpcError;
      return status as MailStatus;
    },
  });

  const save = async () => {
    setSaving(true);
    const payload = {
      p_resend_api_key: apiKey,
      p_from_email: fromEmail.trim() || data?.from_email || '',
      p_resend_webhook_secret: webhookSecret,
      p_dispatch_secret: dispatchSecret,
      p_dispatch_url: dispatchUrl.trim() || data?.dispatch_url || '',
    };
    let { error: saveError } = await supabase.rpc('admin_save_mail_settings', payload);
    if (saveError && isMissingSchemaError(saveError)) {
      ({ error: saveError } = await supabase.rpc('admin_save_mail_settings', {
        p_resend_api_key: apiKey,
        p_from_email: fromEmail.trim() || data?.from_email || '',
      }));
    }
    setSaving(false);
    if (saveError) {
      toast.error(saveError.message);
      return;
    }
    setApiKey('');
    setWebhookSecret('');
    setDispatchSecret('');
    toast.success(apiKey.trim() || data?.resend_key_set
      ? 'Mail settings saved. Product emails can send after the queue is processed.'
      : 'From address saved. Add the Resend API key before mail can leave.');
    void queryClient.invalidateQueries({ queryKey: ['admin-mail-settings'] });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Mail className="h-4 w-4" aria-hidden /> Resend mail
        </CardTitle>
        <CardDescription>
          Paste the Resend API key used for billing, support, and guardian emails. Secrets stay on the server and are never shown again.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <Skeleton className="h-24 w-full" />}
        {isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-red-700">
              Mail settings are not available yet. Apply the latest migrations, then refresh this page.
            </p>
            <p className="text-xs text-navy-500">{error instanceof Error ? error.message : 'Could not load mail settings.'}</p>
            <button type="button" className="text-sm font-medium text-govt-600 underline" onClick={() => refetch()}>
              Try again
            </button>
          </div>
        )}
        {data && (
          <>
            <div className="flex flex-wrap gap-2">
              <span className={data.resend_key_set ? 'rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800' : 'rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800'}>
                {data.resend_key_set ? 'Resend key saved' : 'Resend key missing'}
              </span>
              <span className={data.webhook_secret_set ? 'rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800' : 'rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800'}>
                {data.webhook_secret_set ? 'Bounce webhook saved' : 'Bounce webhook missing'}
              </span>
              <span className={data.dispatch_secret_set ? 'rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800' : 'rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800'}>
                {data.dispatch_secret_set ? 'Dispatch secret saved' : 'Dispatch secret missing'}
              </span>
            </div>
            <label className="block text-xs text-navy-500">
              Resend API key
              <input
                className={inputClass}
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                autoComplete="new-password"
                placeholder={data.resend_key_set ? 'Leave blank to keep the saved key' : 'Paste the Resend API key'}
              />
            </label>
            <label className="block text-xs text-navy-500">
              From address
              <input
                className={inputClass}
                value={fromEmail || data.from_email}
                onChange={(event) => setFromEmail(event.target.value)}
                autoComplete="off"
                placeholder="Mock Ninja <noreply@mockninja.in>"
              />
            </label>
            <label className="block text-xs text-navy-500">
              Resend webhook secret
              <input
                className={inputClass}
                type="password"
                value={webhookSecret}
                onChange={(event) => setWebhookSecret(event.target.value)}
                autoComplete="new-password"
                placeholder={data.webhook_secret_set ? 'Leave blank to keep the saved secret' : 'Paste the Resend signing secret'}
              />
            </label>
            <p className="text-xs text-navy-500">
              In Resend, point the webhook to {data.webhook_url || 'https://supabase.mockninja.in/functions/v1/resend-webhook'} and subscribe to bounced, complained, and delivered events.
            </p>
            <label className="block text-xs text-navy-500">
              Mail dispatch secret
              <input
                className={inputClass}
                type="password"
                value={dispatchSecret}
                onChange={(event) => setDispatchSecret(event.target.value)}
                autoComplete="new-password"
                placeholder={data.dispatch_secret_set ? 'Leave blank to keep the saved secret' : 'At least 16 characters'}
              />
            </label>
            <label className="block text-xs text-navy-500">
              Mail dispatch URL
              <input
                className={inputClass}
                value={dispatchUrl || data.dispatch_url || ''}
                onChange={(event) => setDispatchUrl(event.target.value)}
                autoComplete="off"
                placeholder="https://supabase.mockninja.in/functions/v1/mail-dispatch"
              />
            </label>
            <p className="text-xs text-navy-500">
              The dispatch secret lets the database flush the outbox every 15 minutes without waiting for a student or admin page visit.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link className="text-sm font-medium text-govt-700 underline" to="/admin/mail">Open mail outbox</Link>
              <Button variant="primary" size="sm" onClick={() => void save()} disabled={saving}>
                <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save mail settings'}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
