#!/bin/sh
# Print a paste-ready Environment Variables block for Coolify.
#
# Run on the server (or anywhere with openssl + node):
#   sh selfhost/utils/coolify-env.sh
#
# It generates fresh secrets, then prints every variable the stack needs.
# Copy the output into Coolify -> your app -> Environment Variables,
# redeploy, and the database starts with a real password instead of blank.

set -e

b64() { openssl rand -base64 48 | tr -d '\n' | tr '/+' '_-'; }
hex() { openssl rand -hex 32 | head -c 32; }
hex64() { openssl rand -base64 48 | tr -d '\n=' ; }

JWT_SECRET=$(b64)
POSTGRES_PASSWORD=$(b64)
SECRET_KEY_BASE=$(b64)
VAULT_ENC_KEY=$(hex)
PG_META_CRYPTO_KEY=$(b64 | head -c 40)
DASHBOARD_PASSWORD=$(b64 | head -c 24)

cat <<BANNER
# ============================================================
# Paste into Coolify -> <your app> -> Environment Variables
# (Secrets below are newly generated. Do NOT commit them.)
# ============================================================
BANNER

# JWT + legacy API keys must match each other: the anon/service_role keys
# are HS256 JWTs signed with JWT_SECRET.
if command -v node >/dev/null 2>&1; then
  ANON_KEY=$(node -e '
    const b64u=(s)=>Buffer.from(s).toString("base64url");
    const h={"alg":"HS256","typ":"JWT"};
    const p={role:"anon",iss:"supabase-demo",iat:1750000000,exp:1950000000};
    const j=(o)=>b64u(JSON.stringify(o));
    const inOK=j(h)+"."+j(p);
    const crypto=require("crypto");
    const sig=crypto.createHmac("sha256",process.env.JWT_SECRET).update(inOK).digest("base64url");
    console.log(inOK+"."+sig);' 2>/dev/null) || ANON_KEY=""
  export JWT_SECRET
  SERVICE_ROLE_KEY=$(node -e '
    const b64u=(s)=>Buffer.from(s).toString("base64url");
    const h={"alg":"HS256","typ":"JWT"};
    const p={role:"service_role",iss:"supabase-demo",iat:1750000000,exp:1950000000};
    const j=(o)=>b64u(JSON.stringify(o));
    const inOK=j(h)+"."+j(p);
    const crypto=require("crypto");
    const sig=crypto.createHmac("sha256",process.env.JWT_SECRET).update(inOK).digest("base64url");
    console.log(inOK+"."+sig);' 2>/dev/null) || SERVICE_ROLE_KEY=""
else
  echo "# WARNING: node not found - generate ANON_KEY/SERVICE_ROLE_KEY with selfhost/utils/generate-keys.sh instead" >&2
  ANON_KEY=""
  SERVICE_ROLE_KEY=""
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

# --- Optional: symmetric-key pairs (leave blank unless using opaque keys) ---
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
