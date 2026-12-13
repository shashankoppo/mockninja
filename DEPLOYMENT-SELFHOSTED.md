# Fully Self-Hosted Deployment (Coolify on Debian/Ubuntu)

Everything runs on your own server via Docker: the website, the database, auth,
storage, email, and AI. No paid cloud service is required at runtime.

## Architecture on one server

```
Coolify (your Debian/Ubuntu server)
├── Supabase stack (one Coolify "Docker Compose" resource)
│   ├── Postgres 15 (database, all ~90 migrations apply here)
│   ├── GoTrue (auth: sign-up, sign-in, sessions, JWTs)
│   ├── PostgREST (auto REST API over the database)
│   ├── Storage API + minio (question images)
│   ├── EdgeRuntime (the 14 edge functions)
│   ├── Kong (API gateway for all of the above)
│   ├── Studio (Supabase admin dashboard, optional)
│   └── imgproxy, logflare, analytics, vector, pg-meta
├── Mock Ninja web (one Coolify "Dockerfile" resource)
│   └── nginx serving the built React app on port 8063
└── Optional sidecars
    ├── Ollama (self-hosted AI, replaces Gemini/OpenAI)
    └── SMTP server (self-hosted email, replaces Resend)
```

## Step 1 — Deploy self-hosted Supabase in Coolify

Coolify ships a one-click Supabase service (New Resource → Database →
Supabase, or the Supabase service template). It creates the whole stack above
with generated secrets. Requirements:

- A server with **at least 4 GB RAM** (8 GB if also running Ollama with a 7B model)
- Postgres data in a Coolify-managed volume (back it up — see below)
- Set the service's public domain (e.g. `supabase.mockninja.com`) with SSL

## Step 2 — Apply the schema and deploy the functions

The repo's `supabase/migrations/` folder (~90 files) is the full database
definition. Self-hosted Supabase includes the migration engine, or apply them
with `psql`/Studio in order. The 14 functions under `supabase/functions/`
deploy with the standard Supabase CLI pointed at your self-hosted URL.

## Step 3 — Deploy the web app

Use the existing **Dockerfile** build pack (port **8063**) exactly as in
DEPLOYMENT.md, with two build-time variables pointed at your own server:

- `VITE_SUPABASE_URL=https://supabase.mockninja.com`
- `VITE_SUPABASE_ANON_KEY=<your self-hosted anon key>`

No other change is needed — the code reads these two values.

## Step 4 — Self-hosted email (replaces Resend)

`support-notify` sends email through Resend **only when `RESEND_API_KEY` is
set**. Without it, inquiries are still stored and visible to admins in the
notification log — nothing breaks, mail just isn't sent. For real sending from
your own server, set an SMTP relay instead (self-hosted options: Stalwart,
Mailu, or any existing mail server):

- Set `RESEND_BASE_URL` (if supported) or point Supabase Auth's built-in SMTP
  settings at your relay for auth emails.
- For self-hosted Supabase, auth emails (confirmation, reset) are configured in
  the Studio dashboard under Auth → SMTP.

## Step 5 — Self-hosted AI (replaces Gemini/OpenAI)

Run Ollama on the same server (Coolify: New Resource → Docker → `ollama/ollama`
with a volume for models). Then in the app:

1. Admin → AI Studio → Provider settings → choose **Self-hosted Ollama**.
2. Model: e.g. `qwen2.5:14b` or any model you pulled.
3. Prices: set both to 0 (no token billing).
4. Set the edge-function secret `OLLAMA_BASE_URL` to your Ollama address
   (e.g. `http://ollama:11434` if on the same Docker network).

The function was updated to support this and needs no API key.

## What still legitimately leaves your server (unavoidable, third-party)

| Service | Why | Can it be self-hosted? |
|---|---|---|
| Razorpay checkout | Real money needs a licensed PSP; you cannot legally run your own card rails | No — but without `RAZORPAY_KEY_ID` set, checkout simply errors cleanly; the rest of the app runs fine |
| WhatsApp/Telegram/X share links | User-clicked outbound links only | No, and none needed |
| Google Fonts | **Eliminated** — fonts are now served from your own container | Already done |

## Backups (the one thing you must not skip)

Self-hosting moves responsibility for data safety to you:

- Postgres volume: `docker exec <pg-container> pg_dump -U postgres > backup.sql` nightly (Coolify can schedule this)
- Storage volumes: rsync the minio/storage volume
- Test a restore before going live

## Update flow

1. Push code to GitHub.
2. Coolify web app → Redeploy (Dockerfile build pack, ~2 min).
3. Apply any new migration files in order.
4. Re-deploy changed edge functions.

The site itself is stateless — every deploy is a clean swap.
