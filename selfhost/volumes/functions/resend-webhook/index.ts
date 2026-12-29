import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { corsHeadersFor } from "../_shared/cors.ts";

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i += 1) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return mismatch === 0;
}

function decodeSecret(secret: string): Uint8Array {
  const raw = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const binary = atob(raw);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmacSha256(secret: Uint8Array, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const bytes = new Uint8Array(signed);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function loadWebhookSecret(admin: ReturnType<typeof createClient>): Promise<string> {
  const { data } = await admin
    .from("integration_secrets")
    .select("value")
    .eq("key", "resend_webhook_secret")
    .maybeSingle();
  return (data?.value || Deno.env.get("RESEND_WEBHOOK_SECRET") || "").trim();
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req, "POST, OPTIONS");
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const secret = await loadWebhookSecret(admin);
    if (!secret) return json({ error: "Resend webhook is not configured" }, 503);

    const rawBody = await req.text();
    const svixId = req.headers.get("svix-id") || "";
    const svixTimestamp = req.headers.get("svix-timestamp") || "";
    const svixSignature = req.headers.get("svix-signature") || "";
    if (!svixId || !svixTimestamp || !svixSignature) return json({ error: "Missing webhook signature" }, 401);

    const timestamp = Number(svixTimestamp);
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) {
      return json({ error: "Webhook timestamp is too old" }, 401);
    }

    let secretBytes: Uint8Array;
    try {
      secretBytes = decodeSecret(secret);
    } catch {
      return json({ error: "Resend webhook secret is invalid" }, 503);
    }
    const expected = await hmacSha256(secretBytes, `${svixId}.${svixTimestamp}.${rawBody}`);
    const signatures = svixSignature.split(" ").map((part) => part.replace(/^v1,/, "").trim()).filter(Boolean);
    if (!signatures.some((signature) => timingSafeEqual(signature, expected))) {
      return json({ error: "Invalid webhook signature" }, 401);
    }

    const payload = JSON.parse(rawBody) as {
      type?: string;
      data?: { email_id?: string; to?: string[] | string };
    };
    const eventType = payload.type || "";
    const resendId = payload.data?.email_id || "";
    if (!resendId) return json({ received: true });

    if (eventType === "email.bounced" || eventType === "email.complained") {
      await admin.from("mail_outbox").update({
        status: "bounced",
        last_error: eventType === "email.complained" ? "Recipient marked this email as spam" : "Recipient mailbox bounced this email",
        updated_at: new Date().toISOString(),
      }).eq("resend_id", resendId);
    } else if (eventType === "email.delivered") {
      await admin.from("mail_outbox").update({
        status: "sent",
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq("resend_id", resendId).in("status", ["sent", "sending"]);
    }

    return json({ received: true });
  } catch (err) {
    console.error("resend-webhook error:", err);
    return json({ error: "Internal server error" }, 500);
  }
});
