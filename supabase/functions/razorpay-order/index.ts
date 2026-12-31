import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { corsHeadersFor } from "../_shared/cors.ts";
import { createHmac, timingSafeEqual } from "node:crypto";
import { deliverMail, dispatchPendingMail, escapeHtml, isMissingSchema, renderProductEmail, siteUrl } from "../_shared/mail.ts";

function isMissingRpc(error: { message?: string; code?: string } | null) {
  const message = error?.message || "";
  return error?.code === "PGRST202" || /could not find the function|schema cache/i.test(message);
}

async function resolveStudentGate(
  client: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>; from: (table: string) => any },
  userId: string,
): Promise<{ error?: string; message?: string | null }> {
  const { data, error } = await client.rpc("student_product_gate", { p_user: userId });
  if (!error) return { message: typeof data === "string" && data ? data : null };
  if (!isMissingRpc(error)) return { error: "Could not confirm account access. Try again." };
  const preferred = await client.from("profiles").select("role, status, birth_year, guardian_consent_at").eq("id", userId).maybeSingle();
  const profile = preferred.error
    ? (await client.from("profiles").select("role, birth_year, guardian_consent_at").eq("id", userId).maybeSingle()).data
    : preferred.data;
  if (!profile) return { error: "Your profile could not be found." };
  if (profile.status === "SUSPENDED") return { message: "Your account is suspended." };
  if (profile.role === "ADMIN") return { message: null };
  if (profile.birth_year == null) return { message: "Finish onboarding before using this feature." };
  const year = new Date().getFullYear();
  if (profile.birth_year > year || profile.birth_year < year - 90) return { message: "Enter a valid birth year before using this feature." };
  if (year - profile.birth_year < 18 && !profile.guardian_consent_at) {
    return { message: "A parent or guardian must approve this account first." };
  }
  return { message: null };
}

type RazorpayConfig = {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  source: "database" | "environment" | "mixed" | "missing";
};

async function loadRazorpay(admin: ReturnType<typeof createClient>): Promise<RazorpayConfig> {
  const { data, error } = await admin
    .from("integration_secrets")
    .select("key, value")
    .in("key", ["razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret"]);
  if (error) {
    console.error("Could not read Razorpay secrets from integration_secrets:", error.message);
  }
  const saved = new Map((data ?? []).map((row: { key: string; value: string }) => [row.key, row.value]));
  const envId = Deno.env.get("RAZORPAY_KEY_ID") || "";
  const envSecret = Deno.env.get("RAZORPAY_KEY_SECRET") || "";
  const envWebhook = Deno.env.get("RAZORPAY_WEBHOOK_SECRET") || "";
  const keyId = (saved.get("razorpay_key_id") || envId).trim();
  const keySecret = (saved.get("razorpay_key_secret") || envSecret).trim();
  const webhookSecret = (saved.get("razorpay_webhook_secret") || envWebhook).trim();
  const fromDb = Boolean(saved.get("razorpay_key_id") || saved.get("razorpay_key_secret"));
  const fromEnv = Boolean(envId || envSecret);
  const source = keyId && keySecret
    ? (fromDb && fromEnv ? "mixed" : fromDb ? "database" : "environment")
    : "missing";
  return { keyId, keySecret, webhookSecret, source };
}

