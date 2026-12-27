// Support inquiry notification edge function
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

interface InquiryPayload {
  inquiry_id: string;
  name?: string;
  email?: string;
  subject?: string;
  message?: string;
  action?: 'notify' | 'reply';
  reply?: string;
}

const MAX_LENGTHS = { name: 100, email: 200, subject: 200, message: 5000, reply: 5000 } as const;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clamp(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

async function sendResend(apiKey: string, to: string, subject: string, html: string) {
  const emailResponse = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: 'Mock Ninja Support <noreply@mockninja.in>',
      to: [to],
      subject,
      html,
    }),
  });
  if (!emailResponse.ok) {
    console.error('Email send failed:', await emailResponse.text());
  }
  return emailResponse.ok;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const body: InquiryPayload = await req.json();

    if (!body.inquiry_id) {
      return new Response(JSON.stringify({ error: 'Missing required fields' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: inquiry, error: inquiryError } = await serviceClient
      .from('support_inquiries')
      .select('id, name, email, subject, message, user_id, public_reply')
      .eq('id', body.inquiry_id)
      .maybeSingle();
    if (inquiryError || !inquiry) {
      return new Response(JSON.stringify({ error: 'Inquiry not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    const staffEmail = Deno.env.get('STAFF_SUPPORT_EMAIL') || 'support@mockninja.in';
    const action = body.action === 'reply' ? 'reply' : 'notify';

    if (action === 'reply') {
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
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data: caller } = await serviceClient.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (caller?.role !== 'ADMIN') {
        return new Response(JSON.stringify({ error: 'Only staff can send a reply email' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const replyText = clamp(body.reply || inquiry.public_reply, MAX_LENGTHS.reply);
      if (!replyText.trim()) {
        return new Response(JSON.stringify({ error: 'Reply text is required' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      let emailed = false;
      if (resendApiKey && inquiry.email) {
        emailed = await sendResend(
          resendApiKey,
          inquiry.email,
          `Reply to your Mock Ninja ticket: ${clamp(inquiry.subject, MAX_LENGTHS.subject) || 'Support'}`.replace(/[<>]/g, ''),
          `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #1e3a5f;">Support reply</h2>
              <p>Hello ${escapeHtml(clamp(inquiry.name, MAX_LENGTHS.name) || 'there')},</p>
              <div style="background: #f5f5f5; padding: 16px; border-radius: 8px; white-space: pre-wrap;">${escapeHtml(replyText)}</div>
              <p style="margin-top: 20px; color: #666; font-size: 12px;">This reply is also saved on your support ticket when you have an account.</p>
            </div>
          `,
        );
      }

      return new Response(JSON.stringify({ success: true, emailed }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!inquiry.email) {
      return new Response(JSON.stringify({ error: 'Missing required fields' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (body.email && String(inquiry.email || '').trim().toLowerCase() !== clamp(body.email, MAX_LENGTHS.email).trim().toLowerCase()) {
      return new Response(JSON.stringify({ error: 'Inquiry does not match this request' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const authHeader = req.headers.get('Authorization');
    let callerId: string | null = null;
    if (authHeader) {
      const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user } } = await userClient.auth.getUser();
      callerId = user?.id ?? null;
    }
    if (inquiry.user_id) {
      if (!callerId || callerId !== inquiry.user_id) {
        return new Response(JSON.stringify({ error: 'Only the ticket owner can notify staff about this inquiry' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    } else if (!body.email) {
      return new Response(JSON.stringify({ error: 'Inquiry does not match this request' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const boundName = escapeHtml(clamp(inquiry.name, MAX_LENGTHS.name));
    const boundEmail = escapeHtml(clamp(inquiry.email, MAX_LENGTHS.email));
    const boundSubject = escapeHtml(clamp(inquiry.subject, MAX_LENGTHS.subject) || 'General');
    const boundMessage = escapeHtml(clamp(inquiry.message, MAX_LENGTHS.message));
    const emailSubject = `New Support Inquiry: ${clamp(inquiry.subject, MAX_LENGTHS.subject) || 'General'}`.replace(/[<>]/g, '');

    const { data: staff } = await serviceClient.from('profiles').select('id').eq('role', 'ADMIN').order('created_at').limit(1).maybeSingle();
    if (staff?.id) {
      await serviceClient.from('notification_log').insert({
        user_id: staff.id,
        type: 'SUPPORT_INQUIRY',
        title: 'New support inquiry',
        message: `New inquiry from ${clamp(inquiry.name, 100)} (${clamp(inquiry.email, 200)}): ${clamp(inquiry.subject, 200)}`,
        body: clamp(inquiry.message, 500),
      });
    }

    if (resendApiKey) {
      await sendResend(
        resendApiKey,
        staffEmail,
        emailSubject,
        `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #1e3a5f;">New Support Inquiry</h2>
            <table style="width: 100%; border-collapse: collapse;">
              <tr><td style="padding: 8px 0; font-weight: bold;">Name:</td><td style="padding: 8px 0;">${boundName}</td></tr>
              <tr><td style="padding: 8px 0; font-weight: bold;">Email:</td><td style="padding: 8px 0;">${boundEmail}</td></tr>
              <tr><td style="padding: 8px 0; font-weight: bold;">Subject:</td><td style="padding: 8px 0;">${boundSubject}</td></tr>
            </table>
            <h3 style="margin-top: 20px;">Message:</h3>
            <div style="background: #f5f5f5; padding: 16px; border-radius: 8px; white-space: pre-wrap;">${boundMessage}</div>
            <p style="margin-top: 20px; color: #666; font-size: 12px;">Review this inquiry in the admin panel under Support.</p>
          </div>
        `,
      );
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
