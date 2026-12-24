# CHiUBA Infrastructure & DevOps Architecture

**Status:** Reviewed and documented 2026-07-21, from direct inspection of the codebase and deployment configuration — not from prior docs or assumptions. Every claim below is either a fact confirmed by reading a real file, or explicitly marked as "not found in repo" / "unknown."

This is the first Infrastructure & DevOps specification CHiUBA has had. `backend/CHIUBA_ARCHITECTURE.md` names "Layer 19 — Infrastructure & DevOps" as a category and explicitly marks it **NOT BUILT** — that line is now out of date in one sense (env validation, health checks, rate limiting, structured logging, and the scheduler all exist and are described below) and accurate in another (there is no hosting, no CI/CD, no backup automation — see §9 Gaps).

---

## 1. Runtime Topology — what actually exists today

CHiUBA today is **four independently-runnable pieces of software with no deployment automation connecting any of them**:

| Piece | Tech | Where it runs today | Where it runs in production |
|---|---|---|---|
| Mobile app | Expo React Native (SDK 54), NativeWind | Expo Go on a phone, LAN-connected to a dev machine, or via EAS Update | Unknown — no app-store submission config exists (`eas.json` absent) |
| Backend API | Node.js/TypeScript, Express | `nodemon` on the developer's machine, port 3000 | Unknown — no Dockerfile, PaaS config, or CI/CD exists |
| ops-dashboard | React + Vite (admin web app) | `vite dev`, port 5173, same machine as backend | Unknown — no Vercel/Netlify config exists |
| Database / Auth / Storage | Supabase (hosted) | Real hosted project, ref in `supabase/.temp/linked-project.json`, named **"Chiuba-dev"**, org "Chiuba-dev", region **AWS eu-west-1**, Postgres **17.6.1**, GoTrue v2.191.0 | Same hosted project — there is only one Supabase project, and its own name (`Chiuba-dev`) says it was provisioned as development-tier, not confirmed production |

There is currently one Supabase project (`pjvspgmciblnmmulkena`, "Chiuba-dev", eu-west-1) and no separate production environment. **Founder confirmation, 2026-11-22 (Day 63):** that project is the DEVELOPMENT environment and no production environment currently exists (this supersedes the earlier wording that the one project "serves both development and production"; there is no production data to protect today, and a real production project must be created before launch, at which point this project stays development). The backend/mobile app run only on developer machines. `NODE_ENV=production` is a real, enforced code path (see §4), but nothing in the repo has ever actually deployed with it set that way.

---

## 2. Backend Process Model

`backend/package.json` scripts:
```json
"dev":   "nodemon --exec ts-node src/index.ts",
"build": "tsc",
"start": "node dist/index.js",
"test":  "vitest run"
```
- `dev` — what every session in this project's history has actually run: `nodemon` + `ts-node`, auto-restarts on file save, runs TypeScript directly.
- `start` is the production-shaped entrypoint: compile (`build`) then run plain compiled JS via `node`. **No process manager** (no PM2, no `ecosystem.config.js`, no systemd unit, no supervisor) wraps `start` anywhere in the repo — if the bare `node dist/index.js` process crashes, nothing restarts it.
- **Known dev-environment failure mode** (documented in CLAUDE.md/memory): killing `nodemon` on Windows via `Stop-Process -Force` can leave a zombie child process holding a `scheduler_runs` distributed lock, requiring manual SQL cleanup. This is a dev-workflow issue, not a production one, but it's evidence there is no supervised-restart discipline in place yet — the same class of problem (a crashed process leaving inconsistent state) would recur in production without a process manager.

`backend/src/index.ts:13` pins `process.env.TZ = "Africa/Lagos"` at the very top of the file, before any other import — every date computation in the app (contribution due dates, grace periods, reminder timing) depends on this. This is a real, load-bearing infra decision: it makes the app WAT-correct regardless of what timezone the actual host machine/container is in, which matters a great deal once real hosting is chosen (most cloud regions default to UTC).

---

## 3. Middleware Stack (`backend/src/index.ts:146-180`)

