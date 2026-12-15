#!/bin/sh
# Print a paste-ready Environment Variables block for Coolify.
#
# Run on the server (or anywhere with openssl + node):
#   sh selfhost/utils/coolify-env.sh
#
# It generates fresh secrets, then prints every variable the stack needs.
# Copy the output into Coolify -> your app -> Environment Variables,
# redeploy, and the database starts with a real password instead of blank.
#
# Database already initialized (do not rotate JWT_SECRET / POSTGRES_PASSWORD):
#   JWT_SECRET='the-value-already-in-coolify' sh selfhost/utils/coolify-env.sh --anon-key

set -e

# Strip CR as well as LF. Git Bash openssl on Windows emits CRLF, and a
# trailing CR inside JWT_SECRET makes the anon key fail verification.
b64() { openssl rand -base64 48 | tr -d '\r\n' | tr '/+' '_-'; }
hex() { openssl rand -hex 32 | tr -d '\r\n' | head -c 32; }

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node is required to sign ANON_KEY and SERVICE_ROLE_KEY." >&2
  exit 1
fi

sign_jwt() {
  JWT_ROLE=$1 node -e '
    const b64u = (s) => Buffer.from(s).toString("base64url");
    const header = { alg: "HS256", typ: "JWT" };
    const payload = { role: process.env.JWT_ROLE, iss: "supabase-demo", iat: 1750000000, exp: 1950000000 };
    const body = b64u(JSON.stringify(header)) + "." + b64u(JSON.stringify(payload));
    const crypto = require("crypto");
    const secret = process.env.JWT_SECRET;
    if (!secret) { console.error("JWT_SECRET is empty"); process.exit(1); }
    const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
    process.stdout.write(body + "." + sig);
  '
}

# Must run before any new JWT_SECRET is generated, or the caller's secret
# is overwritten and the keys will not match the running database.
if [ "${1:-}" = "--anon-key" ]; then
  if [ -z "${JWT_SECRET:-}" ]; then
    echo "ERROR: pass the JWT_SECRET already saved in Coolify." >&2
    echo "  JWT_SECRET='...' sh selfhost/utils/coolify-env.sh --anon-key" >&2
    exit 1
  fi
  export JWT_SECRET
  echo "ANON_KEY=$(sign_jwt anon)"
  echo "SERVICE_ROLE_KEY=$(sign_jwt service_role)"
  exit 0
fi

JWT_SECRET=$(b64)
export JWT_SECRET
POSTGRES_PASSWORD=$(b64)
SECRET_KEY_BASE=$(b64)
VAULT_ENC_KEY=$(hex)
PG_META_CRYPTO_KEY=$(b64 | head -c 40)
DASHBOARD_PASSWORD=$(b64 | head -c 24)
S3_PROTOCOL_ACCESS_KEY_ID=$(openssl rand -hex 16 | tr -d '\r\n')
S3_PROTOCOL_ACCESS_KEY_SECRET=$(openssl rand -hex 32 | tr -d '\r\n')

cat <<BANNER
# ============================================================
# Paste into Coolify -> <your app> -> Environment Variables
# (Secrets below are newly generated. Do NOT commit them.)
# ============================================================
BANNER

# JWT_SECRET is exported above. Node only sees exported variables; signing
# before the export used to emit a blank ANON_KEY and the site stayed in
# demo mode.
ANON_KEY=$(sign_jwt anon)
SERVICE_ROLE_KEY=$(sign_jwt service_role)
if [ -z "$ANON_KEY" ] || [ -z "$SERVICE_ROLE_KEY" ]; then
  echo "ERROR: failed to sign API keys." >&2
  exit 1
fi

cat <<EOF
# --- Database / core secrets ---
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
JWT_SECRET=$JWT_SECRET
SECRET_KEY_BASE=$SECRET_KEY_BASE
VAULT_ENC_KEY=$VAULT_ENC_KEY
PG_META_CRYPTO_KEY=$PG_META_CRYPTO_KEY

# --- API keys (signed with JWT_SECRET above) ---
ANON_KEY=$ANON_KEY
SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY

# --- Dashboard login (Studio at supabase.mockninja.in) ---
DASHBOARD_USERNAME=supabase
DASHBOARD_PASSWORD=$DASHBOARD_PASSWORD

# --- Public URLs (baked into the web app at build time) ---
SUPABASE_PUBLIC_URL=https://supabase.mockninja.in
API_EXTERNAL_URL=https://supabase.mockninja.in/auth/v1
SITE_URL=https://mockninja.in
ADDITIONAL_REDIRECT_URLS=https://www.mockninja.in

# --- Storage S3 protocol keys (file backend still requires these) ---
S3_PROTOCOL_ACCESS_KEY_ID=$S3_PROTOCOL_ACCESS_KEY_ID
S3_PROTOCOL_ACCESS_KEY_SECRET=$S3_PROTOCOL_ACCESS_KEY_SECRET

# --- Accounts work before SMTP is configured. Set to false once mail works. ---
ENABLE_EMAIL_AUTOCONFIRM=true

# --- Optional: opaque API keys (leave blank unless you generated them) ---
SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=

# --- Razorpay / AI / email (fill in when ready) ---
# RAZORPAY_KEY_ID=
# RAZORPAY_KEY_SECRET=
# RAZORPAY_WEBHOOK_SECRET=
# RESEND_API_KEY=
# STAFF_SUPPORT_EMAIL=support@mockninja.in
# OPENAI_API_KEY=
# GOOGLE_AI_API_KEY=
# OLLAMA_BASE_URL=
EOF

echo ""
echo "# Optional asymmetric key pair (JWT_KEYS / JWT_JWKS) - only needed if you"
echo "# switch to opaque API keys. Generate with: sh selfhost/utils/add-new-auth-keys.sh"
