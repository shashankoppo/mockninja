import { supabase } from '@/lib/supabase';

export async function refreshStudentPlan(): Promise<void> {
  await supabase.rpc('student_refresh_plan');
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) return;
  try {
    await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/razorpay-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
      },
      body: JSON.stringify({ action: 'plan_emails' }),
    });
  } catch {
    // Email is best-effort; the plan row is already refreshed.
  }
}
