# Project memory

## Product intent & audience

- Independent JEE Main & Advanced practice platform (not affiliated with NTA). Users are exam aspirants; admins manage content, payments, and site settings.
- Core features: NTA-style mock tests with server-side grading, weak-topic tracking, daily target mocks, mistake re-attempts, custom practice, subscriptions (Razorpay), contact/support form, homepage ads, announcements, onboarding, maintenance mode.
- Full-stack Vite + React client, server-side edge functions, PostgreSQL with RLS, Resend email; docs/ folder is authoritative workflow reference.
- Fully self-hosted open-source Supabase stack (12 containers: Postgres 17, auth, REST API, storage, realtime, functions, gateway, admin dashboard, nginx-served site) via Docker Compose in Coolify. No hosted/Bolt database or API is used anywhere in the deployed app — client address injected at build time; Bolt-side Supabase is preview-only.
- Canonical domain is **mockninja.in** (not .com); support-form function emails use .in addresses.

## Brand personality & voice

- Factual, trustworthy; never claims official affiliation. Footer disclaimer required: "Independent practice platform. Not affiliated with NTA."
- i18n: visible strings via `t()` (English + Hindi); several surfaces still bypass translation.

## Visual design & UX direction

- Dark graphite theme with glassmorphism (translucent panels, blur, subtle borders); light theme supported via tokens.
- Fonts: Manrope and Plus Jakarta Sans, self-hosted (nginx, permanent caching); zero third-party browser requests except Razorpay checkout.
- Announcement bar: marquee loop, fade edges, hover-pause, "Latest update" pill, respects `prefers-reduced-motion`.
- Onboarding: dark glassy theme, gradient progress bar with checks, slide animations, back buttons on non-first steps.
- Homepage ads: six admin-selectable types with distinct layouts.
- Shared design system in `docs/DESIGN_REFERENCE.md`; locked areas in `docs/LOCKED_UI.md`.

## Decisions, constraints & rationale

- Locked invariants (per `.bolt/prompt`): routes, auth, RLS, grading, exam timing, server authorization unchanged during visual work; old migrations never edited.
- Canonical domain fixed to mockninja.in across site, configs, and docs.
- Coolify deploy fixed (user had failing deploys):
  - Full 12-service stack definition moved to **repo root compose file** so Coolify Base Directory `/` works; selfhost folder compose is a thin pointer (single stack definition, no drift); stale duplicates removed.
  - Website domain `mockninja.in` → port **8063**; API gateway `supabase.mockninja.in` → port **8000**; Let's Encrypt on both.
- Cloudflare Tunnel diagnosis (latest): stack and Coolify ports were correct; failures were Tunnel/proxy config — Cloudflare terminating HTTPS then sending plain HTTP to origin caused `ERR_TOO_MANY_REDIRECTS` on mockninja.in; `www` and `supabase` hostnames showed NXDOMAIN (no DNS records). Fix documented: create Tunnel hostnames for both domains, route to `192.168.1.139:80`, disable Coolify HTTP→HTTPS redirect on mockninja.in, remove `www` unless DNS added. Guide updated with Cloudflare-specific section; no app/DB changes.
- Fonts self-hosted; security headers tightened. AI question generator supports self-hosted Ollama (no API key) alongside Google/OpenAI providers.
- `selfhost/apply-migrations.sh`: applies ~90 schema files in order, idempotent, verifies tables. `scripts/smoke-test.sh` verifies post-deploy. Missing functions env file no longer hard-fails stack. Health checks return "ok". Guide covers Coolify, Cloudflare Tunnel, migrations, functions, email, Ollama, backups, health checks.
- Razorpay cannot be self-hosted; without keys checkout shows a clean error while other features work. Backups are user's responsibility. Admin bootstrap: first signup's profile role set to `ADMIN` via dashboard.
- Full-stack audit top findings (unfixed): students can edit own transaction rows; contact endpoint open (needs sign-in, rate limit, HTML escaping); answer keys downloadable pre-submit.
- Other confirmed gaps: webhook secret fallback/no amount check/no constant-time compare, exam timer client-trusted, forgeable anti-cheat telemetry, non-atomic account deletion, self-certified guardian consent, unlimited mistake-mock generation, silent partial CSV import, 12 SECURITY DEFINER linter warnings.
- Mail: only contact-form→staff sends; other notifications log but never send, no retries, hardcoded sender domain.
- Missing for production: rate limiting, audit trails, refunds/invoices (GST), real plan display, stale-transaction cleanup, monitoring/CI for functions, i18n coverage for checkout/payment/settings/exam screens.
- Verified clean: no client secrets, no injection sinks, grading stays server-side, admin route gating, injection-safe CSV parser.

## Open questions & assumptions

- User deployment steps: Coolify Base Directory `/`, domains mockninja.in (8063) + supabase.mockninja.in (8000), redeploy; then `cp selfhost/.env.example selfhost/.env`, `sh selfhost/utils/generate-keys.sh`, after stack up `sh selfhost/apply-migrations.sh`; Razorpay/AI keys later in `selfhost/.env.functions`. May return with container logs or screenshots.
- User is behind Cloudflare Tunnel (origin `192.168.1.139`); whether the Tunnel fixes have been applied and whether redirect loop/NXDOMAIN issues are resolved is unconfirmed — likely next check-in topic.
- Confirm DNS for `supabase.mockninja.in` (and decide on `www`).
- Payment fixes proposed but not yet implemented; awaiting user approval.
- No confirmed successful real deploy yet.
- GitHub push/deploy cadence handled by user.
- Whether anti-cheat telemetry will ever drive disciplinary action (currently advisory only).
- Refund/dispute workflow and GST invoicing requirements undefined.
- Whether webhook events are at-least-once (affects replay guards) and whether email sender domain will be verified.
- Ollama model choice and hardware capacity unconfirmed (4–8 GB RAM suggested for Supabase stack alone).