function signaturesMatch(expected: string, actual: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

function periodMs(period: string): number | null {
  if (period === "YEARLY") return 365 * 24 * 60 * 60 * 1000;
  if (period === "QUARTERLY") return 90 * 24 * 60 * 60 * 1000;
  if (period === "LIFETIME" || period === "ONE_TIME") return null;
  return 30 * 24 * 60 * 60 * 1000;
}

async function insertTransaction(
  admin: ReturnType<typeof createClient>,
  row: Record<string, unknown>,
  select: string,
) {
  const first = await admin.from("transactions").insert(row).select(select).single();
  if (!first.error) return first;
  if (!isMissingSchema(first.error)) return first;
  const fallback = { ...row };
  delete fallback.taxable_inr;
  delete fallback.gst_inr;
  return await admin.from("transactions").insert(fallback).select(select).single();
}

async function notifyBilling(
  admin: ReturnType<typeof createClient>,
  userId: string,
  type: string,
  title: string,
  body: string,
) {
  const { data: note, error } = await admin.from("notification_log").insert({
    user_id: userId,
    type,
    title,
    body,
  }).select("id").maybeSingle();
  if (error) console.error("Billing notification insert failed:", error.message);

  const { data: profile } = await admin.from("profiles").select("email").eq("id", userId).maybeSingle();
  const email = profile?.email;
  if (!email) {
    await dispatchPendingMail(admin, 10);
    return;
  }
  await deliverMail(admin, {
    to: email,
    subject: title,
    html: renderProductEmail({
      title,
      bodyHtml: `<p>${escapeHtml(body)}</p>`,
      ctaHref: `${siteUrl()}/billing`,
      ctaLabel: "Open billing",
    }),
    idempotencyKey: note?.id ? `notif:${note.id}` : `billing:${userId}:${type}:${title}`,
    userId,
    notificationLogId: note?.id ?? null,
    templateKey: type,
    fromKind: "billing",
  });
}

async function activatePaidPlan(
  admin: ReturnType<typeof createClient>,
  txn: { id: string; user_id: string; plan_id: string | null; amount_inr: number; promo_code_id: string | null; status: string },
  paymentId: string,
  signature: string,
  method: string | null,
) {
  const { data: rpcResult, error: rpcError } = await admin.rpc("activate_paid_transaction", {
    p_transaction_id: txn.id,
    p_payment_id: paymentId,
    p_signature: signature || "",
    p_method: method?.toUpperCase() || "RAZORPAY",
  });
  if (!rpcError && rpcResult && typeof rpcResult === "object") {
    const result = rpcResult as {
      activated?: boolean;
      claimed_now?: boolean;
      event?: string;
      plan_name?: string;
      expires_at?: string | null;
      amount_inr?: number;
      user_id?: string;
    };
    if (!result.activated) return;
    if (!result.claimed_now) {
      await dispatchPendingMail(admin, 10);
      return;
    }
    const eventType = result.event || "PAYMENT_SUCCESS";
    const title = eventType === "PLAN_RENEWED" ? "Plan renewed" : eventType === "PLAN_UPGRADED" ? "Plan upgraded" : "Payment successful";
    const until = result.expires_at ? ` Valid until ${new Date(result.expires_at).toLocaleDateString("en-IN")}.` : "";
    await notifyBilling(
      admin,
      result.user_id || txn.user_id,
      eventType,
      title,
      `Your payment of ₹${result.amount_inr ?? txn.amount_inr} was successful. ${result.plan_name || "Your plan"} is now active.${until} This is a one-time payment for the selected period.`,
    );
    return;
  }
  if (rpcError && !isMissingRpc(rpcError) && !isMissingSchema(rpcError)) throw rpcError;

  let claimedNow = false;
  if (txn.status !== "SUCCESS") {
    const { data: claimed, error: txnError } = await admin
      .from("transactions")
      .update({
        status: "SUCCESS",
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
        payment_method: method?.toUpperCase() || "RAZORPAY",
      })
      .eq("id", txn.id)
      .in("status", ["PENDING", "FAILED"])
      .select("id")
      .maybeSingle();
    if (txnError) throw txnError;
    if (claimed) {
      claimedNow = true;
    } else {
      const { data: latest } = await admin.from("transactions").select("status").eq("id", txn.id).maybeSingle();
      if (latest?.status !== "SUCCESS") return;
    }
  }

  if (!txn.plan_id) return;

  const { data: plan, error: planError } = await admin
    .from("subscription_plans")
    .select("id, name, slug, price_inr, billing_period")
    .eq("id", txn.plan_id)
    .maybeSingle();
  if (planError) throw planError;
  if (!plan) return;

  const { data: alreadyActive } = await admin
    .from("user_subscriptions")
    .select("id")
    .eq("user_id", txn.user_id)
    .eq("status", "ACTIVE")
    .eq("razorpay_payment_id", paymentId)
    .maybeSingle();
  if (alreadyActive) return;

  const { data: current } = await admin
    .from("user_subscriptions")
    .select("id, plan_id, expires_at, plan:plan_id(price_inr, slug, name)")
    .eq("user_id", txn.user_id)
    .eq("status", "ACTIVE")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const currentPlan = Array.isArray(current?.plan) ? current?.plan[0] : current?.plan;
  const now = Date.now();
  const duration = periodMs(plan.billing_period);
  const currentExpiry = current?.expires_at ? new Date(current.expires_at).getTime() : null;
  const samePlan = current?.plan_id === plan.id && currentExpiry && currentExpiry > now;
  const upgrading = (currentPlan?.price_inr ?? 0) > 0 && plan.price_inr > (currentPlan?.price_inr ?? 0) && currentExpiry && currentExpiry > now;
  let expiresAt: string | null = null;
  if (duration !== null) {
    const base = samePlan ? currentExpiry! : now;
    const carried = upgrading ? currentExpiry! - now : 0;
    expiresAt = new Date(base + duration + carried).toISOString();
  }

  const { error: expireError } = await admin
    .from("user_subscriptions")
    .update({ status: "EXPIRED" })
    .eq("user_id", txn.user_id)
    .eq("status", "ACTIVE");
  if (expireError) throw expireError;

  const { error: insertError } = await admin.from("user_subscriptions").insert({
    user_id: txn.user_id,
    plan_id: plan.id,
    status: "ACTIVE",
    expires_at: expiresAt,
    razorpay_payment_id: paymentId,
  });
  if (insertError) throw insertError;

  if (!claimedNow) {
    await dispatchPendingMail(admin, 10);
    return;
  }

  const eventType = samePlan ? "PLAN_RENEWED" : upgrading ? "PLAN_UPGRADED" : "PAYMENT_SUCCESS";
  const title = samePlan ? "Plan renewed" : upgrading ? "Plan upgraded" : "Payment successful";
  const until = expiresAt ? ` Valid until ${new Date(expiresAt).toLocaleDateString("en-IN")}.` : "";
  await notifyBilling(
    admin,
    txn.user_id,
    eventType,
    title,
    `Your payment of ₹${txn.amount_inr} was successful. ${plan.name} is now active.${until} This is a one-time payment for the selected period.`,
  );
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req, "GET, POST, PUT, DELETE, OPTIONS");
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    if (req.method === "GET") {
      const razorpay = await loadRazorpay(adminClient);
      return new Response(JSON.stringify({
        configured: Boolean(razorpay.keyId && razorpay.keySecret),
        webhook_configured: Boolean(razorpay.webhookSecret),
        missing: [
          !razorpay.keyId ? "key_id" : null,
          !razorpay.keySecret ? "key_secret" : null,
        ].filter(Boolean),
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing auth header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: userError } = await adminClient.auth.getUser(token);
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();

    if (body?.action === "cancel") {
      const txnId = typeof body.txn_id === "string" ? body.txn_id : "";
      if (!txnId) {
        return new Response(JSON.stringify({ error: "Transaction id is required." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: pendingTxn } = await adminClient
        .from("transactions")
        .select("id, status, user_id")
        .eq("id", txnId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!pendingTxn) {
        return new Response(JSON.stringify({ error: "Transaction not found." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (pendingTxn.status === "PENDING") {
        await adminClient.from("transactions").update({
          failure_reason: "Checkout closed; payment may still complete",
        }).eq("id", pendingTxn.id).eq("status", "PENDING");
      }
      return new Response(JSON.stringify({ cancelled: false, pending: pendingTxn.status === "PENDING" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body?.action === "plan_emails") {
      const dispatch = await dispatchPendingMail(adminClient, 25, user.id);
      return new Response(JSON.stringify({ emailed: true, dispatch }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body?.action === "refund" || body?.action === "sync") {
      const { data: staffProfile } = await adminClient
        .from("profiles")
        .select("role, status")
        .eq("id", user.id)
        .maybeSingle();
      if (staffProfile?.role !== "ADMIN" || staffProfile?.status === "SUSPENDED") {
        return new Response(JSON.stringify({ error: "Only administrators can do this." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const txnId = typeof body.transaction_id === "string" ? body.transaction_id : "";
      if (!txnId) {
        return new Response(JSON.stringify({ error: "Transaction id is required." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: txn } = await adminClient
        .from("transactions")
        .select("id, user_id, plan_id, amount_inr, promo_code_id, status, razorpay_order_id, razorpay_payment_id")
        .eq("id", txnId)
        .maybeSingle();
      if (!txn) {
        return new Response(JSON.stringify({ error: "Transaction not found." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const razorpay = await loadRazorpay(adminClient);

      if (body.action === "sync") {
        if (!razorpay.keyId || !razorpay.keySecret) {
          return new Response(JSON.stringify({ error: "Payment gateway key is not configured.", configured: false }), {
            status: 503,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (!txn.razorpay_order_id) {
          return new Response(JSON.stringify({ error: "This transaction has no Razorpay order to check." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const paymentsRes = await fetch(`https://api.razorpay.com/v1/orders/${txn.razorpay_order_id}/payments`, {
          headers: { Authorization: `Basic ${btoa(`${razorpay.keyId}:${razorpay.keySecret}`)}` },
        });
        if (!paymentsRes.ok) {
          return new Response(JSON.stringify({ error: "Razorpay could not be queried for this order." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const paymentsPayload = await paymentsRes.json() as { items?: Array<{ id?: string; status?: string; amount?: number }> };
        const captured = (paymentsPayload.items || []).find((item) => item.status === "captured");
        if (!captured?.id) {
          return new Response(JSON.stringify({ paid: false, status: txn.status }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (Number(captured.amount) !== txn.amount_inr * 100) {
          await adminClient.from("transactions").update({
            status: "AMOUNT_MISMATCH",
            failure_reason: "Paid amount does not match this order",
            razorpay_payment_id: captured.id,
          }).eq("id", txn.id);
          return new Response(JSON.stringify({ error: "Paid amount does not match this order.", status: "AMOUNT_MISMATCH" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        await activatePaidPlan(adminClient, txn, captured.id, "", "RAZORPAY");
        return new Response(JSON.stringify({ paid: true, status: "SUCCESS" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const refundRequestId = typeof body.refund_request_id === "string" ? body.refund_request_id : "";
      const adminNote = typeof body.admin_note === "string" ? body.admin_note : null;
      let razorpayRefundId: string | null = null;
      let localOnly = false;

      if (txn.status === "REFUNDED") {
        return new Response(JSON.stringify({ refunded: true, idempotent: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (txn.status !== "SUCCESS" && txn.status !== "REFUND_PENDING") {
        return new Response(JSON.stringify({ error: "Only a successful payment can be refunded." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const promoOrZero = txn.amount_inr === 0 || String(txn.razorpay_payment_id || "").startsWith("promo-");
      if (txn.razorpay_payment_id && !promoOrZero) {
        if (!razorpay.keyId || !razorpay.keySecret) {
          return new Response(JSON.stringify({ error: "Payment gateway key is not configured.", configured: false }), {
            status: 503,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const refundRes = await fetch(`https://api.razorpay.com/v1/payments/${txn.razorpay_payment_id}/refund`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${btoa(`${razorpay.keyId}:${razorpay.keySecret}`)}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ amount: txn.amount_inr * 100 }),
        });
        if (!refundRes.ok) {
          const detail = await refundRes.text();
          return new Response(JSON.stringify({ error: "Razorpay refund failed.", detail }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const refundPayload = await refundRes.json() as { id?: string };
        razorpayRefundId = refundPayload.id || null;
      } else {
        localOnly = true;
      }

      const { error: refundRpcError } = await adminClient.rpc("refund_paid_transaction", {
        p_transaction_id: txn.id,
        p_refunded_by: user.id,
      });
      if (refundRpcError) {
        if (!isMissingRpc(refundRpcError) && !isMissingSchema(refundRpcError)) throw refundRpcError;
        await adminClient.from("transactions").update({
          status: "REFUNDED",
          refund_amount_inr: txn.amount_inr,
          refunded_at: new Date().toISOString(),
          refunded_by: user.id,
        }).eq("id", txn.id);

        if (txn.user_id) {
          const { data: activeRows } = await adminClient
            .from("user_subscriptions")
            .select("id, plan_id, razorpay_payment_id, plan:plan_id(price_inr)")
            .eq("user_id", txn.user_id)
            .eq("status", "ACTIVE");
          const paidActive = (activeRows ?? []).filter((row: { plan: { price_inr?: number } | { price_inr?: number }[] | null }) => {
            const plan = Array.isArray(row.plan) ? row.plan[0] : row.plan;
            return (plan?.price_inr ?? 0) > 0;
          });
          const refundClosesCurrent = paidActive.some((row: { razorpay_payment_id?: string | null; plan_id?: string | null }) =>
            (txn.razorpay_payment_id && row.razorpay_payment_id === txn.razorpay_payment_id)
            || (!row.razorpay_payment_id && txn.plan_id && row.plan_id === txn.plan_id)
          );
          if (refundClosesCurrent || paidActive.length === 0) {
            await adminClient
              .from("user_subscriptions")
              .update({ status: "EXPIRED", expires_at: new Date().toISOString() })
              .eq("user_id", txn.user_id)
              .eq("status", "ACTIVE");
            const { data: freePlan } = await adminClient
              .from("subscription_plans")
              .select("id")
              .eq("slug", "free")
              .maybeSingle();
            if (freePlan?.id) {
              await adminClient.from("user_subscriptions").insert({
                user_id: txn.user_id,
                plan_id: freePlan.id,
                status: "ACTIVE",
                started_at: new Date().toISOString(),
              });
            }
          }
        }
      }

      await notifyBilling(
        adminClient,
        txn.user_id,
        "REFUND_APPROVED",
        "Refund approved",
        `A refund of ₹${txn.amount_inr} was approved. Paid plan access for this payment has ended.`,
      );

      if (refundRequestId) {
        await adminClient.from("refund_requests").update({
          status: "APPROVED",
          admin_note: adminNote,
          processed_by: user.id,
          processed_at: new Date().toISOString(),
        }).eq("id", refundRequestId);
      }

      return new Response(JSON.stringify({ refunded: true, razorpay_refund_id: razorpayRefundId, local_only: localOnly }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body?.action === "verify") {
      const orderId = typeof body.razorpay_order_id === "string" ? body.razorpay_order_id : "";
      const paymentId = typeof body.razorpay_payment_id === "string" ? body.razorpay_payment_id : "";
      const signature = typeof body.razorpay_signature === "string" ? body.razorpay_signature : "";
      const txnId = typeof body.txn_id === "string" ? body.txn_id : "";
      if (!orderId || !paymentId || !signature || !txnId) {
        return new Response(JSON.stringify({ error: "Payment verification data is incomplete." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const razorpay = await loadRazorpay(adminClient);
      if (!razorpay.keySecret) {
        return new Response(JSON.stringify({ error: "Payment gateway key is not configured.", pending: true }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const expected = createHmac("sha256", razorpay.keySecret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");
      if (!signaturesMatch(expected, signature)) {
        return new Response(JSON.stringify({ error: "Payment signature could not be verified.", pending: true }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: txn } = await adminClient
        .from("transactions")
        .select("id, user_id, plan_id, amount_inr, promo_code_id, status, razorpay_order_id")
        .eq("id", txnId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!txn || txn.razorpay_order_id !== orderId) {
        return new Response(JSON.stringify({ error: "Transaction not found for this payment." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!razorpay.keyId) {
        return new Response(JSON.stringify({ error: "Payment gateway key is not configured.", pending: true }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const paymentRes = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
        headers: { Authorization: `Basic ${btoa(`${razorpay.keyId}:${razorpay.keySecret}`)}` },
      });
      if (!paymentRes.ok) {
        return new Response(JSON.stringify({ error: "The payment could not be confirmed with Razorpay.", pending: true }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const payment = await paymentRes.json() as { order_id?: string; amount?: number; status?: string; method?: string };
      const paidAmountPaise = Number(payment.amount);
      if (payment.order_id !== orderId || payment.status !== "captured") {
        return new Response(JSON.stringify({
          error: payment.status === "authorized" ? "Payment is authorized but not captured yet." : "The payment could not be confirmed with Razorpay.",
          pending: true,
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!Number.isFinite(paidAmountPaise) || paidAmountPaise !== txn.amount_inr * 100) {
        await adminClient.from("transactions").update({
          status: "AMOUNT_MISMATCH",
          failure_reason: "Paid amount does not match this order",
          razorpay_payment_id: paymentId,
        }).eq("id", txn.id);
        return new Response(JSON.stringify({ error: "Paid amount does not match this order.", status: "AMOUNT_MISMATCH" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await activatePaidPlan(adminClient, txn, paymentId, signature, payment.method || "RAZORPAY");
      return new Response(JSON.stringify({ verified: true, status: "SUCCESS" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { planSlug, promoCode, referralCode } = body;

    if (!planSlug || typeof planSlug !== "string") {
      return new Response(JSON.stringify({ error: "Invalid request" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: plan, error: planError } = await adminClient
      .from("subscription_plans")
      .select("id, name, slug, price_inr, billing_period")
      .eq("slug", planSlug)
      .eq("is_active", true)
      .maybeSingle();

    if (planError || !plan) {
      return new Response(JSON.stringify({ error: "Plan not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (plan.price_inr === 0 || plan.slug === "free") {
      return new Response(JSON.stringify({ error: "Cannot create order for free plan" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: currentSub } = await adminClient
      .from("user_subscriptions")
      .select("expires_at, plan:plan_id(price_inr, name, slug)")
      .eq("user_id", user.id)
      .eq("status", "ACTIVE")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const currentPlan = Array.isArray(currentSub?.plan) ? currentSub?.plan[0] : currentSub?.plan;
    const currentActive = currentSub && (!currentSub.expires_at || new Date(currentSub.expires_at).getTime() > Date.now());
    if (currentActive && (currentPlan?.price_inr ?? 0) > plan.price_inr) {
      return new Response(JSON.stringify({
        error: `You are on ${currentPlan?.name}. A lower plan can start after the current paid period ends.`,
      }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const gate = await resolveStudentGate(adminClient, user.id);
    if (gate.error) {
      return new Response(JSON.stringify({ error: gate.error }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (gate.message) {
      return new Response(JSON.stringify({ error: gate.message }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const originalAmount = plan.price_inr;
    let discountInr = 0;
    let promoCodeId: string | null = null;
    let referralDiscountInr = 0;
    let storedReferral: string | null = null;

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: `Bearer ${token}` } } },
    );

    if (promoCode && typeof promoCode === "string") {
      const { data: promoResult, error: promoErr } = await userClient.rpc("validate_promo_code", {
        p_code: promoCode.trim(),
        p_plan_slug: planSlug,
        p_amount: originalAmount,
      });
      if (promoErr || !promoResult?.[0]?.valid) {
        return new Response(JSON.stringify({ error: promoResult?.[0]?.message || promoErr?.message || "This promo code is not valid." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      discountInr = promoResult[0].discount_inr;
      promoCodeId = promoResult[0].promo_code_id;
    }

    if (referralCode && typeof referralCode === "string") {
      if (discountInr >= originalAmount) {
        return new Response(JSON.stringify({ error: "A referral discount cannot be combined with a fully discounted promo." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const remaining = Math.max(0, originalAmount - discountInr);
      const { data: refResult, error: refErr } = await userClient.rpc("apply_referral_discount", {
        p_code: referralCode.trim(),
        p_amount: remaining,
      });
      if (refErr || !refResult?.[0]?.valid) {
        return new Response(JSON.stringify({ error: "This referral code is not valid for this checkout." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      referralDiscountInr = Math.min(refResult[0].discount_inr, remaining);
      storedReferral = referralCode.trim().toUpperCase();
    }

    const totalDiscount = discountInr + referralDiscountInr;
    const finalAmount = Math.max(0, originalAmount - totalDiscount);
    if (finalAmount === 0 && discountInr < originalAmount) {
      return new Response(JSON.stringify({ error: "Referral and promo discounts cannot combine into a free paid plan." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const gstAmount = Math.round(finalAmount * 0.18);
    const totalAmount = finalAmount + gstAmount;
    const taxableAmount = finalAmount;

    const invoiceNumber = `MN-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    await adminClient
      .from("transactions")
      .update({
        status: "FAILED",
        failure_reason: "Replaced by a newer checkout",
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", user.id)
      .eq("status", "PENDING")
      .is("razorpay_payment_id", null)
      .is("razorpay_order_id", null);

    if (totalAmount === 0) {
      const { data: freeTxn, error: freeTxnError } = await insertTransaction(adminClient, {
          user_id: user.id,
          plan_id: plan.id,
          promo_code_id: promoCodeId,
          original_amount_inr: originalAmount,
          discount_inr: discountInr,
          referral_discount_inr: referralDiscountInr,
          referral_code: storedReferral,
          amount_inr: 0,
          taxable_inr: 0,
          gst_inr: 0,
          status: "PENDING",
          payment_method: "PROMO",
          invoice_number: invoiceNumber,
        }, "id, invoice_number, amount_inr, user_id, plan_id, promo_code_id, status");
      if (freeTxnError || !freeTxn) {
        return new Response(JSON.stringify({ error: "Failed to create transaction" }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      await activatePaidPlan(adminClient, freeTxn, `promo-${freeTxn.id}`, "", "PROMO");
      return new Response(JSON.stringify({
        activated: true,
        amount: 0,
        txnId: freeTxn.id,
        invoiceNumber: freeTxn.invoice_number,
        planName: plan.name,
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const razorpay = await loadRazorpay(adminClient);
    if (!razorpay.keyId || !razorpay.keySecret) {
      return new Response(JSON.stringify({ error: "Payment gateway key is not configured." }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: txn, error: txnError } = await insertTransaction(adminClient, {
        user_id: user.id,
        plan_id: plan.id,
        promo_code_id: promoCodeId,
        original_amount_inr: originalAmount,
        discount_inr: discountInr,
        referral_discount_inr: referralDiscountInr,
        referral_code: storedReferral,
        amount_inr: totalAmount,
        taxable_inr: taxableAmount,
        gst_inr: gstAmount,
        status: "PENDING",
        payment_method: totalAmount === 0 ? "PROMO" : "RAZORPAY",
        invoice_number: invoiceNumber,
      }, "id, invoice_number, amount_inr");

    if (txnError || !txn) {
      return new Response(JSON.stringify({ error: "Failed to create transaction" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const razorpayKeyId = razorpay.keyId;
    const razorpayKeySecret = razorpay.keySecret;

    const orderPayload = {
      amount: totalAmount * 100,
      currency: "INR",
      receipt: invoiceNumber,
      notes: {
        transaction_id: txn.id,
        user_id: user.id,
        plan: plan.slug,
      },
    };

    const orderResponse = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Basic ${btoa(`${razorpayKeyId}:${razorpayKeySecret}`)}`,
      },
      body: JSON.stringify(orderPayload),
    });

    if (!orderResponse.ok) {
      const errBody = await orderResponse.text();
      console.error("Razorpay order creation failed:", errBody);
      await adminClient
        .from("transactions")
        .update({ status: "FAILED", failure_reason: "Gateway error creating order" })
        .eq("id", txn.id);

      return new Response(JSON.stringify({ error: "Could not create payment order. Please try again." }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const order = await orderResponse.json();

    const { error: orderPersistError } = await adminClient
      .from("transactions")
      .update({ razorpay_order_id: order.id, updated_at: new Date().toISOString() })
      .eq("id", txn.id);
    if (orderPersistError) {
      console.error("Could not persist Razorpay order id:", orderPersistError.message);
      return new Response(JSON.stringify({ error: "Could not save the payment order. Please try again." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      orderId: order.id,
      razorpayKeyId,
      amount: totalAmount,
      currency: "INR",
      txnId: txn.id,
      invoiceNumber: txn.invoice_number,
      planName: plan.name,
      studentName: user.email?.split("@")[0] || "Student",
      studentEmail: user.email || "",
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("razorpay-order error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
