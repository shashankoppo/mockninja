import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { createHmac, timingSafeEqual } from "node:crypto";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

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

async function activatePaidPlan(
  admin: ReturnType<typeof createClient>,
  txn: { id: string; user_id: string; plan_id: string | null; amount_inr: number; promo_code_id: string | null; status: string },
  paymentId: string,
  signature: string,
  method: string | null,
) {
  if (txn.status === "SUCCESS") return;

  const { error: txnError } = await admin
    .from("transactions")
    .update({
      status: "SUCCESS",
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
      payment_method: method?.toUpperCase() || "RAZORPAY",
    })
    .eq("id", txn.id);
  if (txnError) throw txnError;

  if (!txn.plan_id) return;

  const { data: plan, error: planError } = await admin
    .from("subscription_plans")
    .select("id, name, billing_period")
    .eq("id", txn.plan_id)
    .maybeSingle();
  if (planError) throw planError;
  if (!plan) return;

  const now = new Date();
  let expiresAt: string | null = null;
  if (plan.billing_period === "YEARLY") {
    expiresAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();
  } else if (plan.billing_period === "QUARTERLY") {
    expiresAt = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString();
  } else if (plan.billing_period === "LIFETIME" || plan.billing_period === "ONE_TIME") {
    expiresAt = null;
  } else {
    expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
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

  await admin.from("notification_log").insert({
    user_id: txn.user_id,
    type: "PAYMENT_SUCCESS",
    title: "Payment Successful",
    body: `Your payment of ₹${txn.amount_inr} was successful. Your plan is now active.`,
  });
}

Deno.serve(async (req: Request) => {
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
        return new Response(JSON.stringify({ error: "Payment gateway key is not configured." }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const expected = createHmac("sha256", razorpay.keySecret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");
      if (!signaturesMatch(expected, signature)) {
        return new Response(JSON.stringify({ error: "Payment signature could not be verified." }), {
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
        return new Response(JSON.stringify({ error: "Payment gateway key is not configured." }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const paymentRes = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
        headers: { Authorization: `Basic ${btoa(`${razorpay.keyId}:${razorpay.keySecret}`)}` },
      });
      if (!paymentRes.ok) {
        return new Response(JSON.stringify({ error: "The payment could not be confirmed with Razorpay." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const payment = await paymentRes.json() as { order_id?: string; amount?: number; status?: string };
      const paidAmountPaise = Number(payment.amount);
      if (
        payment.order_id !== orderId
        || !Number.isFinite(paidAmountPaise)
        || paidAmountPaise !== txn.amount_inr * 100
        || (payment.status !== "captured" && payment.status !== "authorized")
      ) {
        return new Response(JSON.stringify({ error: "Paid amount does not match this order." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await activatePaidPlan(adminClient, txn, paymentId, signature, "RAZORPAY");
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

    const originalAmount = plan.price_inr;
    let discountInr = 0;
    let promoCodeId: string | null = null;
    let referralDiscountInr = 0;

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
      if (!promoErr && promoResult?.[0]?.valid) {
        discountInr = promoResult[0].discount_inr;
        promoCodeId = promoResult[0].promo_code_id;
      }
    }

    if (referralCode && typeof referralCode === "string") {
      const { data: refResult, error: refErr } = await userClient.rpc("apply_referral_discount", {
        p_code: referralCode.trim(),
        p_amount: originalAmount,
      });
      if (!refErr && refResult?.[0]?.valid) {
        referralDiscountInr = refResult[0].discount_inr;
      }
    }

    const totalDiscount = discountInr + referralDiscountInr;
    const finalAmount = Math.max(0, originalAmount - totalDiscount);
    const gstAmount = Math.round(finalAmount * 0.18);
    const totalAmount = finalAmount + gstAmount;

    const invoiceNumber = `MN-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    const razorpay = await loadRazorpay(adminClient);
    if (!razorpay.keyId || !razorpay.keySecret) {
      return new Response(JSON.stringify({ error: "Payment gateway key is not configured." }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: txn, error: txnError } = await adminClient
      .from("transactions")
      .insert({
        user_id: user.id,
        plan_id: plan.id,
        promo_code_id: promoCodeId,
        original_amount_inr: originalAmount,
        discount_inr: discountInr,
        referral_discount_inr: referralDiscountInr,
        amount_inr: totalAmount,
        status: "PENDING",
        payment_method: "RAZORPAY",
        invoice_number: invoiceNumber,
      })
      .select("id, invoice_number, amount_inr")
      .single();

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

    await adminClient
      .from("transactions")
      .update({ razorpay_order_id: order.id })
      .eq("id", txn.id);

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
