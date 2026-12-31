import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { corsHeadersFor } from "../_shared/cors.ts";
import { allowMailRate, deliverMail, dispatchPendingMail, escapeHtml, mailConfigured, renderProductEmail, siteUrl } from '../_shared/mail.ts';

interface ConsentRequest {
  guardian_email?: string;
  user_id?: string;
  admin_resend?: boolean;
  action?: 'request' | 'notify_decision' | 'notify_student';
  token?: string;
  approved?: boolean;
}

async function sendStudentDecisionEmail(serviceClient: ReturnType<typeof createClient>, userId: string, approved: boolean) {
  const { data: profile } = await serviceClient.from('profiles').select('email, full_name').eq('id', userId).maybeSingle();
  const type = approved ? 'GUARDIAN_CONSENT' : 'GUARDIAN_DECLINED';
  const subject = approved ? 'Your Mock Ninja account was approved' : 'Guardian approval was declined';
  const body = approved
    ? 'A parent or guardian approved your Mock Ninja account. You can sign in and continue.'
    : 'A parent or guardian declined this Mock Ninja account. You can send a new request, or contact support.';
  await serviceClient.from('notification_log').insert({
    user_id: userId,
    type,
    title: subject,
    body,
  });
  if (!profile?.email) {
    await dispatchPendingMail(serviceClient, 10);
    return false;
  }
  const result = await deliverMail(serviceClient, {
    to: profile.email,
    subject,
    html: renderProductEmail({
      title: subject,
      bodyHtml: `<p>Hello ${escapeHtml(profile.full_name || 'student')},</p><p>${escapeHtml(body)}</p>`,
      ctaHref: `${siteUrl()}/login`,
      ctaLabel: 'Open Mock Ninja',
    }),
    idempotencyKey: `guardian-decision:${userId}:${approved ? 'approved' : 'declined'}`,
    userId,
    templateKey: type,
  });
  return result.emailed;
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
  const corsHeaders = corsHeadersFor(req, "GET, POST, PUT, DELETE, OPTIONS");
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const body: ConsentRequest = await req.json();
    const serviceClientEarly = createClient(supabaseUrl, serviceRoleKey);

    if (body.action === 'notify_decision' && body.token) {
      const tokenHash = await sha256Hex(body.token);
      const { data: tokenRow } = await serviceClientEarly
        .from('guardian_consent_tokens')
        .select('user_id, used_at, declined_at, expires_at')
        .eq('token_hash', tokenHash)
        .maybeSingle();
      if (!tokenRow || (!tokenRow.used_at && !tokenRow.declined_at)) {
        return new Response(JSON.stringify({ error: 'Consent decision not found' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (tokenRow.expires_at && new Date(tokenRow.expires_at).getTime() < Date.now() && !tokenRow.used_at && !tokenRow.declined_at) {
        return new Response(JSON.stringify({ error: 'This consent link has expired' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const emailed = await sendStudentDecisionEmail(serviceClientEarly, tokenRow.user_id, Boolean(tokenRow.used_at));
      return new Response(JSON.stringify({ success: true, emailed }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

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

    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: caller } = await serviceClient.from('profiles').select('role, status').eq('id', user.id).maybeSingle();
    const isActiveAdmin = caller?.role === 'ADMIN' && caller?.status !== 'SUSPENDED';
    if (caller?.status === 'SUSPENDED') {
      return new Response(JSON.stringify({ error: 'Your account is suspended.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (body.action === 'notify_student' && body.user_id && isActiveAdmin) {
      const emailed = await sendStudentDecisionEmail(serviceClient, body.user_id, body.approved !== false);
      return new Response(JSON.stringify({ success: true, emailed }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const targetUserId = isActiveAdmin && body.user_id ? body.user_id : user.id;
    const { data: profile } = await serviceClient
      .from('profiles')
      .select('email, full_name, birth_year, guardian_consent_at, guardian_email')
      .eq('id', targetUserId)
      .maybeSingle();
    const guardianEmail = (body.guardian_email || profile?.guardian_email || '').trim().toLowerCase();
    const birthYear = profile?.birth_year ?? null;
    const currentYear = new Date().getFullYear();
    if (birthYear == null || birthYear > currentYear || birthYear < currentYear - 90) {
      return new Response(JSON.stringify({ error: 'A valid birth year is required before requesting guardian approval' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (currentYear - birthYear >= 18 && !isActiveAdmin) {
      return new Response(JSON.stringify({ error: 'Guardian approval is only required for students under 18' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!guardianEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) {
      return new Response(JSON.stringify({ error: 'Valid guardian email required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const studentEmail = (profile?.email || user.email || '').trim().toLowerCase();
    if (studentEmail && guardianEmail === studentEmail) {
      return new Response(JSON.stringify({ error: 'Use a parent or guardian email, not the student account email.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (profile?.guardian_consent_at) {
      return new Response(JSON.stringify({ success: true, pending: false, already_approved: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const allowed = await allowMailRate(serviceClient, 'guardian-consent', targetUserId, 5, 3600);
    if (!allowed) {
      return new Response(JSON.stringify({ error: 'Too many guardian emails. Try again later.' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const token = randomToken();
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    await serviceClient
      .from('guardian_consent_tokens')
      .update({ expires_at: new Date().toISOString() })
      .eq('user_id', targetUserId)
      .is('used_at', null)
      .is('declined_at', null);

    const { error: tokenError } = await serviceClient.from('guardian_consent_tokens').insert({
      user_id: targetUserId,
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
      .update({ guardian_email: guardianEmail, guardian_declined_at: null })
      .eq('id', targetUserId);

    if (updateError) {
      return new Response(JSON.stringify({ error: 'Failed to record the guardian request' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await serviceClient.from('consent_events').insert({
      user_id: targetUserId,
      type: 'GUARDIAN_REQUESTED',
      meta: { guardian_email: guardianEmail },
    });

    await serviceClient.from('notification_log').insert({
      user_id: targetUserId,
      type: 'GUARDIAN_CONSENT',
      title: 'Guardian consent requested',
      body: `Approval was requested from ${guardianEmail}.`,
    });

    const approveUrl = `${siteUrl()}/guardian-consent?token=${token}`;
    const studentName = profile?.full_name || 'A student';
    const mailed = await deliverMail(serviceClient, {
      to: guardianEmail,
      subject: `Approve Mock Ninja access for ${studentName}`,
      html: renderProductEmail({
        title: 'Guardian approval needed',
        bodyHtml: `<p>${escapeHtml(studentName)} asked to use Mock Ninja. Students under 18 need a parent or guardian to approve the account.</p>
          <p style="color:#666;font-size:12px;">This link expires in 7 days. If you did not expect this email, you can ignore it.</p>`,
        ctaHref: approveUrl,
        ctaLabel: 'Review and approve',
      }),
      idempotencyKey: `guardian-request:${targetUserId}:${guardianEmail}:${tokenHash.slice(0, 12)}`,
      userId: targetUserId,
      templateKey: 'GUARDIAN_REQUEST',
    });
    const emailed = mailed.emailed;
    await dispatchPendingMail(serviceClient, 10);

    return new Response(JSON.stringify({
      success: true,
      pending: true,
      emailed,
      email_configured: await mailConfigured(serviceClient),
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
