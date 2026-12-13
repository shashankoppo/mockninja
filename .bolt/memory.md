# Project memory

## Product intent & audience

- Independent JEE Main & Advanced practice platform (not affiliated with NTA). Users are exam aspirants; admins manage content, payments, and site settings.
- Core features: NTA-style mock tests with server-side grading, weak-topic tracking, daily target mocks, mistake re-attempts, custom practice, subscriptions (Razorpay), contact/support form, homepage ads, announcements, onboarding, maintenance mode.
- Full-stack Vite + React client, server-side edge functions, PostgreSQL with RLS, Resend email; docs/ folder is authoritative workflow reference.
- Deployment: fully self-hosted open-source stack via `selfhost/docker-compose.yml` in Coolify — single deploy of 12 containers: Postgres 17, auth, REST API, storage, realtime, all server functions, API gateway, Supabase admin dashboard, plus nginx-served site. Not hosted cloud Supabase.

## Brand personality & voice

- Factual, trustworthy; never claims official affiliation. Footer disclaimer required: "Independent practice platform. Not affiliated with NTA."
- i18n: visible strings via `t()` (English + Hindi); several surfaces still bypass translation.

## Visual design & UX direction

- Dark graphite theme with glassmorphism (translucent panels, blur, subtle borders); light theme supported via tokens.
- Fonts: Manrope and Plus Jakarta Sans, self-hosted (nginx, permanent caching); zero third-party browser requests except Razorpay checkout.
- Announcement bar: marquee loop, fade edges, hover-pause, "Latest update" pill, respects `prefers-reduced-motion`.
- Onboarding: dark glassy theme, gradient progress bar with checks, slide animations, back buttons on non-first steps.
- Homepage ads: six admin-selectable types with distinct layouts grouped by type.
- Shared design system in `docs/DESIGN_REFERENCE.md`; locked areas in `docs/LOCKED_UI.md`.

## Decisions, constraints & rationale

- Locked invariants (per `.bolt/prompt`): routes, auth, RLS, grading, exam timing, server authorization unchanged during visual work; old migrations never edited.
- Self-hosting completed repo-side (typecheck, build, 39 Playwright tests green):
  - Fonts self-hosted; security headers tightened accordingly.
  - AI question generator supports self-hosted Ollama (no API key) alongside Google/OpenAI providers, configured in admin AI settings.
  - Full Supabase docker-compose stack added to repo; deploy validated structurally (no Docker host in dev environment — first real deploy on user's server is final proof).
  - Functions env file missing no longer hard-fails the whole stack.
  - Fixed 301-on-everything bug: mockninja.in redirect was the web container's catch-all listener, so health checks/IP access never reached the app; health checks now return "ok".
  - Self-hosting guide covers Coolify setup, Supabase service, ~90 migrations, functions, email, Ollama, backups, and per-service health verification commands.
- Razorpay cannot be self-hosted (licensed provider); without keys checkout shows a clean error while other features work.
- Backups are user's responsibility (nightly DB dumps + file-storage copies; commands in guide). Server-side Supabase setup happens on user's machine.
- Full-stack audit top findings (unfixed): students can edit own transaction rows (lock money writes to webhook); contact endpoint open (sign-in, rate limit, escape email HTML); answer keys downloadable pre-submit (add submitted-status check).
- Other confirmed gaps: webhook secret fallback, no amount check, no constant-time compare, no post-checkout verification; exam timer client-trusted; anti-cheat telemetry forgeable; non-atomic account deletion without financial-record archival; guardian consent self-certified; unlimited mistake-mock generation; CSV import half-completes silently; 12 db-linter warnings on SECURITY DEFINER functions.
- Mail: only contact-form→staff email sends; receipts/welcome/consent/deletion notifications log but never send; silent failures, no retries, hardcoded sender domain.
- Missing for production: rate limiting, audit trails, refunds/invoices (GST), real plan display on account page, stale-transaction cleanup, monitoring/CI for functions, i18n coverage for checkout/payment/settings/exam screens.
- Verified clean: no client secrets, no injection sinks, grading stays server-side, admin route gating, injection-safe CSV parser.

## Open questions & assumptions

- User to deploy on server: Coolify build pack = Docker Compose at `selfhost/docker-compose.yml`; two domains required (main site + `supabase.mockninja.com` → port 8000); run `sh utils/generate-keys.sh` before first start; add Razorpay/AI keys in `selfhost/.env.functions` later. May return with container logs for debugging.
- Payment fixes (top audit findings) proposed but not yet implemented; awaiting user approval.
- Whether GitHub push/deploy cadence is handled by user (last deploy was on an older commit).
- Whether anti-cheat telemetry will ever drive disciplinary action (currently advisory only).
- Refund/dispute workflow and GST invoicing requirements undefined.
- Whether webhook events are at-least-once (affects replay guards) and whether Resend sender domain will be verified.
- Ollama model choice and hardware capacity (4–8 GB RAM suggested for Supabase stack alone) unconfirmed.