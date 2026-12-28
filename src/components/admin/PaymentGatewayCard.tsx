import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Save } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/lib/supabase';
import { toast } from '@/lib/toast';

const WEBHOOK_URL = `${(import.meta.env.VITE_SUPABASE_URL || 'https://supabase.mockninja.in').replace(/\/$/, '')}/functions/v1/razorpay-webhook`;

interface PaymentStatus {
  key_id: string;
  key_secret_set: boolean;
  webhook_secret_set: boolean;
}

const inputClass =
  'mt-1 w-full rounded-lg border border-navy-300 bg-white px-3 py-2 text-sm text-navy-900';

export function PaymentGatewayCard() {
  const queryClient = useQueryClient();
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [saving, setSaving] = useState(false);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-payment-settings'],
    queryFn: async () => {
      const { data: status, error: rpcError } = await supabase.rpc('admin_payment_settings_status');
      if (rpcError) throw rpcError;
      return status as PaymentStatus;
    },
  });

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

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CreditCard className="h-4 w-4" aria-hidden /> Razorpay
        </CardTitle>
        <CardDescription>
          Paste the keys from the Razorpay dashboard. Plans, prices, and promo codes stay on their own admin pages.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <Skeleton className="h-28 w-full" />}
        {isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-red-700">
              Payment settings are not available yet. Redeploy, wait until the database finishes, then refresh this page.
            </p>
            <p className="text-xs text-navy-500">{error instanceof Error ? error.message : 'Could not load payment settings.'}</p>
            <button type="button" className="text-sm font-medium text-govt-600 underline" onClick={() => refetch()}>
              Try again
            </button>
          </div>
        )}
        {data && (
          <>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className={data.key_secret_set ? 'rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800' : 'rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-800'}>
                {data.key_secret_set ? 'Secret key saved' : 'Secret key missing'}
              </span>
              <span className={data.webhook_secret_set ? 'rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800' : 'rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-800'}>
                {data.webhook_secret_set ? 'Webhook secret saved' : 'Webhook secret missing'}
              </span>
            </div>
            <label className="block text-xs text-navy-500">
              Key ID
              <input
                className={inputClass}
                value={keyId}
                onChange={(event) => setKeyId(event.target.value)}
                autoComplete="off"
                placeholder="rzp_live_..."
              />
            </label>
            <label className="block text-xs text-navy-500">
              Key secret
              <input
                className={inputClass}
                type="password"
                value={keySecret}
                onChange={(event) => setKeySecret(event.target.value)}
                autoComplete="new-password"
                placeholder={data.key_secret_set ? 'Leave blank to keep the saved secret' : 'Paste the key secret'}
              />
            </label>
            <label className="block text-xs text-navy-500">
              Webhook secret
              <input
                className={inputClass}
                type="password"
                value={webhookSecret}
                onChange={(event) => setWebhookSecret(event.target.value)}
                autoComplete="new-password"
                placeholder={data.webhook_secret_set ? 'Leave blank to keep the saved secret' : 'Paste the webhook secret'}
              />
            </label>
            <div className="rounded-lg bg-navy-50 p-3 text-xs text-navy-600">
              <p className="font-medium text-navy-800">Razorpay webhook address</p>
              <p className="mt-1 break-all font-mono">{WEBHOOK_URL}</p>
              <button type="button" className="mt-2 font-medium text-govt-700 underline" onClick={copyWebhook}>
                Copy address
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-3 text-sm">
                <Link className="font-medium text-govt-700 underline" to="/admin/subscriptions">Plans and prices</Link>
                <Link className="font-medium text-govt-700 underline" to="/admin/promo-codes">Promo codes</Link>
                <Link className="font-medium text-govt-700 underline" to="/admin/users">Students</Link>
              </div>
              <Button variant="primary" size="sm" onClick={save} disabled={saving || keyId.trim().length < 8}>
                <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save Razorpay'}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
