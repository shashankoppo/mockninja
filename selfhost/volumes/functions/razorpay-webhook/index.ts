import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { createHmac, timingSafeEqual } from "node:crypto";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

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
  const { error } = await admin.from("notification_log").insert({
    user_id: userId,
    type,
    title,
    body,
  });
  if (error) console.error("Billing notification insert failed:", error.message);

  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  if (!resendApiKey) return;
  const { data: authUser } = await admin.auth.admin.getUserById(userId);
  const email = authUser.user?.email;
  if (!email) return;
  const emailResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "Mock Ninja <noreply@mockninja.in>",
      to: [email],
      subject: title,
      html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto"><h2>${title}</h2><p>${body}</p><p>Secured by ELSxGlobal · Technical partner of Mock Ninja.</p><p><a href="https://mockninja.in/billing">Open billing</a></p></div>`,
    }),
  });
  if (!emailResponse.ok) {
    console.error("Billing email send failed:", await emailResponse.text());
  }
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

Deno.serve(async (req: Request) => {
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

    if (!webhookSecret) {
      console.error("Razorpay webhook is not configured: RAZORPAY_WEBHOOK_SECRET must be set");
      return new Response(JSON.stringify({ error: "Gateway not configured" }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const rawBody = await req.text();
    const body = JSON.parse(rawBody);

    const razorpaySignature = req.headers.get("x-razorpay-signature");
    const expectedSignature = createHmac("sha256", webhookSecret)
      .update(rawBody)
      .digest("hex");

    const signatureOk = typeof razorpaySignature === "string" &&
      razorpaySignature.length === expectedSignature.length &&
      timingSafeEqual(Buffer.from(razorpaySignature), Buffer.from(expectedSignature));
    if (!signatureOk) {
      console.error("Webhook signature verification failed");
      return new Response(JSON.stringify({ error: "Invalid signature" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const event = body.event;
    const paymentEntity = body.payload?.payment?.entity;

    if (event === "refund.processed" || event === "payment.refunded") {
      const refundPaymentId = body.payload?.refund?.entity?.payment_id || paymentEntity?.id;
      if (refundPaymentId) {
        const { data: refundTxn } = await supabase
          .from("transactions")
          .select("id, user_id, amount_inr, status")
          .eq("razorpay_payment_id", refundPaymentId)
          .maybeSingle();
        if (refundTxn && refundTxn.status !== "REFUNDED") {
          await supabase.from("transactions").update({
            status: "REFUNDED",
            refund_amount_inr: refundTxn.amount_inr,
            refunded_at: new Date().toISOString(),
          }).eq("id", refundTxn.id);
          await supabase
            .from("user_subscriptions")
            .update({ status: "EXPIRED", expires_at: new Date().toISOString() })
            .eq("user_id", refundTxn.user_id)
            .eq("status", "ACTIVE")
            .eq("razorpay_payment_id", refundPaymentId);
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

    if (!paymentEntity) {
      return new Response(JSON.stringify({ received: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const razorpayOrderId = paymentEntity.order_id;
    const razorpayPaymentId = paymentEntity.id;
    const paymentStatus = paymentEntity.status;
    const paymentMethod = paymentEntity.method;

    const { data: txn } = await supabase
      .from("transactions")
      .select("id, user_id, plan_id, amount_inr, status, promo_code_id")
      .eq("razorpay_order_id", razorpayOrderId)
      .maybeSingle();

    if (!txn) {
      console.error("No transaction found for razorpay_order_id:", razorpayOrderId);
      return new Response(JSON.stringify({ received: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (event === "payment.captured" && paymentStatus === "captured") {
      if (txn.status === "SUCCESS") {
        return new Response(JSON.stringify({ received: true, message: "Already processed" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const paidAmountPaise = Number(paymentEntity.amount);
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
        }).eq("id", txn.id);
        await notifyBilling(
          supabase,
          txn.user_id,
          "AMOUNT_MISMATCH",
          "Payment amount mismatch",
          `A payment was captured for invoice-linked order ${txn.id}, but the amount did not match. Staff must reconcile this before a plan is activated.`,
        );
        const staffEmail = Deno.env.get("STAFF_SUPPORT_EMAIL") || "support@mockninja.in";
        const resendApiKey = Deno.env.get("RESEND_API_KEY");
        if (resendApiKey) {
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: "Mock Ninja <noreply@mockninja.in>",
              to: [staffEmail],
              subject: "Payment amount mismatch",
              html: `<p>Transaction ${txn.id} captured a different amount than the order. Status is AMOUNT_MISMATCH.</p>`,
            }),
          });
        }
        return new Response(JSON.stringify({ received: true, message: "Amount mismatch recorded" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await supabase
        .from("transactions")
        .update({
          status: "SUCCESS",
          razorpay_payment_id: razorpayPaymentId,
          razorpay_signature: razorpaySignature,
          payment_method: paymentMethod?.toUpperCase() || "RAZORPAY",
        })
        .eq("id", txn.id);

      const { data: plan } = await supabase
        .from("subscription_plans")
        .select("id, name, slug, price_inr, billing_period")
        .eq("id", txn.plan_id)
        .maybeSingle();

      if (plan) {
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

        await supabase
          .from("user_subscriptions")
          .insert({
            user_id: txn.user_id,
            plan_id: plan.id,
            status: "ACTIVE",
            expires_at: expiresAt,
            razorpay_payment_id: razorpayPaymentId,
          });

        if (txn.promo_code_id) {
          await supabase.rpc("sync_promo_used_count");
        }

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
      } else {
        await notifyBilling(
          supabase,
          txn.user_id,
          "PAYMENT_SUCCESS",
          "Payment successful",
          `Your payment of ₹${txn.amount_inr} was successful.`,
        );
      }
    } else if (event === "payment.failed") {
      if (txn.status === "SUCCESS") {
        return new Response(JSON.stringify({ received: true, message: "Already processed" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const failReason = paymentEntity.error_description || paymentEntity.error_reason || "Payment failed";
      await supabase
        .from("transactions")
        .update({
          status: "FAILED",
          razorpay_payment_id: razorpayPaymentId,
          failure_reason: failReason,
        })
        .eq("id", txn.id);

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
// deploy v2
