import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.4";

export type MailKind = "transactional" | "engagement";

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  idempotencyKey: string;
  userId?: string | null;
  notificationLogId?: string | null;
  templateKey?: string | null;
  kind?: MailKind;
  fromKind?: "product" | "support" | "billing";
}

export interface DispatchResult {
  sent: number;
  failed: number;
  skipped: number;
  pending: number;
}

const FROM_BY_KIND: Record<string, string> = {
  support: "Mock Ninja Support <noreply@mockninja.in>",
  billing: "Mock Ninja <noreply@mockninja.in>",
  product: "Mock Ninja <noreply@mockninja.in>",
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function siteUrl(): string {
  return (Deno.env.get("SITE_URL") || "https://mockninja.in").replace(/\/$/, "");
}

export function staffSupportEmail(): string {
  return Deno.env.get("STAFF_SUPPORT_EMAIL") || "support@mockninja.in";
}

export function isMissingSchema(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const message = error.message || "";
  return error.code === "42P01"
    || error.code === "PGRST202"
    || error.code === "PGRST205"
    || /does not exist|could not find the (table|function)|schema cache/i.test(message);
}

export function renderProductEmail(opts: {
  title: string;
  bodyHtml: string;
  ctaHref?: string;
  ctaLabel?: string;
  footerHtml?: string;
}): string {
  const cta = opts.ctaHref
    ? `<p><a href="${escapeHtml(opts.ctaHref)}" style="display:inline-block;padding:12px 18px;background:#1d4ed8;color:#fff;text-decoration:none;border-radius:8px;">${escapeHtml(opts.ctaLabel || "Open Mock Ninja")}</a></p>`
    : "";
  return `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#1e3a5f;">
    <h2 style="color:#1e3a5f;">${escapeHtml(opts.title)}</h2>
    ${opts.bodyHtml}
    ${cta}
    <p style="color:#666;font-size:12px;margin-top:24px;">Secured by ELSxGlobal · Technical partner of Mock Ninja.</p>
    ${opts.footerHtml || ""}
  </div>`;
}

type ResendConfig = { apiKey: string; fromByKind: Record<string, string> };

async function loadResendConfig(admin?: SupabaseClient): Promise<ResendConfig> {
  let apiKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  let fromEmail = "";
  if (admin) {
    const { data } = await admin
      .from("integration_secrets")
      .select("key, value")
      .in("key", ["resend_api_key", "resend_from_email"]);
    const saved = new Map((data ?? []).map((row: { key: string; value: string }) => [row.key, row.value]));
    apiKey = (saved.get("resend_api_key") || apiKey).trim();
    fromEmail = (saved.get("resend_from_email") || "").trim();
  }
  const fromByKind = fromEmail
    ? { support: fromEmail, billing: fromEmail, product: fromEmail }
    : FROM_BY_KIND;
  return { apiKey, fromByKind };
}

export async function mailConfigured(admin: SupabaseClient): Promise<boolean> {
  const config = await loadResendConfig(admin);
  return Boolean(config.apiKey);
}

async function sendResend(
  to: string,
  subject: string,
  html: string,
  fromKind = "product",
  admin?: SupabaseClient,
  idempotencyKey?: string,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const config = await loadResendConfig(admin);
  if (!config.apiKey) return { ok: false, error: "Resend API key is not configured" };
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    "Content-Type": "application/json",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey.slice(0, 256);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({
      from: config.fromByKind[fromKind] || config.fromByKind.product || FROM_BY_KIND.product,
      to: [to],
      subject: subject.replace(/[<>]/g, ""),
      html,
    }),
  });
  const payload = await response.json().catch(() => ({})) as { id?: string; message?: string };
  if (!response.ok) {
    return { ok: false, error: payload.message || `Resend HTTP ${response.status}` };
  }
  return { ok: true, id: payload.id };
}

export async function enqueueMail(admin: SupabaseClient, message: MailMessage): Promise<{ queued: boolean; fallback: boolean; error?: string }> {
  const to = message.to.trim().toLowerCase();
  if (!to || !message.subject.trim()) return { queued: false, fallback: false, error: "Missing recipient or subject" };

  const { error } = await admin.from("mail_outbox").insert({
    idempotency_key: message.idempotencyKey,
    user_id: message.userId ?? null,
    notification_log_id: message.notificationLogId ?? null,
    to_email: to,
    from_kind: message.fromKind || "product",
    subject: message.subject,
    html: message.html,
    template_key: message.templateKey ?? null,
    kind: message.kind || "transactional",
    status: "pending",
  });

  if (!error) return { queued: true, fallback: false };
  if (/duplicate|unique/i.test(error.message || "")) {
    await admin.from("mail_outbox").update({
      subject: message.subject,
      html: message.html,
      from_kind: message.fromKind || "product",
      template_key: message.templateKey ?? null,
      updated_at: new Date().toISOString(),
    }).eq("idempotency_key", message.idempotencyKey).in("status", ["pending", "failed", "skipped"]);
    return { queued: true, fallback: false };
  }
  if (isMissingSchema(error)) return { queued: false, fallback: true };
  return { queued: false, fallback: false, error: error.message };
}

