import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Save, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { isMissingSchemaError } from '@/lib/schema-fallback';
import { useAdminMailStatus } from '@/lib/admin-status';
import { AdminInlineError, AdminPanel, AdminStepNumber, AdminTag, errorMessage } from '@/components/admin/AdminUi';

const FUNCTIONS_URL = `${(import.meta.env.VITE_SUPABASE_URL || 'https://supabase.mockninja.in').replace(/\/$/, '')}/functions/v1`;
const inputClass = 'mt-1 w-full rounded-lg border px-3 py-2 text-sm';

function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function MailGatewayCard() {
  const queryClient = useQueryClient();
  const [apiKey, setApiKey] = useState('');
  const [fromEmail, setFromEmail] = useState<string | null>(null);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [dispatchSecret, setDispatchSecret] = useState('');
  const [dispatchUrl, setDispatchUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { data, isLoading, isError, error, refetch } = useAdminMailStatus();

  const webhookUrl = `${FUNCTIONS_URL}/resend-webhook`;
  const fromValue = fromEmail ?? data?.from_email ?? '';
  const urlValue = dispatchUrl ?? data?.dispatch_url ?? `${FUNCTIONS_URL}/mail-dispatch`;

  const save = async () => {
    setSaving(true);
    const base = { p_resend_api_key: apiKey.trim(), p_from_email: fromValue.trim() };
    let { error: saveError } = await supabase.rpc('admin_save_mail_settings', {
      ...base,
      p_resend_webhook_secret: webhookSecret.trim(),
      p_dispatch_secret: dispatchSecret.trim(),
      p_dispatch_url: urlValue.trim(),
    });
    if (saveError && isMissingSchemaError(saveError) && !webhookSecret && !dispatchSecret) {
      ({ error: saveError } = await supabase.rpc('admin_save_mail_settings', base));
    }
    setSaving(false);
    if (saveError) {
      toast.error(saveError.message);
      return;
    }
    setApiKey('');
    setWebhookSecret('');
    setDispatchSecret('');
    setFromEmail(null);
    setDispatchUrl(null);
    toast.success('Email settings saved.');
    void queryClient.invalidateQueries({ queryKey: ['admin-mail-settings'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-mail-dispatch-status'] });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      toast.success('Webhook address copied');
    } catch {
      toast.error('Could not copy. Select the address and copy it yourself.');
    }
  };

  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (isError && isMissingSchemaError(error as { code?: string; message?: string })) {
    return (
      <div role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-100">
        Email settings need a database update that has not been applied yet.{' '}
        <Link to="/admin/system?tab=migrations" className="font-semibold underline">Check database migrations</Link>
      </div>
    );
  }
  if (isError || !data) {
    return <AdminInlineError message={`Email settings are unavailable. ${errorMessage(error)}`} onRetry={() => { void refetch(); }} />;
  }

  const step = (n: number, done: boolean | undefined, title: string) => (
    <span className="flex items-center gap-2">
      <AdminStepNumber value={n} done={Boolean(done)} />
      {title}
      <AdminTag tone={done ? 'good' : 'warn'}>{done ? 'Done' : 'Needed'}</AdminTag>
    </span>
  );

  return (
    <div className="space-y-4">
      <AdminPanel title={step(1, data.resend_key_set, 'Connect Resend')} description="Create an API key in the Resend dashboard and use a sender on your verified domain.">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-xs text-zinc-400">
            Resend API key
            <input className={inputClass} type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="new-password"
              placeholder={data.resend_key_set ? 'Saved. Leave blank to keep it' : 're_...'} />
          </label>
          <label className="block text-xs text-zinc-400">
            Sender address
            <input className={inputClass} value={fromValue} onChange={(e) => setFromEmail(e.target.value)} autoComplete="off"
              placeholder="Mock Ninja <noreply@mockninja.in>" />
          </label>
        </div>
      </AdminPanel>

      <AdminPanel title={step(2, data.dispatch_secret_set, 'Automatic sending')} description="Lets the server send queued emails every 15 minutes on its own.">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-xs text-zinc-400">
            Dispatch secret
            <span className="mt-1 flex gap-2">
              <input className="w-full rounded-lg border px-3 py-2 text-sm" type="password" value={dispatchSecret} onChange={(e) => setDispatchSecret(e.target.value)} autoComplete="new-password"
                placeholder={data.dispatch_secret_set ? 'Saved. Leave blank to keep it' : 'At least 16 characters'} />
              <Button type="button" variant="secondary" size="sm" onClick={() => setDispatchSecret(randomSecret())}>
                <Wand2 className="h-4 w-4" /> Generate
              </Button>
            </span>
            {dispatchSecret && <span className="mt-1 block text-amber-200">New secret ready. Save to apply it.</span>}
          </label>
          <label className="block text-xs text-zinc-400">
            Dispatch address
            <input className={inputClass} value={urlValue} onChange={(e) => setDispatchUrl(e.target.value)} autoComplete="off" />
          </label>
        </div>
      </AdminPanel>

      <AdminPanel title={step(3, data.webhook_secret_set, 'Track bounces')} description="Add this address as a webhook in Resend for bounced, complained, and delivered events.">
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-white/[0.04] px-3 py-2 text-xs">
          <code className="min-w-0 flex-1 break-all text-zinc-300">{webhookUrl}</code>
          <button type="button" onClick={() => void copy()} className="font-medium text-sky-300 hover:text-sky-200">Copy</button>
        </div>
        <label className="block text-xs text-zinc-400">
          Resend webhook signing secret
          <input className={inputClass} type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} autoComplete="new-password"
            placeholder={data.webhook_secret_set ? 'Saved. Leave blank to keep it' : 'whsec_...'} />
        </label>
      </AdminPanel>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">Secrets are stored on the server and are never shown again.</p>
        <Button variant="primary" size="sm" onClick={() => void save()} disabled={saving}>
          <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save email settings'}
        </Button>
      </div>
    </div>
  );
}
