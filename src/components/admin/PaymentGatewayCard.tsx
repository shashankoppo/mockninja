import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';
import { useAdminPaymentStatus } from '@/lib/admin-status';
import { AdminInlineError, AdminPanel, AdminStepNumber, AdminTag, errorMessage } from '@/components/admin/AdminUi';

const WEBHOOK_URL = `${(import.meta.env.VITE_SUPABASE_URL || 'https://supabase.mockninja.in').replace(/\/$/, '')}/functions/v1/razorpay-webhook`;
const inputClass = 'mt-1 w-full rounded-lg border px-3 py-2 text-sm';

export function PaymentGatewayCard() {
  const queryClient = useQueryClient();
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const { data, isLoading, isError, error, refetch } = useAdminPaymentStatus();

  useEffect(() => {
    if (data?.key_id) setKeyId(data.key_id);
  }, [data?.key_id]);

  const save = async () => {
    setSaving(true);
    const { error: saveError } = await supabase.rpc('admin_save_payment_settings', {
      p_key_id: keyId.trim(),
      p_key_secret: keySecret,
      p_webhook_secret: webhookSecret,
    });
    setSaving(false);
    if (saveError) {
      toast.error(saveError.message);
      return;
    }
    setKeySecret('');
    setWebhookSecret('');
    const secretReady = Boolean(keySecret.trim() || data?.key_secret_set);
    toast.success(secretReady
      ? 'Razorpay settings saved. Checkout can take payments now.'
      : 'Key ID saved. Add the key secret before checkout can take payments.');
    queryClient.invalidateQueries({ queryKey: ['admin-payment-settings'] });
  };

  const copyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(WEBHOOK_URL);
      toast.success('Webhook address copied');
    } catch {
      toast.error('Could not copy. Select the address and copy it yourself.');
    }
  };

  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (isError || !data) {
    return <AdminInlineError message={`Payment settings are unavailable. ${errorMessage(error)}`} onRetry={() => { void refetch(); }} />;
  }

  const step = (n: number, done: boolean, title: string) => (
    <span className="flex items-center gap-2">
      <AdminStepNumber value={n} done={done} />
      {title}
      <AdminTag tone={done ? 'good' : 'warn'}>{done ? 'Done' : 'Needed'}</AdminTag>
    </span>
  );

  return (
    <div className="space-y-4">
      <AdminPanel title={step(1, Boolean(data.key_id && data.key_secret_set), 'API keys')} description="In Razorpay, open Account & Settings, then API Keys.">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-xs text-zinc-400">
            Key ID
            <input className={inputClass} value={keyId} onChange={(e) => setKeyId(e.target.value)} autoComplete="off" placeholder="rzp_live_..." />
          </label>
          <label className="block text-xs text-zinc-400">
            Key secret
            <input className={inputClass} type="password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)} autoComplete="new-password"
              placeholder={data.key_secret_set ? 'Saved. Leave blank to keep it' : 'Paste the key secret'} />
          </label>
        </div>
      </AdminPanel>

      <AdminPanel title={step(2, data.webhook_secret_set, 'Webhook')} description="In Razorpay, add a webhook with this address and paste the secret you chose. Live webhook posts stay closed until that secret is saved on the server.">
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-white/[0.04] px-3 py-2 text-xs">
          <code className="min-w-0 flex-1 break-all text-zinc-300">{WEBHOOK_URL}</code>
          <button type="button" onClick={() => void copyWebhook()} className="font-medium text-sky-300 hover:text-sky-200">Copy</button>
        </div>
        <label className="block text-xs text-zinc-400">
          Webhook secret
          <input className={inputClass} type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} autoComplete="new-password"
            placeholder={data.webhook_secret_set ? 'Saved. Leave blank to keep it' : 'Paste the webhook secret'} />
        </label>
      </AdminPanel>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">Secrets are stored on the server and are never shown again.</p>
        <Button variant="primary" size="sm" onClick={save} disabled={saving || keyId.trim().length < 8}>
          <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save Razorpay'}
        </Button>
      </div>
    </div>
  );
}