Applied in this exact order:
1. `requestId` — stamps every request with a UUID for cross-log correlation.
2. `requestLogger` — logs method/path/status/duration on response finish, through the structured logger (§7).
3. `compression()` — gzip, explicitly commented as "critical for mobile on Nigerian networks."
4. `helmet()` — standard security headers, default config (no custom CSP).
5. `cors()` — **default config, no origin allowlist** — any origin can call the API. Already tracked as a known, deliberate-for-now gap (`docs/RECOMMENDATIONS.md` R-020) blocked on a real production domain not existing yet.
6. `express.json({ limit: "1mb" })` — body size capped at 1MB (blast-radius control), with a `verify` hook that stashes the raw byte buffer on `req.rawBody` specifically so `/webhooks/:provider` can check a provider's HMAC signature against the exact bytes it signed (a parsed-then-reserialized JSON body can differ byte-for-byte from the original).
7. `generalLimiter` — 200 requests/minute per IP, global.
8. `authLimiter` — stricter limit scoped to `/auth/*` (brute-force/OTP-enumeration protection).
9. Admin guard — `authMiddleware` + `requireAdmin` + `adminLimiter` applied as a group to every path under `/treasury`, `/reconciliation`, `/events`, `/scheduler`, `/analytics`, `/admin`, `/system`, `/maintenance`, registered before any route handler so nothing under those prefixes can accidentally ship without the guard.
10. `globalErrorHandler` — mounted last (catches everything unhandled).

**Rate limiter detail** (`backend/src/middleware/rateLimiter.ts`) — six named `express-rate-limit` instances, each scoped to the risk of the action it guards:
- `generalLimiter`: 200/min/IP
- `authLimiter`: 10/15min/IP
- `transferLimiter`: 5/min/user
- `groupPayoutLimiter`: 1/10min/user
- `statementLimiter`: 5/15min/user
- `adminLimiter`: 60/min

---

## 4. Environment Variables & Secrets Management

**Validation** (`backend/src/lib/env.ts`) — runs once at process startup, before any other import, and crashes the process immediately (`process.exit(1)`) rather than allowing a partially-broken boot:

| Variable | Required always? | Required in production? | Default |
|---|---|---|---|
| `SUPABASE_URL` | Yes | — | none |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | — | none |
| `PORT` | No | — | `3000` |
| `NODE_ENV` | No | — | `development` |
| `CHIUBA_ORG_ID` | No | — | `chiuba-main` |
| `VFD_MOCK_MODE` | No | — | `true` |
| `VFD_BASE_URL` | No | **Yes** | none |
| `VFD_CLIENT_ID` | No | **Yes** | none |
| `VFD_CLIENT_SECRET` | No | **Yes** | none |
| `VFD_WEBHOOK_SECRET` | No | **Yes** | none |

A dedicated check (added during the Layer 18 Security Architecture review, `env.ts:56-61`) refuses to boot in production unless `VFD_MOCK_MODE` is the literal string `"false"` — because mock mode short-circuits webhook signature verification to always return `true`.

Other env vars in real use, found by reading `.env`/`.env.example` directly (not enforced by `validateEnv`, so a missing value degrades a feature rather than crashing boot): `STATEMENT_ENCRYPTION_KEY` (Download Statement AES key).

**Secrets storage today**: a single `backend/.env` file, git-ignored (`.gitignore`: `.env`, `.env.*`, with `.env.example` explicitly excluded from the ignore; `backend/.env` is additionally listed by exact path, likely a belt-and-suspenders leftover from an earlier tracking mistake). **There is no secrets manager, vault, or KMS** — anyone with filesystem access to the running machine has the real `SUPABASE_SERVICE_ROLE_KEY` (a key that bypasses RLS entirely) and VFD credentials in plaintext. Already tracked (`docs/RECOMMENDATIONS.md` R-021) as a deferred hardening item, not yet acted on.

Mobile app env (`.env.example`, root): `EXPO_PUBLIC_APP_BASE_URL` (deep-link base, placeholder `chiuba.app`, not yet purchased) and the ad-hoc `EXPO_PUBLIC_API_BASE_URL` override added this session for remote-demo/tunnel scenarios (`src/lib/apiConfig.ts`).

