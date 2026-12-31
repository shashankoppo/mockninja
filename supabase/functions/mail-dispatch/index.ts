import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { corsHeadersFor } from "../_shared/cors.ts";
import { dispatchPendingMail, isMissingSchema, mailConfigured, sweepAndDispatch } from "../_shared/mail.ts";

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req, "GET, POST, OPTIONS");
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const admin = createClient(supabaseUrl, serviceRoleKey);
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    const envSecret = (Deno.env.get("MAIL_DISPATCH_SECRET") || "").trim();
    const { data: storedSecretRow } = await admin
      .from("integration_secrets")
      .select("value")
      .eq("key", "mail_dispatch_secret")
      .maybeSingle();
    const cronSecret = (storedSecretRow?.value || envSecret || "").trim();
    const providedSecret = (req.headers.get("x-mail-dispatch-secret") || "").trim();
    const isService = Boolean(token) && token === serviceRoleKey;
    const isCron = Boolean(cronSecret) && providedSecret === cronSecret;

    let staff = false;
    let studentId: string | null = null;
    if (!isService && !isCron) {
      if (!authHeader) return json({ error: "Missing authorization" }, 401);
      const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) return json({ error: "Unauthorized" }, 401);
      const { data: profile } = await admin.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
      staff = profile?.role === "ADMIN" && profile?.status !== "SUSPENDED";
      studentId = user.id;
      if (!staff && req.method === "GET") return json({ error: "Only staff can read mail status" }, 403);
    }

    if (req.method === "GET") {
      return json({
        resend_configured: await mailConfigured(admin),
      });
    }

    const body = await req.json().catch(() => ({})) as { action?: string; id?: string };

    if (!staff && !isService && !isCron) {
      const dispatch = await dispatchPendingMail(admin, 15, studentId || undefined);
      return json({ success: true, dispatch });
    }

    if (body.action === "retry" && body.id) {
      const { error } = await admin.from("mail_outbox").update({
        status: "pending",
        next_attempt_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq("id", body.id).in("status", ["failed", "skipped", "sending"]);
      if (error && !isMissingSchema(error)) return json({ error: error.message }, 400);
    }

    const result = body.action === "dispatch_only"
      ? { sweep: null, dispatch: await dispatchPendingMail(admin, 50) }
      : await sweepAndDispatch(admin);

    return json({ success: true, resend_configured: await mailConfigured(admin), ...result });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
  }
});
