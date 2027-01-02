import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { corsHeadersFor } from "../_shared/cors.ts";
import { createHmac, timingSafeEqual } from "node:crypto";
import { deliverMail, dispatchPendingMail, escapeHtml, isMissingSchema, renderProductEmail, siteUrl, staffSupportEmail } from "../_shared/mail.ts";

function isMissingRpc(error: { message?: string; code?: string } | null) {
  const message = error?.message || "";
  return error?.code === "PGRST202" || /could not find the function|schema cache/i.test(message);
}

function periodMs(period: string): number | null {
  if (period === "YEARLY") return 365 * 24 * 60 * 60 * 1000;
  if (period === "QUARTERLY") return 90 * 24 * 60 * 60 * 1000;
  if (period === "LIFETIME" || period === "ONE_TIME") return null;
  return 30 * 24 * 60 * 60 * 1000;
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

async function loadRazorpay(admin: ReturnType<typeof createClient>) {
  const { data, error } = await admin
    .from("integration_secrets")
    .select("key, value")
    .in("key", ["razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret"]);
  if (error) {
    console.error("Could not read Razorpay secrets from integration_secrets:", error.message);
  }
  const saved = new Map((data ?? []).map((row: { key: string; value: string }) => [row.key, row.value]));
  return {
    keyId: (saved.get("razorpay_key_id") || Deno.env.get("RAZORPAY_KEY_ID") || "").trim(),
    keySecret: (saved.get("razorpay_key_secret") || Deno.env.get("RAZORPAY_KEY_SECRET") || "").trim(),
    webhookSecret: (saved.get("razorpay_webhook_secret") || Deno.env.get("RAZORPAY_WEBHOOK_SECRET") || "").trim(),
  };
}

function signaturesMatch(expected: string, actual: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function activateCapturedPayment(
  supabase: ReturnType<typeof createClient>,
  txn: { id: string; user_id: string; plan_id: string | null; amount_inr: number; status: string },
  razorpayPaymentId: string,
  razorpaySignature: string | null,
  paymentMethod: string | null,
) {
  const { data: rpcResult, error: rpcError } = await supabase.rpc("activate_paid_transaction", {
    p_transaction_id: txn.id,
    p_payment_id: razorpayPaymentId,
    p_signature: razorpaySignature || "",
    p_method: paymentMethod?.toUpperCase() || "RAZORPAY",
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
    if (!result.activated) return result;
    if (result.claimed_now) {
      const eventType = result.event || "PAYMENT_SUCCESS";
      const title = eventType === "PLAN_RENEWED" ? "Plan renewed" : eventType === "PLAN_UPGRADED" ? "Plan upgraded" : "Payment successful";
      const until = result.expires_at ? ` Valid until ${new Date(result.expires_at).toLocaleDateString("en-IN")}.` : "";
      await notifyBilling(
        supabase,
        result.user_id || txn.user_id,
        eventType,
        title,
        `Your payment of ₹${result.amount_inr ?? txn.amount_inr} was successful. ${result.plan_name || "Your plan"} is now active.${until} This is a one-time payment for the selected period.`,
      );
    }
    return result;
  }
  if (rpcError && !isMissingRpc(rpcError) && !isMissingSchema(rpcError)) throw rpcError;

  if (txn.status === "SUCCESS") {
    const { data: alreadyActive } = await supabase
      .from("user_subscriptions")
      .select("id")
      .eq("user_id", txn.user_id)
      .eq("status", "ACTIVE")
      .eq("razorpay_payment_id", razorpayPaymentId)
      .maybeSingle();
    if (alreadyActive || !txn.plan_id) return { activated: true, claimed_now: false };
  } else {
    const { data: claimed } = await supabase
      .from("transactions")
      .update({
        status: "SUCCESS",
        razorpay_payment_id: razorpayPaymentId,
        razorpay_signature: razorpaySignature,
        payment_method: paymentMethod?.toUpperCase() || "RAZORPAY",
      })
      .eq("id", txn.id)
      .in("status", ["PENDING", "FAILED", "CANCELLED"])
      .select("id")
      .maybeSingle();
    if (!claimed) return { activated: false, claimed_now: false };
  }

  const { data: plan } = await supabase
    .from("subscription_plans")
    .select("id, name, slug, price_inr, billing_period")
    .eq("id", txn.plan_id)
    .maybeSingle();
  if (!plan) {
    await notifyBilling(
      supabase,
      txn.user_id,
      "PAYMENT_SUCCESS",
      "Payment successful",
      `Your payment of ₹${txn.amount_inr} was successful.`,
    );
    return { activated: true, claimed_now: true };
  }

  const { data: current } = await supabase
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

  await supabase
    .from("user_subscriptions")
    .update({ status: "EXPIRED" })
    .eq("user_id", txn.user_id)
    .eq("status", "ACTIVE");

  const { error: insertError } = await supabase
    .from("user_subscriptions")
    .insert({
      user_id: txn.user_id,
      plan_id: plan.id,
      status: "ACTIVE",
      expires_at: expiresAt,
      razorpay_payment_id: razorpayPaymentId,
    });
  if (insertError) throw insertError;

  const eventType = samePlan ? "PLAN_RENEWED" : upgrading ? "PLAN_UPGRADED" : "PAYMENT_SUCCESS";
  const title = samePlan ? "Plan renewed" : upgrading ? "Plan upgraded" : "Payment successful";
  const until = expiresAt ? ` Valid until ${new Date(expiresAt).toLocaleDateString("en-IN")}.` : "";
  await notifyBilling(
    supabase,
    txn.user_id,
    eventType,
    title,
    `Your payment of ₹${txn.amount_inr} was successful. ${plan.name} is now active.${until} This is a one-time payment for the selected period.`,
  );
  return { activated: true, claimed_now: true };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req, "GET, POST, PUT, DELETE, OPTIONS");
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const razorpay = await loadRazorpay(supabase);
    const webhookSecret = razorpay.webhookSecret;

    if (req.method === "GET") {
      return new Response(JSON.stringify({
        ok: true,
        configured: Boolean(webhookSecret),
        keys_configured: Boolean(razorpay.keyId && razorpay.keySecret),
        missing: [
          !razorpay.keyId ? "key_id" : null,
          !razorpay.keySecret ? "key_secret" : null,
          !webhookSecret ? "webhook_secret" : null,
        ].filter(Boolean),
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (req.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!webhookSecret) {
      console.error("Razorpay webhook is not configured: RAZORPAY_WEBHOOK_SECRET must be set");
      return new Response(JSON.stringify({
        error: "Gateway not configured",
        missing: ["webhook_secret"],
      }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const rawBody = await req.text();
    const razorpaySignature = req.headers.get("x-razorpay-signature");
    const expectedSignature = createHmac("sha256", webhookSecret)
      .update(rawBody)
      .digest("hex");

    if (typeof razorpaySignature !== "string" || !signaturesMatch(expectedSignature, razorpaySignature)) {
      console.error("Webhook signature verification failed");
      return new Response(JSON.stringify({ error: "Invalid signature" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let body: {
      event?: string;
      payload?: {
        payment?: { entity?: Record<string, unknown> };
        order?: { entity?: Record<string, unknown> };
        refund?: { entity?: Record<string, unknown> };
      };
    };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid webhook payload" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const event = body.event;
    const paymentEntity = body.payload?.payment?.entity as {
      id?: string;
      order_id?: string;
      status?: string;
      method?: string;
      amount?: number;
      error_description?: string;
      error_reason?: string;
    } | undefined;

    if (event === "refund.processed" || event === "payment.refunded") {
      const refundPaymentId = (body.payload?.refund?.entity?.payment_id as string | undefined) || paymentEntity?.id;
      if (refundPaymentId) {
        const { data: refundTxn } = await supabase
          .from("transactions")
          .select("id, user_id, amount_inr, status")
          .eq("razorpay_payment_id", refundPaymentId)
          .maybeSingle();
        if (refundTxn && refundTxn.status !== "REFUNDED") {
          const { error: refundRpcError } = await supabase.rpc("refund_paid_transaction", {
            p_transaction_id: refundTxn.id,
            p_refunded_by: null,
          });
          if (refundRpcError) {
            if (!isMissingRpc(refundRpcError) && !isMissingSchema(refundRpcError)) throw refundRpcError;
            await supabase.from("transactions").update({
              status: "REFUNDED",
              refund_amount_inr: refundTxn.amount_inr,
              refunded_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }).eq("id", refundTxn.id);
            const { data: activeRows } = await supabase
              .from("user_subscriptions")
              .select("id, razorpay_payment_id, plan:plan_id(price_inr)")
              .eq("user_id", refundTxn.user_id)
              .eq("status", "ACTIVE");
            const currentPaidUsesThisPayment = (activeRows ?? []).some((row: { razorpay_payment_id?: string | null; plan: { price_inr?: number } | { price_inr?: number }[] | null }) => {
              const plan = Array.isArray(row.plan) ? row.plan[0] : row.plan;
              return (plan?.price_inr ?? 0) > 0 && row.razorpay_payment_id === refundPaymentId;
            });
            if (currentPaidUsesThisPayment) {
              await supabase
                .from("user_subscriptions")
                .update({ status: "EXPIRED", expires_at: new Date().toISOString() })
                .eq("user_id", refundTxn.user_id)
                .eq("status", "ACTIVE");
              const { data: freePlan } = await supabase
                .from("subscription_plans")
                .select("id")
                .eq("slug", "free")
                .maybeSingle();
              if (freePlan?.id) {
                await supabase.from("user_subscriptions").insert({
                  user_id: refundTxn.user_id,
                  plan_id: freePlan.id,
                  status: "ACTIVE",
                  started_at: new Date().toISOString(),
                });
              }
            }
          }
          await notifyBilling(
            supabase,
            refundTxn.user_id,
            "REFUND_APPROVED",
            "Refund processed",
            `A refund of ₹${refundTxn.amount_inr} was processed. Paid plan access for this payment has ended.`,
          );
        }
      }
      return new Response(JSON.stringify({ received: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const orderEntity = body.payload?.order?.entity as { id?: string; amount?: number; status?: string } | undefined;
    const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
    const razorpayPaymentId = paymentEntity?.id;
    const paymentStatus = paymentEntity?.status;
    const paymentMethod = paymentEntity?.method;

    if (!razorpayOrderId) {
      return new Response(JSON.stringify({ received: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: txn } = await supabase
      .from("transactions")
      .select("id, user_id, plan_id, amount_inr, status, promo_code_id")
      .eq("razorpay_order_id", razorpayOrderId)
      .maybeSingle();

    if (!txn) {
      console.error("No transaction found for razorpay_order_id:", razorpayOrderId);
      await supabase.from("audit_log").insert({
        actor_id: null,
        action: "PAYMENT_WEBHOOK_UNMATCHED",
        target: razorpayOrderId,
        after_value: {
          event,
          razorpay_payment_id: razorpayPaymentId ?? null,
          payment_status: paymentStatus ?? null,
        },
      });
      return new Response(JSON.stringify({ received: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const capturedEvent = (event === "payment.captured" && paymentStatus === "captured")
      || (event === "order.paid" && (paymentStatus === "captured" || orderEntity?.status === "paid"));

    if (capturedEvent) {
      if (!razorpayPaymentId) {
        return new Response(JSON.stringify({ received: true, message: "Payment id missing" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const paidAmountPaise = Number(paymentEntity?.amount ?? orderEntity?.amount);
      if (!Number.isFinite(paidAmountPaise) || paidAmountPaise !== txn.amount_inr * 100) {
        console.error("Paid amount does not match transaction amount; refusing to activate", {
          paidAmountPaise,
          transactionAmountInr: txn.amount_inr,
          transactionId: txn.id,
        });
        await supabase.from("transactions").update({
          status: "AMOUNT_MISMATCH",
          razorpay_payment_id: razorpayPaymentId,
          discrepancy_note: `Gateway captured ${paidAmountPaise} paise; order expected ${txn.amount_inr * 100} paise.`,
          failure_reason: "Amount mismatch",
          updated_at: new Date().toISOString(),
        }).eq("id", txn.id);
        await notifyBilling(
          supabase,
          txn.user_id,
          "AMOUNT_MISMATCH",
          "Payment amount mismatch",
          `A payment was captured for invoice-linked order ${txn.id}, but the amount did not match. Staff must reconcile this before a plan is activated.`,
        );
        await deliverMail(supabase, {
          to: staffSupportEmail(),
          subject: "Payment amount mismatch",
          html: renderProductEmail({
            title: "Payment amount mismatch",
            bodyHtml: `<p>Transaction ${escapeHtml(String(txn.id))} captured a different amount than the order. Status is AMOUNT_MISMATCH.</p>`,
          }),
          idempotencyKey: `amount-mismatch:${txn.id}`,
          templateKey: "AMOUNT_MISMATCH",
          fromKind: "billing",
        });
        return new Response(JSON.stringify({ received: true, message: "Amount mismatch recorded" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await activateCapturedPayment(supabase, txn, razorpayPaymentId, razorpaySignature, paymentMethod || "RAZORPAY");
    } else if (event === "payment.failed") {
      if (txn.status === "SUCCESS") {
        return new Response(JSON.stringify({ received: true, message: "Already processed" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const failReason = paymentEntity?.error_description || paymentEntity?.error_reason || "Payment failed";
      const { data: failed } = await supabase
        .from("transactions")
        .update({
          status: "FAILED",
          razorpay_payment_id: razorpayPaymentId,
          failure_reason: failReason,
          updated_at: new Date().toISOString(),
        })
        .eq("id", txn.id)
        .in("status", ["PENDING", "FAILED", "CANCELLED"])
        .select("id")
        .maybeSingle();
      if (!failed) {
        return new Response(JSON.stringify({ received: true, message: "Already processed" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await notifyBilling(
        supabase,
        txn.user_id,
        "PAYMENT_FAILED",
        "Payment failed",
        `Your payment of ₹${txn.amount_inr} could not be processed: ${failReason}. No plan change was made. You can try again from checkout.`,
      );
    }

    return new Response(JSON.stringify({ received: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("razorpay-webhook error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