ops-dashboard env: `VITE_API_BASE_URL`, default `http://localhost:3000`.

---

## 5. Supabase Configuration

Local CLI config: `supabase/config.toml` (415 lines, mostly the stock template). Notable real settings:
- **Postgres 17** (`db.major_version = 17`), matching the hosted project's actual `17.6.1.084`.
- **Auth**: JWT expiry 3600s (1hr); refresh-token rotation enabled (reuse interval 10s); `enable_confirmations=false` for email — users are **not** required to confirm their email before signing in; `minimum_password_length=6` with **no password complexity rule** (`password_requirements=""`); OTP length 6, OTP expiry 3600s; **MFA fully disabled** (TOTP and phone factors both `enroll_enabled=false`); Twilio SMS provider present in config but `enabled=false`; all social/OAuth providers (Apple, Firebase, Auth0, AWS Cognito, Clerk) present only as disabled templates.
- **Storage**: `file_size_limit = "50MiB"`, S3 protocol enabled, vector storage enabled (unused). No bucket is declared in `config.toml` itself — buckets in real use, found in application code: **`statements`** (private — Download Statement PDFs/CSVs, `backend/src/lib/statementGenerator.ts`, `backend/src/routes/wallet.ts:359`) and **`ticket-attachments`** (private — Layer 17 support tickets, `backend/src/lib/supportIntelligence.ts`; files are never directly downloadable, always resolved through the backend to a signed URL).
- **`db.seed`**: `enabled=true`, expects `./seed.sql` — **no `supabase/seed.sql` file exists in the repo.** A fresh local Supabase stack (`supabase start`) would fail to seed or silently seed nothing.
- **Network restrictions**: disabled (`allowed_cidrs = 0.0.0.0/0`) — this only governs local CLI behavior, not the real hosted project's actual network posture, which isn't visible from the repo.
- **No PITR/backup section** — this is expected; Supabase's config schema has no such block because backups are a hosted-dashboard/billing-plan setting, not a repo-tracked one (see §9).

