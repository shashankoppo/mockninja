import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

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
  if (profile.role === "ADMIN") return { message: null };
  if (profile.status === "SUSPENDED") return { message: "Your account is suspended." };
  if (profile.birth_year == null) return { message: "Finish onboarding before using this feature." };
  const year = new Date().getFullYear();
  if (profile.birth_year > year || profile.birth_year < year - 90) return { message: "Enter a valid birth year before using this feature." };
  if (year - profile.birth_year < 18 && !profile.guardian_consent_at) {
    return { message: "A parent or guardian must approve this account first." };
  }
  return { message: null };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const admin = createClient(supabaseUrl, serviceRoleKey);

    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await userClient.auth.getUser();
    const user = userData.user;

    const payload = req.method === "GET"
      ? Object.fromEntries(new URL(req.url).searchParams.entries())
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
      const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
      isStaff = profile?.role === "ADMIN";
      if (!isStaff) {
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

    const path = asset === "answer_key"
      ? paper.answer_key_path
      : asset === "solution"
        ? paper.solution_path
        : paper.storage_path;
    const fileName = asset === "answer_key"
      ? paper.answer_key_name
      : asset === "solution"
        ? paper.solution_name
        : paper.file_name;

    if (!path || !fileName) {
      return json({ error: "This file is not available yet." }, 404);
    }

    const ttl = intent === "download" ? DOWNLOAD_TTL_SEC : VIEW_TTL_SEC;
    const { data: signed, error: signedError } = await admin.storage
      .from("pyq-papers")
      .createSignedUrl(path, ttl, intent === "download" ? { download: fileName } : undefined);

    if (signedError || !signed?.signedUrl) {
      return json({ error: "Could not open this paper right now." }, 500);
    }

    if (intent === "download") {
      await admin.from("pyq_download_log").insert({
        paper_id: paper.id,
        user_id: user?.id ?? null,
        asset,
      });
    }

    return json({
      url: signed.signedUrl,
      expires_in: ttl,
      file_name: fileName,
      intent,
      asset,
      can_download: isStaff || hasPaidPlan,
    });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
  }
});
