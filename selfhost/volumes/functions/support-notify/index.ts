import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { corsHeadersFor } from "../_shared/cors.ts";
import { requireAal2 } from "../_shared/access.ts";
import {
  allowMailRate,
  deliverMail,
  dispatchPendingMail,
  escapeHtml,
  renderProductEmail,
  staffSupportEmail,
} from '../_shared/mail.ts';

interface InquiryPayload {
  inquiry_id: string;
  name?: string;
  email?: string;
  subject?: string;
  message?: string;
  action?: 'notify' | 'reply' | 'follow_up';
  reply?: string;
}

const MAX_LENGTHS = { name: 100, email: 200, subject: 200, message: 5000, reply: 5000 } as const;

function clamp(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req, "GET, POST, PUT, DELETE, OPTIONS");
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
    const preferredInquiry = await serviceClient
      .from('support_inquiries')
      .select('id, name, email, subject, message, user_id, public_reply, follow_up')
      .eq('id', body.inquiry_id)
      .maybeSingle();
    const inquiryResult = preferredInquiry.error
      ? await serviceClient
        .from('support_inquiries')
        .select('id, name, email, subject, message, user_id, public_reply')
        .eq('id', body.inquiry_id)
        .maybeSingle()
      : preferredInquiry;
    const inquiry = inquiryResult.data as {
      id: string;
      name: string | null;
      email: string | null;
      subject: string | null;
      message: string | null;
      user_id: string | null;
      public_reply: string | null;
      follow_up?: string | null;
    } | null;
    const inquiryError = inquiryResult.error;
    if (inquiryError || !inquiry) {
      return new Response(JSON.stringify({ error: 'Inquiry not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const staffEmail = staffSupportEmail();
    const action = body.action === 'reply' ? 'reply' : body.action === 'follow_up' ? 'follow_up' : 'notify';
    const allowed = await allowMailRate(serviceClient, 'support-notify', `${action}:${inquiry.id}`, action === 'notify' ? 4 : 8, 3600);
    if (!allowed) {
      return new Response(JSON.stringify({ error: 'Too many support emails for this ticket. Try again later.' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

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
      const mfaError = await requireAal2(userClient);
      if (mfaError) {
        return new Response(JSON.stringify({ error: mfaError }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data: caller } = await serviceClient.from('profiles').select('role, status').eq('id', user.id).maybeSingle();
      if (caller?.role !== 'ADMIN' || caller?.status === 'SUSPENDED') {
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
      if (inquiry.email) {
        const result = await deliverMail(serviceClient, {
          to: inquiry.email,
          subject: `Reply to your Mock Ninja ticket: ${clamp(inquiry.subject, MAX_LENGTHS.subject) || 'Support'}`,
          html: renderProductEmail({
            title: 'Support reply',
            bodyHtml: `<p>Hello ${escapeHtml(clamp(inquiry.name, MAX_LENGTHS.name) || 'there')},</p>
              <div style="background:#f5f5f5;padding:16px;border-radius:8px;white-space:pre-wrap;">${escapeHtml(replyText)}</div>
              <p style="margin-top:20px;color:#666;font-size:12px;">This reply is also saved on your support ticket when you have an account.</p>`,
            ctaHref: `${(Deno.env.get('SITE_URL') || 'https://mockninja.in').replace(/\/$/, '')}/notifications`,
            ctaLabel: 'Open notifications',
          }),
          idempotencyKey: `support-reply:${inquiry.id}:${replyText.slice(0, 40)}`,
          userId: inquiry.user_id,
          templateKey: 'SUPPORT_REPLY',
          fromKind: 'support',
        });
        emailed = result.emailed;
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

    const followUpText = action === 'follow_up' ? clamp(inquiry.follow_up || body.message, MAX_LENGTHS.message) : '';
    if (action === 'follow_up' && followUpText.trim().length < 5) {
      return new Response(JSON.stringify({ error: 'Follow-up text is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const boundName = escapeHtml(clamp(inquiry.name, MAX_LENGTHS.name));
    const boundEmail = escapeHtml(clamp(inquiry.email, MAX_LENGTHS.email));
    const boundSubject = escapeHtml(clamp(inquiry.subject, MAX_LENGTHS.subject) || 'General');
    const boundMessage = escapeHtml(action === 'follow_up' ? followUpText : clamp(inquiry.message, MAX_LENGTHS.message));
    const emailSubject = action === 'follow_up'
      ? `Support follow-up: ${clamp(inquiry.subject, MAX_LENGTHS.subject) || 'General'}`
      : `New Support Inquiry: ${clamp(inquiry.subject, MAX_LENGTHS.subject) || 'General'}`;

    const { data: staff } = await serviceClient.from('profiles').select('id').eq('role', 'ADMIN').order('created_at').limit(1).maybeSingle();
    if (staff?.id) {
      await serviceClient.from('notification_log').insert({
        user_id: staff.id,
        type: 'SUPPORT_INQUIRY',
        title: action === 'follow_up' ? 'Support follow-up' : 'New support inquiry',
        message: `${action === 'follow_up' ? 'Follow-up' : 'New inquiry'} from ${clamp(inquiry.name, 100)} (${clamp(inquiry.email, 200)}): ${clamp(inquiry.subject, 200)}`,
        body: action === 'follow_up' ? clamp(followUpText, 500) : clamp(inquiry.message, 500),
      });
    }

    await deliverMail(serviceClient, {
      to: staffEmail,
      subject: emailSubject,
      html: renderProductEmail({
        title: action === 'follow_up' ? 'Support follow-up' : 'New Support Inquiry',
        bodyHtml: `<table style="width:100%;border-collapse:collapse;">
            <tr><td style="padding:8px 0;font-weight:bold;">Name:</td><td style="padding:8px 0;">${boundName}</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;">Email:</td><td style="padding:8px 0;">${boundEmail}</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;">Subject:</td><td style="padding:8px 0;">${boundSubject}</td></tr>
          </table>
          <h3 style="margin-top:20px;">Message:</h3>
          <div style="background:#f5f5f5;padding:16px;border-radius:8px;white-space:pre-wrap;">${boundMessage}</div>`,
      }),
      idempotencyKey: action === 'follow_up' ? `support-followup:${inquiry.id}:${followUpText.slice(0, 40)}` : `support-notify:${inquiry.id}`,
      templateKey: action === 'follow_up' ? 'SUPPORT_FOLLOW_UP' : 'SUPPORT_INQUIRY',
      fromKind: 'support',
    });

    if (action === 'notify' && inquiry.user_id) {
      await serviceClient.from('notification_log').insert({
        user_id: inquiry.user_id,
        type: 'SUPPORT_INQUIRY',
        title: 'Support ticket received',
        body: 'We received your ticket and will reply by email and in Notifications.',
      });
    }

    if (action === 'notify' && !inquiry.user_id && inquiry.email) {
      await deliverMail(serviceClient, {
        to: inquiry.email,
        subject: 'We received your Mock Ninja message',
        html: renderProductEmail({
          title: 'Message received',
          bodyHtml: `<p>Hello ${boundName || 'there'},</p><p>We received your message and will reply by email.</p>`,
        }),
        idempotencyKey: `support-ack:${inquiry.id}`,
        templateKey: 'SUPPORT_ACK',
        fromKind: 'support',
      });
    }

    await dispatchPendingMail(serviceClient, 20);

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