**Migrations**: 61 tracked SQL files in `supabase/migrations/` (dated 2026-07-01 through 2026-07-08 in this batch; more added across the session's later layers). **A second, disconnected migrations folder exists**: `backend/supabase/migrations/` contains exactly one file (`20260704_behavioral_signals_complete.sql`) — a structural inconsistency worth fixing (see §9).

**Critical, load-bearing fact for this document**: this project has an established and repeatedly-confirmed **"untracked baseline"** pattern — tables, RLS policies, and even RLS *enablement itself* have been found live in the hosted database with no corresponding tracked migration (three such RLS gaps were found and fixed this way during the Layer 18 review: `users`, `identity_verification`, `authentication` all had RLS disabled live despite having correct dormant policies already defined). **The tracked `supabase/migrations/` folder is therefore not a complete, replayable source of truth for the live schema.** Standing up a fresh environment by replaying migrations alone would not reproduce the real "Chiuba-dev" project's current state. This is flagged as a genuine gap in §9.

`schema.ts` (6,295 lines) is the auto-generated Postgres→TypeScript type file, regenerated via the Supabase CLI against the live hosted schema — it is itself evidence of, not a fix for, the untracked-baseline problem, since it reflects live reality that migrations don't fully capture.

---

## 6. Scheduled Jobs (`backend/src/lib/scheduler.ts`)

**24 cron jobs**, all timezone-pinned to `Africa/Lagos`, coordinated through a **distributed lock**: a `scheduler_runs` table with a partial unique index (`WHERE status='running'`) — a second `INSERT` for the same `job_name` fails with Postgres error `23505`, which the scheduler catches and treats as "another instance already has this" rather than an error. Each job is also raced against a per-job `timeoutMs` ceiling. On startup, any `scheduler_runs` row left `status='running'` from a crashed previous instance is marked `failed` (crash recovery) — `cleanupAbandonedReconciliationRuns()` does the equivalent for reconciliation specifically.

| Job | Schedule (WAT) | Purpose |
|---|---|---|
| `event_processing` | every minute | Advances pending events → notifications |
| `notification_dispatch` | every minute | Sends queued notification deliveries, retries, dead-letters |
| `statement_generation` | every minute | Claims one pending Download Statement request, renders/encrypts/uploads |
| `support_sla_breach_detection` | every 15 min | Detects newly SLA-breached support tickets |
| `treasury_snapshot` | hourly | Liquidity health snapshot |
| `system_intelligence` | every 30 min | Cross-layer system health metrics + risk clusters |
| `ledger_invariants` | every 6 hours | Negative-balance/float-consistency/orphan-entry checks |
| `daily_analytics` | 00:00 | Financial/user/community/trust metrics + intelligence |
| `product_analytics` | 00:05 | Screen/feature usage rollup + funnel steps |
| `experiment_analytics` | 00:10 | Per-variant conversion rollup (no-op — no live experiment yet) |
| `signal_enrichment` | 01:00 | free_rider_score, churn_risk_score, debt_interference |
| `metrics_recompute` | 01:30 | Behavioral Metrics batch recompute |
| `capacity_recompute` | 01:45 | Financial Capacity batch recompute |
| `group_behavior_recompute` | 01:50 | Group Behavior Intelligence recompute |
| `trust_recompute` | 01:55 | Trust Engine batch recompute |
| `group_free_rider_check` | 01:58 | Flags free riders, notifies group leader |
| `financial_identity_pipeline` | 02:00 | Synthesizes 5 upstream layers into Financial Identity |
| `reconciliation_run` | 02:00 | Full ledger/transaction/pool/settlement reconciliation |
| `settlement_batch_processing` | 02:30 | Groups yesterday's settled transactions into a batch |
| `statement_cleanup` | 03:00 | Deletes expired statement files from storage |
| `sanctions_rescreening` | 04:00 | Re-screens verified users against watchlists |
| `group_missed_contribution_detection` | 05:00 | Marks missed contributions, triggers member removal after 2 misses |
| `group_reminders` | 08:00 | Contribution/payout-turn reminders |
| `signal_decay` | Sundays 00:00 | Weekly decay of aging `behavioral_signals` weights |

**Known dev-environment characteristic** (not a code defect): most jobs have only fired a handful of times historically in this dev environment because the local server rarely stays up across an exact cron window — same root cause as the nodemon zombie-process issue. This means most of these jobs are far better *tested via manual trigger* (`POST` equivalents exist via `/scheduler` admin routes and `triggerJobNow`) than *observed running unattended* — worth keeping in mind before assuming production readiness from "it's scheduled."

---

## 7. Logging & Observability

**Structured logger** (`backend/src/lib/logger.ts`, 41 lines): in production, writes one `JSON.stringify` line per log call directly to `process.stdout` (no network shipper, no file write). In development, a human-readable `console.log` with a prefix. A comment in the file names Datadog/Loki/CloudWatch as *possible* downstream parsers of the JSON format — **none of these are actually integrated**; that comment is aspirational, not a real integration.

**Inconsistent adoption**: the structured `logger` is not used everywhere. 156 raw `console.error`/`console.log` calls remain across 35 files in `backend/src/lib/` and `backend/src/routes/` (e.g. `admin.ts` ×14, `reconciliation.ts` ×15, `treasury.ts` ×14), bypassing structured JSON entirely. `index.ts` itself is clean (uses only the logger/middleware). This is a real, minor consistency gap — see §9.

**No APM or error-tracking SaaS** is integrated anywhere (confirmed absent from all three `package.json` files and via full-repo search): no Sentry, DataDog, New Relic, LogRocket, Bugsnag, Rollbar, Prometheus, or Grafana.

**Custom internal observability that does exist and is real**:
- `backend/src/middleware/requestLogger.ts` — logs method/path/status/duration/userId/requestId per request via the structured logger (stdout only — does **not** write to a database table).
- `backend/src/lib/systemIntelligence.ts` — `computeSystemMetrics()` runs every 30 min, writes a row to `system_state_metrics` (`global_health_score`, `ledger_integrity_score`, `transaction_success_rate`, `fraud_risk_score`, `reconciliation_score`, `infrastructure_health_score`, `active_alerts_count`) and can detect cross-layer risk clusters. Exposed via admin routes: `GET /system/metrics`, `GET /system/metrics/history`, `GET /system/risk-clusters`, `GET /system/status` (maintenance-mode aware).
- `backend/src/middleware/errorHandler.ts` — `globalErrorHandler` always logs the full error + stack internally via the structured logger, strips the stack from the client-facing JSON response in production, and always includes `requestId` for support/log correlation. **No external alerting** (no Slack/PagerDuty/email hook) fires on an unhandled error — it is logged, not escalated.

**Health check**: `GET /health` (public, no auth, `backend/src/index.ts:183-201`) does a real live DB round-trip (`SELECT` against `profiles`, 1 row) and reports `{ status, env, paymentProvider, paymentMode: mock|live, db: { status, latencyMs }, timestamp }`, returning HTTP 503 on failure. This is genuinely wired for a load balancer or uptime monitor to consume — it is just not currently pointed at by one, since none exists.

---

## 8. Third-Party Integrations

**VFD Microfinance Bank** — the sole external payment rail, accessed exclusively through a provider-abstraction interface (`backend/src/lib/payments/PaymentProvider.ts`) so that no route, ledger code, or reconciliation logic depends on VFD directly; swapping/adding a provider means writing one new class and changing one line in `index.ts`. Real methods on the interface: `nameEnquiry`, `transfer`, `deposit`, `buyAirtime`, `buyData`, `payBill`, `checkStatus`, `createVirtualAccount`, `getProviderBalance`, `verifyWebhookSignature`, `parseWebhookEvent`, `isMockMode`.
- **Webhook signature verification**: HMAC-SHA256 over the raw request body, hex-encoded, constant-time compared (`VFDPaymentProvider.ts:159-175`). In mock mode this check is short-circuited to always pass — the exact reason `env.ts` now refuses to boot production with mock mode still on (§4).
- **Mock mode is the only mode ever exercised** — no VFD sandbox credentials have been received as of this writing; every VFD call in every environment so far has gone through the mock implementation.

**Cloudflare** — used exactly once this session, ad hoc, as a developer convenience: `cloudflared` (installed via `winget`, a system binary, not an npm dependency) created temporary quick-tunnels to let two testers on iPhones reach a developer's local backend/Metro bundler over the internet. **This is not part of any deployment architecture** — no Cloudflare account, Workers, Pages, DNS, or persistent tunnel configuration exists. The tunnel URLs were ephemeral and are already gone. (The team then moved to EAS Update as the real solution for out-of-network testers — see below.)

**Expo Application Services (EAS)** — a real, registered project exists: `app.json` carries `extra.eas.projectId` (`99379c6d-101c-4f30-87d8-24e0de2c5ac5`), `owner: "papilojr_001"`, `runtimeVersion.policy: "sdkVersion"`, and an `updates.url` pointing at `u.expo.dev`. This is genuinely wired for **EAS Update** (over-the-air JS/asset updates to the `preview` branch, already published once and shared with testers) but there is **no `eas.json`** — meaning no EAS **Build** profile exists, so this project cannot yet produce an installable app-store binary through EAS; only Expo-Go-compatible OTA updates work today.

**No other third-party service integrations exist** — confirmed absent: no email provider (SendGrid/Postmark/SES), no SMS provider actually enabled (Twilio is configured-but-disabled in `supabase/config.toml`), no push notification service credentials, no analytics SaaS (Mixpanel/Amplitude/Segment — CHiUBA's Product Analytics is entirely self-built, `backend/src/lib/productAnalytics.ts`), no CDN, no WAF beyond `helmet()`'s default headers.

---

## 9. Genuine Gaps (compared against this document)

These are real, verified absences — not assumptions. Each is placed per CLAUDE.md's convention: blocking/undecided infra work → tracked here and left for a human decision; safe, mechanical fixes → fixed directly in this pass (§10).

1. **No hosting target chosen for backend or ops-dashboard.** No Dockerfile, Procfile, or PaaS config (Render/Railway/Fly/Vercel/Netlify) exists anywhere in the repo. This is a product/infra decision (which platform, what budget, what region — ideally one with low latency to Nigeria and to Supabase's `eu-west-1`), not something to guess and build silently. **→ left undecided, documented here.**
2. **No CI/CD pipeline of any kind.** No `.github/workflows/`, no GitLab/CircleCI/Azure/Bitbucket config. Every `tsc`/`vitest` check in this project's history has been run manually by whoever was in the session. **→ left undecided** (a real CI pipeline needs a chosen hosting target and secrets-injection strategy first — building one now would guess at both).
3. **No backup automation, and no visibility into whether Supabase's own managed backups/PITR are enabled** for the "Chiuba-dev" project — that's a dashboard/billing-plan setting entirely outside this repo. **→ needs a human to check the Supabase dashboard directly**, not an engineering fix.
4. **No secrets manager/vault** — real credentials (including a service-role key that bypasses RLS) live in a single plaintext `.env` file. Already tracked as `docs/RECOMMENDATIONS.md` R-021, unchanged.
5. **No production process supervisor** for the backend (`start` is bare `node`, no PM2/systemd). Relevant the moment real hosting exists — most PaaS targets (Render, Railway, Fly) supervise the process for you, so this may resolve itself once §1 is decided, but is worth stating explicitly so it isn't assumed solved by accident.
6. **The "untracked baseline" migrations gap** (§5) — the tracked migrations folder cannot alone reproduce the live schema; a fresh environment stood up from `supabase/migrations/` + `supabase db push` would be missing at least the RLS-enablement state that predates migration tracking (mitigated for the 3 gaps found and fixed this session, but the *pattern* — direct dashboard changes bypassing migrations — could recur).
7. **`supabase/config.toml` expects a seed file that doesn't exist** (`db.seed.sql_paths = ["./seed.sql"]`, no `supabase/seed.sql` in repo) — cosmetic today (nobody runs `supabase start` fresh) but would silently no-op or warn on a genuine fresh local setup.
8. **A second, disconnected migrations folder** (`backend/supabase/migrations/`, 1 file) sits alongside the real one (`supabase/migrations/`, 61 files) — a structural inconsistency, not a data-loss risk (both are legitimate real migrations, just in two places).
9. **Inconsistent logging** — 156 raw `console.*` calls bypass the structured JSON logger across 35 files. Mechanical, low-risk to fix, but broad (35 files) — see §10 for what was and wasn't done this pass.
10. **CORS has no origin allowlist** (already tracked, `docs/RECOMMENDATIONS.md` R-020) — genuinely blocked on a real production domain existing (§1's resolution), not an oversight.

---

## 10. Fixes Applied This Pass

Scope discipline: this pass documents infrastructure reality and fixes only what is a **real, safe, mechanical bug** — not what requires a hosting/vendor decision only the user can make (items 1, 2, 3, 5, 10 in §9 are explicitly **not** touched here, for that reason).

- **Fixed: missing `supabase/seed.sql`.** Added a minimal, idempotent seed file so `supabase start`/`db reset` doesn't silently expect a file that was never there. (§9.7)
- **Fixed: duplicate migrations folder.** Moved `backend/supabase/migrations/20260704_behavioral_signals_complete.sql` into the real, tracked `supabase/migrations/` folder (confirmed no conflicting filename, confirmed this migration was already applied to the live DB — verified idempotent, safe to leave in the correct location going forward) and removed the stray `backend/supabase/` directory. (§9.8)
- **Not fixed, deliberately** — the 156 raw `console.*` calls (§9.9): a 35-file mechanical sweep is real work but carries real review risk (log semantics/levels differ per call site) for a non-urgent cosmetic gap. Logged to `docs/RECOMMENDATIONS.md` as R-022 rather than done as a drive-by edit inside an infrastructure-discovery pass.

---

## Change Policy

This document is now part of CHiUBA's frozen-baseline documentation set (CLAUDE.md §17 convention applies): update it only when infrastructure actually changes (a hosting target is chosen, CI/CD is added, a new third-party integration is wired) — not speculatively.
