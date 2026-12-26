import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

interface ConsentRequest {
  guardian_email: string;
}

function toHex(buffer: ArrayBuffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toHex(digest);
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body: ConsentRequest = await req.json();
    const guardianEmail = body.guardian_email?.trim().toLowerCase();

    if (!guardianEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) {
      return new Response(JSON.stringify({ error: 'Valid guardian email required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: profile } = await serviceClient
      .from('profiles')
      .select('full_name, birth_year, guardian_consent_at')
      .eq('id', user.id)
      .maybeSingle();

    if (profile?.guardian_consent_at) {
      return new Response(JSON.stringify({ success: true, pending: false, already_approved: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const token = randomToken();
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    await serviceClient
      .from('guardian_consent_tokens')
      .update({ expires_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .is('used_at', null)
      .is('declined_at', null);

    const { error: tokenError } = await serviceClient.from('guardian_consent_tokens').insert({
      user_id: user.id,
      token_hash: tokenHash,
      guardian_email: guardianEmail,
      expires_at: expiresAt,
    });
    if (tokenError) {
      return new Response(JSON.stringify({ error: 'Failed to create the guardian approval link' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { error: updateError } = await serviceClient
      .from('profiles')
      .update({ guardian_email: guardianEmail })
      .eq('id', user.id);

    if (updateError) {
      return new Response(JSON.stringify({ error: 'Failed to record the guardian request' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await serviceClient.from('consent_events').insert({
      user_id: user.id,
      type: 'GUARDIAN_REQUESTED',
      meta: { guardian_email: guardianEmail },
    });

    await serviceClient.from('notification_log').insert({
      user_id: user.id,
      type: 'GUARDIAN_CONSENT',
      title: 'Guardian consent requested',
      body: `Approval was requested from ${guardianEmail}.`,
    });

    const siteUrl = (Deno.env.get('SITE_URL') || 'https://mockninja.in').replace(/\/$/, '');
    const approveUrl = `${siteUrl}/guardian-consent?token=${token}`;
    const studentName = profile?.full_name || 'A student';
    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    let emailed = false;

    if (resendApiKey) {
      const emailResponse = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'Mock Ninja <noreply@mockninja.in>',
          to: [guardianEmail],
          subject: `Approve Mock Ninja access for ${studentName}`,
          html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #1e3a5f;">Guardian approval needed</h2>
              <p>${studentName} asked to use Mock Ninja. Students under 18 need a parent or guardian to approve the account.</p>
              <p><a href="${approveUrl}" style="display:inline-block;padding:12px 18px;background:#1d4ed8;color:#fff;text-decoration:none;border-radius:8px;">Review and approve</a></p>
              <p style="color:#666;font-size:12px;">This link expires in 7 days. If you did not expect this email, you can ignore it.</p>
            </div>
          `,
        }),
      });
      emailed = emailResponse.ok;
      if (!emailResponse.ok) {
        console.error('Guardian email send failed:', await emailResponse.text());
      }
    }

    return new Response(JSON.stringify({
      success: true,
      pending: true,
      emailed,
      email_configured: Boolean(resendApiKey),
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
