const DEFAULT_SITE = "https://mockninja.in";

function allowedOrigins(): Set<string> {
  const site = (Deno.env.get("SITE_URL") || DEFAULT_SITE).replace(/\/$/, "");
  return new Set([site, DEFAULT_SITE, "https://www.mockninja.in"]);
}

export function corsHeadersFor(
  req: Request,
  methods = "GET, POST, PUT, DELETE, OPTIONS",
): Record<string, string> {
  const origin = req.headers.get("Origin") || "";
  const allowed = allowedOrigins();
  const allowOrigin = allowed.has(origin) ? origin : (Deno.env.get("SITE_URL") || DEFAULT_SITE).replace(/\/$/, "");
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Vary": "Origin",
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-mail-dispatch-secret, svix-id, svix-timestamp, svix-signature",
  };
}