export async function dispatchPendingMail(admin: SupabaseClient, limit = 25, userId?: string): Promise<DispatchResult> {
  const result: DispatchResult = { sent: 0, failed: 0, skipped: 0, pending: 0 };
  const nowIso = new Date().toISOString();
  const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();
  await admin
    .from("mail_outbox")
    .update({ status: "pending", updated_at: nowIso })
    .eq("status", "sending")
    .lt("updated_at", staleBefore);

  const configured = await mailConfigured(admin);
  const statuses = configured ? ["pending", "failed", "skipped"] : ["pending", "failed"];
  let query = admin
    .from("mail_outbox")
    .select("id, to_email, subject, html, from_kind, attempts, status")
    .in("status", statuses)
    .lte("next_attempt_at", nowIso)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (userId) query = query.eq("user_id", userId);
  const { data, error } = await query;

  if (error) {
    if (isMissingSchema(error)) return result;
    throw new Error(error.message);
  }

  for (const row of data ?? []) {
    const { data: claimed } = await admin
      .from("mail_outbox")
      .update({ status: "sending", updated_at: nowIso, attempts: (row.attempts || 0) + 1 })
      .eq("id", row.id)
      .in("status", statuses)
      .select("id")
      .maybeSingle();
    if (!claimed) continue;

    const sent = await sendResend(row.to_email, row.subject, row.html, row.from_kind, admin, row.id);
    if (sent.ok) {
      await admin.from("mail_outbox").update({
        status: "sent",
        sent_at: new Date().toISOString(),
        resend_id: sent.id ?? null,
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq("id", row.id);
      result.sent += 1;
      continue;
    }

    const attempts = (row.attempts || 0) + 1;
    const missingKey = !configured;
    const giveUp = missingKey || attempts >= 8;
    const waitMinutes = Math.min(60, 2 ** Math.min(attempts, 6));
    await admin.from("mail_outbox").update({
      status: giveUp ? "skipped" : "failed",
      last_error: sent.error ?? "Send failed",
      next_attempt_at: new Date(Date.now() + waitMinutes * 60_000).toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", row.id);
    if (giveUp) result.skipped += 1;
    else result.failed += 1;
  }

  let pendingQuery = admin.from("mail_outbox").select("id", { count: "exact", head: true }).in("status", ["pending", "failed", "sending"]);
  if (userId) pendingQuery = pendingQuery.eq("user_id", userId);
  const { count } = await pendingQuery;
  result.pending = count ?? 0;
  return result;
}

export async function deliverMail(admin: SupabaseClient, message: MailMessage): Promise<{ emailed: boolean; queued: boolean }> {
  const queued = await enqueueMail(admin, message);
  if (queued.queued) {
    await dispatchPendingMail(admin, 10);
    const { data } = await admin
      .from("mail_outbox")
      .select("status")
      .eq("idempotency_key", message.idempotencyKey)
      .maybeSingle();
    return { emailed: data?.status === "sent", queued: true };
  }
  if (queued.fallback) {
    const sent = await sendResend(message.to, message.subject, message.html, message.fromKind, admin, message.idempotencyKey);
    return { emailed: sent.ok, queued: false };
  }
  return { emailed: false, queued: false };
}

export async function allowMailRate(admin: SupabaseClient, bucket: string, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await admin.rpc("mail_rate_allow", {
    p_bucket: bucket,
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("mail_rate_allow failed:", error.message);
    return false;
  }
  return data !== false;
}

export async function sweepAndDispatch(admin: SupabaseClient): Promise<{ sweep: unknown; dispatch: DispatchResult }> {
  const { data: sweep, error } = await admin.rpc("sweep_mail_events");
  if (error && !isMissingSchema(error)) console.error("sweep_mail_events failed:", error.message);
  const dispatch = await dispatchPendingMail(admin, 50);
  return { sweep: sweep ?? null, dispatch };
}
