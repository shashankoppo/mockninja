# Project memory

## Product intent & audience

- Independent JEE Main & Advanced practice platform (not affiliated with NTA). Users are exam aspirants; admins manage content, payments, and site settings.
- Core features: NTA-style mock tests with server-side grading, weak-topic tracking, daily target mocks, mistake re-attempts, custom practice, subscriptions (Razorpay), contact/support form, homepage ads, announcements, onboarding, maintenance mode.
- Full-stack setup: Vite + React client, server-side edge functions, PostgreSQL with RLS, Resend for email, docs/ folder as authoritative workflow reference.
- Deployment direction: fully self-hosted, open-source stack on user's Coolify server — self-hosted Supabase (Postgres, auth, storage, all 14 server functions in Docker), nginx serving the web app; explicitly *not* hosted cloud Supabase.

## Brand personality & voice

- Factual, trustworthy; never claims official affiliation. Footer disclaimer required: "Independent practice platform. Not affiliated with NTA."
- i18n: visible strings via `t()`; at least two languages (English + Hindi); several surfaces still bypass translation (see decisions).

## Visual design & UX direction

- App-wide theme: dark graphite with glassmorphism (translucent panels, blur, subtle borders); light theme also supported via tokens.
- Fonts: Manrope and Plus Jakarta Sans, now self-hosted in repo (served by nginx with permanent caching); zero third-party browser requests except Razorpay checkout.
- Announcement bar: marquee scroll loop, soft fade edges, hover-pause, branded "Latest update" pill, respects `prefers-reduced-motion`.
- Onboarding: dark glassy theme, gradient progress bar with check marks, slide animations, back buttons on non-first steps.
- Homepage ads: six admin-selectable types (Test series, Offer, Feature spotlight, Course, Wide banner, General), distinct layouts grouped by type.
- Shared design system in `docs/DESIGN_REFERENCE.md`; locked areas in `docs/LOCKED_UI.md`.

## Decisions, constraints & rationale

- Locked invariants (per `.bolt/prompt`): routes, auth, RLS, grading, exam timing, server authorization unchanged during visual work; old migrations never edited.
- Self-hosting implemented repo-side (verified: typecheck, build, all 39 Playwright tests pass):
  - Fonts self-hosted; security header rules tightened accordingly; snapshot failures earlier were font-loading/browser-cache artifacts, now green.
  - AI question generator supports self-hosted **Ollama** (no API key, zero cost) in addition to paid Google/OpenAI providers; configured in admin AI settings (provider, model name, address, prices).
  - New self-hosting guide covers Coolify setup, Supabase service, ~90 migration files, functions, email, Ollama, backups.
- Razorpay cannot be self-hosted (licensed provider required); without keys, checkout shows a clean error while all other features work.
- Backups are now user's responsibility (nightly DB dumps + file-storage copies; commands in guide). Server-side Supabase setup itself happens on the user's machine, not via assistant.
- Full-stack audit completed — top findings: (1) students can edit own transaction rows (lock money writes to webhook); (2) contact endpoint open (add sign-in, rate limit, escape email HTML); (3) answer keys downloadable pre-submit (add submitted-status check on results).
- Other confirmed gaps: webhook secret fallback + no amount check + no constant-time compare; no post-checkout payment verification; exam timer client-trusted; anti-cheat telemetry forgeable; non-atomic account deletion without financial-record archival; guardian consent self-certified; unlimited mistake-mock generation; CSV import half-completes silently; 12 db-linter warnings on SECURITY DEFINER functions.
- Mail system: only contact-form→staff email sends; receipts/welcome/consent/deletion notifications log but never send; silent failures, no retries, hardcoded sender domain.
- Missing for production: rate limiting, audit trails, refunds/invoices (GST), real plan display on account page, stale-transaction cleanup, monitoring/CI for functions, i18n coverage for checkout/payment/settings/exam screens.
- Verified clean: no client secrets, no injection sinks, grading stays server-side, admin route gating, injection-safe CSV parser.
- Maintenance toggle lives in admin dashboard; homepage ad system expanded to six types without workflow change.

## Open questions & assumptions

- Payment fixes (top audit findings) proposed but not yet implemented; awaiting user approval.
- User to complete server-side setup in Coolify (Supabase service, migrations, deploy on port 8063 via Dockerfile); may return with logs for debugging.
- Whether GitHub push/deploy cadence is handled by user (last deploy was on an older commit).
- Whether anti-cheat telemetry will ever drive disciplinary action (currently advisory only).
- Refund/dispute workflow and GST invoicing requirements undefined.
- Whether webhook events are guaranteed at-least-once (affects replay guards) and whether Resend sender domain will be verified.
- Ollama model choice and hardware capacity (guide suggests 4–8 GB RAM for Supabase stack alone) not yet confirmed.