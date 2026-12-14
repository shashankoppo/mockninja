# Project memory

## Product intent & audience

- Independent JEE Main & Advanced practice platform (not affiliated with NTA). Users are exam aspirants; admins manage content, payments, and site settings.
- Core features: NTA-style mock tests with server-side grading, weak-topic tracking, daily target mocks, mistake re-attempts, custom practice, subscriptions (Razorpay), contact/support form, homepage ads, announcements, onboarding, maintenance mode.
- Full-stack Vite + React client, server-side edge functions, PostgreSQL with RLS, Resend email; docs/ folder is authoritative workflow reference.
- Fully self-hosted open-source Supabase stack (12 containers) via Docker Compose in Coolify; no hosted/Bolt database or API used in deployed app — client address injected at build time; Bolt-side Supabase is preview-only.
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
- **Coolify deploy root cause confirmed via user logs (2026-12-14):** every env variable ("POSTGRES_PASSWORD not set… blank string") — Coolify never reads env files from the repo; it only uses variables pasted into its Environment Variables screen. Blank DB password → db container unhealthy → "dependency failed to start" for all dependents. Fixes shipped repo-side:
  - Safe defaults baked in for all non-secret settings (domains, ports, mail paths, pool sizes, toggles), pre-pointed at mockninja.in; only 12 true secrets must be pasted into Coolify UI.
  - New helper `selfhost/utils/coolify-env.sh` generates secrets (incl. signed API keys) and prints a paste-ready block for Coolify → Environment Variables.
  - `apply-migrations.sh` made Coolify-compatible (finds DB container despite Coolify-renamed service names, verifies correct table names).
  - Ports: mockninja.in → 8063 (web), supabase.mockninja.in → 8000 (gateway); repo-root compose is single stack definition for Base Directory `/`.
- Cloudflare Tunnel diagnosis (earlier): stack/ports were correct; failures were Tunnel config — Cloudflare terminating HTTPS then plain HTTP to origin caused redirect loop on mockninja.in; `www` and `supabase` hostnames NXDOMAIN. Fix: Tunnel public hostnames for both domains routed to `192.168.1.139:80`, Coolify HTTP→HTTPS redirect off on mockninja.in, drop `www` unless DNS added. **Unconfirmed whether user applied these.**
- Fonts self-hosted; security headers tightened. AI question generator supports self-hosted Ollama (no API key) alongside Google/OpenAI providers.
- `scripts/smoke-test.sh` verifies post-deploy. Missing functions env file no longer hard-fails stack. Health checks return "ok". Guide covers Coolify, Cloudflare Tunnel, migrations, functions, email, Ollama, backups, health checks.
- Razorpay cannot be self-hosted; without keys checkout shows a clean error while other features work. Backups are user's responsibility. Admin bootstrap: first signup's profile role set to `ADMIN` via dashboard.
- Security audit top findings (unfixed): students can edit own transaction rows; contact endpoint open (needs sign-in, rate limit, HTML escaping); answer keys downloadable pre-submit.
- Other confirmed gaps: webhook secret fallback/no amount check/no constant-time compare, exam timer client-trusted, forgeable anti-cheat telemetry, non-atomic account deletion, self-certified guardian consent, unlimited mistake-mock generation, silent partial CSV import, 12 SECURITY DEFINER linter warnings.
- Mail: only contact-form→staff sends; other notifications log but never send, no retries, hardcoded sender domain.
- Missing for production: rate limiting, audit trails, refunds/invoices (GST), real plan display, stale-transaction cleanup, monitoring/CI for functions, i18n coverage for checkout/payment/settings/exam screens.
- Verified clean: no client secrets, no injection sinks, grading stays server-side, admin route gating, injection-safe CSV parser.

## Open questions & assumptions

- Expected user flow now: run `coolify-env.sh` → paste block into Coolify Environment Variables → redeploy → `apply-migrations.sh` → `smoke-test.sh`; Razorpay/AI keys later in functions env. May return with new logs or screenshots.
- Cloudflare Tunnel fixes (public hostnames, redirect off, DNS for supabase.mockninja.in / www) still unconfirmed — likely next check-in topic.
- No confirmed successful real deploy yet.
- Payment fixes proposed but not yet implemented; awaiting user approval.
- GitHub push/deploy cadence handled by user.
- Whether anti-cheat telemetry will ever drive disciplinary action (currently advisory only).
- Refund/dispute workflow and GST invoicing requirements undefined.
- Whether webhook events are at-least-once (affects replay guards) and whether email sender domain will be verified.
- Ollama model choice and hardware capacity unconfirmed (4–8 GB RAM suggested for Supabase stack alone).