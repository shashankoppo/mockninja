# Fully Self-Hosted Deployment (Coolify on Debian/Ubuntu)

Everything runs on your own server via Docker — the website, the database,
auth, the REST API, file storage, realtime, all edge functions, and the
Supabase dashboard — from **one Compose file checked into this repo**
(`selfhost/docker-compose.yml`). It is the official Supabase self-hosted
stack (release `self-hosted/v0.8.2`) with the Mock Ninja web app added as
another service. There is nothing left to provision on any cloud.

## Architecture on one server

```
Your server (Coolify, Debian/Ubuntu)
└── Mock Ninja stack — selfhost/docker-compose.yml  (12 services, one deploy)
    ├── web              Mock Ninja site, nginx, port 8063
    ├── api-gw (Envoy)   public API entry — https://supabase.mockninja.com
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

On the server, from the `selfhost/` directory of this repo:

```bash
cp .env.example .env
sh utils/generate-keys.sh     # fills every password/secret/key in .env
```

Then check these lines in `.env` (production values are pre-filled for the
mockninja.com domains — only secrets need generating):

- `SUPABASE_PUBLIC_URL=https://supabase.mockninja.com`
- `API_EXTERNAL_URL=https://supabase.mockninja.com/auth/v1`
- `SITE_URL=https://mockninja.com`
- `DASHBOARD_PASSWORD` — your Supabase dashboard login (letters, not only numbers)

Never start the stack with the example secrets still in place.

## Step 2 — Point DNS and set the Coolify domain

1. DNS: point `mockninja.com`, `www`, `mockninja.in`, and
   `supabase.mockninja.com` at the server IP.
2. In Coolify, deploy this repo with build pack **Docker Compose** and
   compose file `/selfhost/docker-compose.yml`.
3. In **Domains**, add BOTH:
   - `https://mockninja.com` (plus `https://mockninja.in` — the container
     301-redirects the alias to the canonical domain)
   - `https://supabase.mockninja.com` → port **8000** (the API gateway)
4. Enable Let's Encrypt for all of them.

## Step 3 — Apply the database schema

The repo's `supabase/migrations/` folder (~90 files, in filename order) is
the complete database definition. With the stack running, apply them once
from the server:

```bash
cd selfhost
for f in ../supabase/migrations/*.sql; do
  docker compose exec -T db psql -U postgres -d postgres < "$f"
done
```

Each file runs inside Supabase's own migration tracking if applied via
Studio; via psql they are idempotent enough to re-run safely. Verify in
Studio (Step 5) that the `mocks`, `questions`, and `profiles` tables exist.

## Step 4 — Secrets for the edge functions

```bash
cp .env.functions.example .env.functions
```

Fill in what you use:

- `GEMINI_API_KEY` **or** `OPENAI_API_KEY` **or** `OLLAMA_BASE_URL` — for
  AI question generation (Ollama = fully self-hosted, no key; see Step 6)
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` —
  for paid subscriptions (without them checkout shows a clean error and
  everything else works)

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are
injected automatically from the stack `.env` — do not duplicate them.

Then: `sh run.sh recreate functions`.

## Step 5 — Verify

```bash
sh run.sh start                 # waits until every service is healthy
docker compose ps               # all 12 services "Up (healthy)"
curl http://localhost:8063/healthz        # → ok
curl http://localhost:8000/auth/v1/health # → {"version":...}
curl http://localhost:8000/rest/v1/       # → OpenAPI JSON (not 401)
```

Then from any machine:

```bash
./scripts/smoke-test.sh https://mockninja.com
```

Create your admin account by signing up in the app, then in Studio
(`https://supabase.mockninja.com`, basic-auth from `.env`) set your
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
docker compose -f selfhost/docker-compose.yml exec db \
  pg_dump -U postgres postgres | gzip > backups/db-$(date +%F).sql.gz
tar czf backups/storage-$(date +%F).tar.gz selfhost/volumes/storage
```

Test a restore before going live.

## Updating

1. Push code to GitHub; Coolify → Redeploy (rebuilds web + updates
   function files in `volumes/functions/`).
2. Apply any new migration files (Step 3 loop).
3. `sh run.sh recreate functions` if function secrets changed.
