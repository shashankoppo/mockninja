import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { corsHeadersFor } from "../_shared/cors.ts";
import { requireAal2, resolveStudentGate } from "../_shared/access.ts";

type Intent = "view" | "download";
type Asset = "paper" | "answer_key" | "solution";

const VIEW_TTL_SEC = 90;
const DOWNLOAD_TTL_SEC = 60;

function asIntent(value: unknown): Intent | null {
  return value === "view" || value === "download" ? value : null;
}

function asAsset(value: unknown): Asset {
  return value === "answer_key" || value === "solution" ? value : "paper";
}

function toHex(buffer: ArrayBuffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return toHex(signature);
}

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i += 1) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

async function makeViewTicket(secret: string, paperId: string, asset: Asset, exp: number, viewer: string) {
  const payload = `${paperId}|${asset}|${exp}|${viewer}`;
  const sig = await hmacHex(secret, payload);
  return `${exp}.${viewer}.${sig}`;
}

async function readViewTicket(secret: string, paperId: string, asset: Asset, ticket: string) {
  const [expRaw, viewer, sig] = ticket.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp * 1000 < Date.now() || !viewer || !sig) return null;
  const expected = await hmacHex(secret, `${paperId}|${asset}|${exp}|${viewer}`);
  return timingSafeEqual(expected, sig) ? viewer : null;
}

function assetPath(paper: Record<string, string | null>, asset: Asset) {
  if (asset === "answer_key") return { path: paper.answer_key_path, fileName: paper.answer_key_name };
  if (asset === "solution") return { path: paper.solution_path, fileName: paper.solution_name };
  return { path: paper.storage_path, fileName: paper.file_name };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req, "GET, POST, OPTIONS");
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const publicUrl = (Deno.env.get("SUPABASE_PUBLIC_URL") || supabaseUrl).replace(/\/$/, "");
    const admin = createClient(supabaseUrl, serviceRoleKey);

    const url = new URL(req.url);
    if (req.method === "GET" && url.searchParams.get("ticket")) {
      const paperId = url.searchParams.get("paper_id") || "";
      const asset = asAsset(url.searchParams.get("asset"));
      const ticket = url.searchParams.get("ticket") || "";
      const viewer = paperId ? await readViewTicket(serviceRoleKey, paperId, asset, ticket) : null;
      if (!paperId || !viewer) {
        return json({ error: "This view link has expired." }, 403);
      }
      if (viewer !== "anon") {
        const authHeader = req.headers.get("Authorization") ?? "";
        const ticketClient = createClient(supabaseUrl, anonKey, {
          global: { headers: { Authorization: authHeader } },
        });
        const { data: ticketUser } = await ticketClient.auth.getUser();
        if (!ticketUser.user || ticketUser.user.id !== viewer) {
          return json({ error: "This view link is bound to the signed-in reader." }, 403);
        }
      }
      const { data: paper } = await admin
        .from("pyq_papers")
        .select("id, status, storage_path, file_name, answer_key_path, answer_key_name, solution_path, solution_name")
        .eq("id", paperId)
        .maybeSingle();
      if (!paper || paper.status !== "PUBLISHED") return json({ error: "Paper not found" }, 404);
      const file = assetPath(paper as Record<string, string | null>, asset);
      if (!file.path || !file.fileName) return json({ error: "This file is not available yet." }, 404);
      const downloaded = await admin.storage.from("pyq-papers").download(file.path);
      if (downloaded.error || !downloaded.data) return json({ error: "Could not open this paper right now." }, 500);
      return new Response(downloaded.data, {
        headers: {
          ...corsHeaders,
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${file.fileName.replace(/"/g, "")}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await userClient.auth.getUser();
    const user = userData.user;

    const payload = req.method === "GET"
      ? Object.fromEntries(url.searchParams.entries())
      : await req.json().catch(() => ({}));

    const paperId = typeof payload.paper_id === "string" ? payload.paper_id : typeof payload.paperId === "string" ? payload.paperId : "";
    const intent = asIntent(payload.intent) ?? (req.method === "GET" ? "view" : null);
    const asset = asAsset(payload.asset);

    if (!paperId || !intent) {
      return json({ error: "paper_id and intent are required" }, 400);
    }

    const { data: paper, error: paperError } = await admin
      .from("pyq_papers")
      .select("id, title, status, storage_path, file_name, answer_key_path, answer_key_name, solution_path, solution_name")
      .eq("id", paperId)
      .maybeSingle();

    if (paperError) return json({ error: paperError.message }, 500);
    if (!paper) return json({ error: "Paper not found" }, 404);

    let isStaff = false;
    let hasPaidPlan = false;
    if (user) {
      const { data: profile } = await admin.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
      isStaff = profile?.role === "ADMIN" && profile?.status !== "SUSPENDED";
      if (!isStaff) {
        const mfaError = await requireAal2(userClient);
        if (mfaError) return json({ error: mfaError }, 403);
        const gate = await resolveStudentGate(admin, user.id);
        if (gate.error) return json({ error: gate.error }, 403);
        if (gate.message) return json({ error: gate.message }, 403);
        const { data: paid, error: paidError } = await admin.rpc("has_active_paid_plan", { p_user: user.id });
        if (paidError) return json({ error: "Could not confirm plan access. Try again." }, 403);
        hasPaidPlan = paid === true;
      }
    }

    if (paper.status !== "PUBLISHED" && !isStaff) {
      return json({ error: "Paper not found" }, 404);
    }

    if (intent === "download" && !isStaff && !hasPaidPlan) {
      return json({
        error: "Download is available on paid plans. You can still view this paper on the site.",
        code: "PREMIUM_REQUIRED",
      }, 403);
    }

    if ((asset === "answer_key" || asset === "solution") && !isStaff && !hasPaidPlan) {
      return json({
        error: "Answer keys and solutions are available on paid plans.",
        code: "PREMIUM_REQUIRED",
      }, 403);
    }

    const file = assetPath(paper as Record<string, string | null>, asset);
    if (!file.path || !file.fileName) {
      return json({ error: "This file is not available yet." }, 404);
    }

    if (intent === "view") {
      const exp = Math.floor(Date.now() / 1000) + VIEW_TTL_SEC;
      const ticket = await makeViewTicket(serviceRoleKey, paper.id, asset, exp, user?.id || "anon");
      return json({
        url: `${publicUrl}/functions/v1/pyq-access?paper_id=${encodeURIComponent(paper.id)}&asset=${asset}&ticket=${encodeURIComponent(ticket)}`,
        expires_in: VIEW_TTL_SEC,
        file_name: file.fileName,
        intent,
        asset,
        can_download: isStaff || hasPaidPlan,
      });
    }

    const { data: signed, error: signedError } = await admin.storage
      .from("pyq-papers")
      .createSignedUrl(file.path, DOWNLOAD_TTL_SEC, { download: file.fileName });

    if (signedError || !signed?.signedUrl) {
      return json({ error: "Could not open this paper right now." }, 500);
    }

    await admin.from("pyq_download_log").insert({
      paper_id: paper.id,
      user_id: user?.id ?? null,
      asset,
    });

    return json({
      url: signed.signedUrl,
      expires_in: DOWNLOAD_TTL_SEC,
      file_name: file.fileName,
      intent,
      asset,
      can_download: isStaff || hasPaidPlan,
    });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
  }
});
