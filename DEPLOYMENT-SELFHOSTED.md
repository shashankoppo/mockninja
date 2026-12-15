# Fully Self-Hosted Deployment (Coolify on Debian/Ubuntu)

Everything runs on your own server via Docker — the website, the database,
auth, the REST API, file storage, realtime, all edge functions, and the
Supabase dashboard — from **one Compose file checked into this repo**
(the root `docker-compose.yml`). It is the official Supabase self-hosted
stack (release `self-hosted/v0.8.2`) with the Mock Ninja web app added as
another service. There is nothing left to provision on any cloud.

## Architecture on one server

```
Your server (Coolify, Debian/Ubuntu)
└── Mock Ninja stack — docker-compose.yml  (12 services, one deploy)
    ├── web              Mock Ninja site, nginx, port 8063
    ├── api-gw (Envoy)   public API entry — https://supabase.mockninja.in
    ├── auth (GoTrue)    sign-up / sign-in / sessions
    ├── rest (PostgREST) auto REST API over the database
    ├── db               Postgres 17 (all app data; app migrations apply here)
    ├── supavisor        connection pooler
    ├── storage+imgproxy question images (files on local volume)
    ├── realtime         live channels
    ├── functions        all 11 app edge functions (in volumes/functions/)
    ├── meta             database management (Studio backend)
    └── studio           Supabase dashboard (admin UI, basic-auth protected)
```

Requirements: **4 GB RAM minimum** (8 GB if you also run Ollama locally),
40 GB+ SSD, Docker.

## Step 1 — Configure secrets (one time)

**Important (Coolify):** Coolify deploys a fresh copy of this repo from
GitHub and builds its own environment from what you paste into
**Environment Variables**. It does **not** read `selfhost/.env` from the
checkout — every variable in the Compose file must exist as a Coolify
Environment Variable, or the database starts with a blank password and
crash-loops (the "dependency failed to start: container db is unhealthy"
error).

Easiest path — generate everything and paste once. On any machine with
openssl + node:

```bash
sh selfhost/utils/coolify-env.sh
```

Copy the printed block into Coolify → your app → **Environment Variables**,
save, and deploy. All non-secret settings (domains, ports, pool sizes,
mailer paths) already have safe defaults in the Compose file, so this
block is the only thing you must supply.

Manual path — on the server, from a full checkout:

```bash
cp selfhost/.env.example selfhost/.env
sh selfhost/utils/generate-keys.sh   # fills every password/secret/key in selfhost/.env
```

then copy the same variable names (all secrets: POSTGRES_PASSWORD,
JWT_SECRET, ANON_KEY, SERVICE_ROLE_KEY, SECRET_KEY_BASE, VAULT_ENC_KEY,
PG_META_CRYPTO_KEY, DASHBOARD_USERNAME, DASHBOARD_PASSWORD) into Coolify's
Environment Variables as well.

Check these values in whatever source you used (production values
pre-filled for mockninja.in — only secrets need generating):

- `SUPABASE_PUBLIC_URL=https://supabase.mockninja.in`
- `API_EXTERNAL_URL=https://supabase.mockninja.in/auth/v1`
- `SITE_URL=https://mockninja.in`
- `DASHBOARD_PASSWORD` — your Supabase dashboard login (letters, not only numbers)

Never start the stack with the example secrets still in place.

## Step 2 — Point DNS and set the Coolify domain

1. For a direct deployment, point `mockninja.in` and
   `supabase.mockninja.in` at the server IP. If you use a Cloudflare
   Tunnel, follow the tunnel subsection below instead of this DNS step.
   The canonical domain is `mockninja.in`; do not add `www` unless you
   intentionally create that DNS record.
2. In Coolify, deploy this repo with build pack **Docker Compose** and
   Base Directory `/` — the root `docker-compose.yml` is found
   automatically (leave the compose-file field at its default).
3. In **Domains**, add BOTH:
   - `https://mockninja.in` (plus `https://mockninja.com` if owned — the
     container 301-redirects it to the canonical mockninja.in)
   - `https://supabase.mockninja.in` → port **8000** (the API gateway)
4. For direct DNS, enable Let's Encrypt for both domains. For a
   Cloudflare Tunnel, use the tunnel instructions below and let Cloudflare
   terminate HTTPS.

### If you use a Cloudflare Tunnel

The screenshots show a Cloudflare Tunnel terminating HTTPS and forwarding to
Coolify over plain HTTP at port 80. In this mode, Cloudflare handles HTTPS;
Coolify must not redirect HTTP to HTTPS or the browser will loop forever.

- In Cloudflare Tunnel **Public hostnames**, create DNS records for
  `mockninja.in` and `supabase.mockninja.in`. A tunnel route alone is not
  enough — missing records produce `DNS_PROBE_FINISHED_NXDOMAIN`.
- Point both public hostnames to the same Coolify origin shown in the tunnel,
  for example the server's port 80, and preserve the original hostname.
- In Coolify, turn **HTTP → HTTPS** off for these two domains. Leave the
  Cloudflare edge connection on HTTPS.
- Remove the `www.mockninja.in` entry unless its DNS record is intentionally
  created. The canonical site is `mockninja.in`.
- Keep the app domain routed to the web service on port **8063** and the
  Supabase hostname routed to the API gateway on port **8000**.

If you are not using a Cloudflare Tunnel, keep HTTP → HTTPS enabled in Coolify
and point normal DNS records directly at the server.

## Step 3 — Set up the database schema (one command)

The repo's `supabase/migrations/` folder (~90 files, applied in filename
order) is the complete database definition — all tables, security rules,
and starter data. Once the stack is running, apply them all with:

```bash
# from the repo root on the server
sh selfhost/apply-migrations.sh
```

It prints one line per file, stops with a clear error if any file fails,
and finishes by listing the four key tables it verifies. It is safe to
re-run at any time (including after updates — new files are picked up
automatically; already-applied files don't duplicate anything).

## Step 4 — Secrets for the edge functions

```bash
cp selfhost/.env.functions.example selfhost/.env.functions
```

Fill in what you use:

- `GEMINI_API_KEY` **or** `OPENAI_API_KEY` **or** `OLLAMA_BASE_URL` — for
  AI question generation (Ollama = fully self-hosted, no key; see Step 6)
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` —
  for paid subscriptions (without them checkout shows a clean error and
  everything else works)

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are
injected automatically from the stack `.env` — do not duplicate them.

Then: `docker compose restart functions`.

## Step 5 — Verify

```bash
docker compose up -d --wait     # waits until every service is healthy
docker compose ps               # all 12 services "Up (healthy)"
curl -fsS https://mockninja.in/healthz
curl -fsS https://supabase.mockninja.in/auth/v1/health   # → {"version":...}
```

Host ports are not published. Coolify reaches `web` on 8063 and `api-gw` on
8000 through the Docker network. From the server, query Postgres with
`docker exec -i supabase-db psql -U postgres`.

Then from any machine:

```bash
./scripts/smoke-test.sh https://mockninja.in
```

Create your admin account by signing up in the app, then in Studio
(`https://supabase.mockninja.in`, basic-auth from `.env`) set your
profile's role to `ADMIN`.

## Step 6 — Self-hosted email and AI

- **Email**: auth emails (confirmation, password reset) use the `SMTP_*`
  values in `selfhost/.env`. Point them at your own mail server (Stalwart,
  Mailu, or any relay). `support-notify` stores inquiries in the database
  regardless; mail-sending stays optional.
- **AI**: run Ollama on the server, then Admin → AI settings → provider
  **Self-hosted Ollama**, set the model, and put its address in
  `OLLAMA_BASE_URL` in `.env.functions` (e.g. `http://ollama:11434` if it
  shares the Docker network).

## What still legitimately leaves your server (unavoidable)

| Service | Why | If unset |
|---|---|---|
| Razorpay checkout | real money needs a licensed PSP | clean error, rest works |
| Share links (WhatsApp/Telegram/X) | user-clicked outbound links | nothing |
| Google Fonts | **eliminated** — self-hosted in the container | — |

## Backups (yours now)

```bash
# nightly (schedule in Coolify)
docker compose exec db \
  pg_dump -U postgres postgres | gzip > backups/db-$(date +%F).sql.gz
tar czf backups/storage-$(date +%F).tar.gz selfhost/volumes/storage
```

Test a restore before going live.

## Updating

1. Push code to GitHub; Coolify → Redeploy (rebuilds web + updates
   function files in `selfhost/volumes/functions/`).
2. Re-run `sh selfhost/apply-migrations.sh` if the update added migration
   files (it applies only the new ones).
3. `docker compose restart functions` if function secrets changed.
