# CHiUBA Production Readiness

**Status:** Compiled 2026-09-25, Phase 8 of the Onboarding Remediation / production-infrastructure plan. Every claim below is either confirmed by reading a real file this session, cross-referenced against `docs/INFRASTRUCTURE_ARCHITECTURE.md` (2026-07-21) and `docs/VFD_SANDBOX_REQUEST.md` (2026-08-04) with deltas called out where current code has moved since, or explicitly marked as a decision only a human can make.

**Purpose:** a single go-live checklist — for each of the 16 areas the production-readiness plan named, what's real today, what's missing, and who/what it's blocked on. This is a readiness *assessment*, not an infrastructure *description* — for full architectural detail (middleware stack, scheduler internals, logging design) see `docs/INFRASTRUCTURE_ARCHITECTURE.md`, which this document builds on rather than repeats.

**This is documentation only.** Per this phase's own scope, nothing here provisions hosting, buys a domain, or stands up new infrastructure — it plans and records decisions. Phase 9 (the automated production-readiness gate) is expected to encode the 🔴/🟠 items in §22 as real startup checks once they're resolved.

---

## 0. How to read this

| Marker | Meaning |
|---|---|
| ✅ | Real, working, production-ready as-is |
| 🔴 CRITICAL | Blocks a real money-moving launch — no workaround |
| 🟠 HIGH | Should be resolved before go-live; a workaround or partial mitigation exists today |
| 🟡 MEDIUM | Can launch without it, should follow soon after |
| ⚪ DECISION NEEDED | Not a bug or gap in code — needs a human (product/budget/vendor) decision |

---

## 1. Snapshot

| # | Area | Status |
|---|---|---|
| 2 | Hosting (backend + ops-dashboard) | ⚪ No target chosen |
| 3 | Process supervision | 🟠 Resolves with §2 |
| 4 | Health checks | ✅ Real, unconsumed |
| 5 | Environment separation | 🔴 One Supabase project serves everything |
| 6 | Secrets management | 🟠 Plaintext `.env` only |
| 7 | Supabase production project | 🔴 Doesn't exist |
| 8 | Migrations | 🟠 Untracked-baseline drift risk |
| 9 | Backups | ⚪ Unverified — dashboard setting, not repo-visible |
| 10 | RLS | ✅ Verified enabled, needs re-verification on a new prod project |
| 11 | Provider credentials | 🔴 VFD blocked; Termii/push/geo not blocking |
| 12 | VFD sandbox → production | 🔴 Sandbox not yet received |
| 13 | OTP production configuration | 🟠 Architecture correct; Supabase SMS provider disabled |
| 14 | Liveness | 🔴 Mock only, same VFD blocker as §12 |
| 15 | Webhooks | ✅ Real, correctly gated |
| 16 | Reconciliation | ✅ Frozen, real, under-observed continuously |
| 17 | Monitoring | 🟠 Nothing exists |
| 18 | CI/CD | 🟡 Nothing exists |
| 19 | Mobile production API configuration | 🔴 No production code path today |
| 20 | EAS profiles | 🟠 No `eas.json`, no Build profile |
| 21 | Rollback | 🟡 Partially real (ledger); deploy rollback resolves with §2 |

---

## 2. Hosting (backend + ops-dashboard) — ⚪ DECISION NEEDED

**Current:** nothing chosen. Confirmed by repo search: no `Dockerfile`, `Procfile`, `render.yaml`, `fly.toml`, `vercel.json`, or `.github/workflows/`. This phase's own prompt asked to verify, not assume, "Render" — searched every doc and memory file for a prior Render decision and found none recorded. Treat it as genuinely open.

**What the app actually needs**, read from real constraints, not preference:
- The backend is a **long-running process**, not request-scoped — `backend/src/lib/scheduler.ts` runs 44 `node-cron` jobs in-process (event processing and notification dispatch run *every minute*). This rules out pure serverless/functions platforms (Vercel/Netlify Functions, AWS Lambda) for the backend unless the scheduler were externalized into a separate worker — a real architecture change, not a hosting swap, and out of scope here.
- Needs to stay up continuously (not a "sleeps when idle" free tier) — a scheduler job that only fires when a request happens to wake the instance defeats jobs like `reconciliation_run` (nightly) and `group_missed_contribution_detection`.
- Needs low latency to Supabase's `eu-west-1` region and to Nigerian end users — an EU-region host is the reasonable middle ground until traffic data says otherwise.
- Needs simple, encrypted-at-rest secrets injection (§6) without standing up a separate vault on day one.
- Budget-conscious — this is a pre-revenue app going live for the first time in one city (Enugu).

**Recommendation, not a decision:** Render's **Web Service** tier (always-on, not the free instance class that sleeps) fits this shape directly — native long-running process supervision (covers §3 for free), a built-in HTTP health-check path (covers half of §4), EU region availability, and an environment-variable UI that's a real improvement over a plaintext file (§6) without needing a dedicated secrets manager yet. Render's own separate "Cron Jobs" product is **not** needed — the scheduler already runs in-process; provisioning Render Cron Jobs alongside it would just create duplicate/racing job execution.

ops-dashboard is a static Vite build — any static host works; **Render Static Site** keeps billing/ops on one platform, which is a real simplicity win at this stage rather than a technical requirement.

Alternatives considered and why they're not the recommendation: **Railway** — same shape as Render, comparable fit, no clear advantage found. **Fly.io** — better if true multi-region were needed; this app doesn't need that yet. **Raw AWS/GCP/Kubernetes** — explicitly ruled out per this phase's own instruction not to add infrastructure without a concrete reason; nothing about CHiUBA's current shape needs container orchestration.

**This needs your sign-off before anything is provisioned.**

---

## 3. Process Supervision — 🟠 (resolves with §2)

**Current:** `backend`'s `start` script is bare `node dist/index.js` — no PM2, no systemd unit, no supervisor. If the compiled process crashes, nothing restarts it (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §2).

**Needed:** whichever PaaS §2 lands on, its web-service tier supervises the process natively (Render, Railway, and Fly all auto-restart a crashed process). No separate PM2 setup needed *unless* a self-hosted VM is ever chosen instead — worth stating explicitly so it isn't assumed solved by accident before a host is actually picked.

---

## 4. Health Checks — ✅ mostly ready

**Current:** `GET /health` (`backend/src/index.ts:183-201`) does a real live DB round-trip and returns HTTP 503 on failure, with `{ status, env, paymentProvider, paymentMode, db: { status, latencyMs }, timestamp }`. Genuinely wired for a load balancer or uptime monitor — just not pointed at by one yet.

**Needed:** point the chosen host's health-check config at this path (Render web services take a health-check path directly in their config), and add a free-tier external uptime monitor (see §17) hitting the same endpoint for alerting.

---

## 5. Environment Separation — 🔴 CRITICAL, DECISION NEEDED

**Current:** **one** Supabase project ("Chiuba-dev," AWS `eu-west-1`) serves every environment there has ever been. There is no dev/staging/production split anywhere in the stack (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §1, §5).

**Why this matters more than it would for a typical app:** CLAUDE.md §14 requires every financial record to be traceable and audit-reproducible. A shared database means real production transactions would sit alongside every mock-mode test account this project's `backend/scripts/verify_*.ts` history has ever created — dozens of `MOCK VERIFIED USER` profiles, some tagged `ZZ_TEST_*`, most not. That's defensible for a dev database; it is not defensible as "the" audit trail for a live financial product.

**Needed:** provision a genuinely separate production Supabase project before real money moves through this app. See §7/§8 for what "provision" actually requires — it is not a one-click clone, because of the untracked-baseline problem.

---

## 6. Secrets Management — 🟠 HIGH

**Current:** a single `backend/.env`, git-ignored but unencrypted on disk. Already tracked as `docs/RECOMMENDATIONS.md` R-021. The service-role key in that file bypasses RLS entirely and has been used throughout this project's entire development history — the pre-launch blocker already recorded in project memory ("rotate service role key ... before go-live") applies regardless of hosting choice, since a key that's been in a dev `.env` for months should never become the production key.

**Found this pass — a doc-hygiene gap, fixed directly (see §24):** `.env.example` is missing `VFD_WEBHOOK_SECRET` (required in production per `backend/src/lib/env.ts`'s `REQUIRED_IN_PRODUCTION`) and `STATEMENT_ENCRYPTION_KEY` (Download Statement's AES key, read directly but never validated or documented). Anyone provisioning a new environment from `.env.example` alone would silently miss both.

**Needed minimum for launch:** host-native secret injection (Render's environment-variable UI, encrypted at rest, never committed) is a real, meaningful uplift over the current plaintext file without requiring a dedicated vault yet. A full secrets manager (Doppler/Vault/AWS Secrets Manager) can follow later, exactly as R-021 already scopes it.

---

## 7. Supabase Production Project — 🔴 CRITICAL, DECISION NEEDED

**Current:** the only project that exists is self-described as dev-tier by its own name ("Chiuba-dev").

**Needed:** provision a fresh production project rather than repurposing this one — the only approach consistent with §5's audit-trail reasoning. This is a bigger step than "click New Project" because of §8's untracked-baseline pattern: a straight `supabase db push` replay of the tracked migrations folder would **not** fully reproduce Chiuba-dev's actual live state (confirmed: three RLS-enablement gaps were previously found live but untracked — `docs/INFRASTRUCTURE_ARCHITECTURE.md` §5). A real schema diff/audit between tracked migrations and Chiuba-dev's live schema is required before cutover, not optional.

---

## 8. Migrations — 🟠 HIGH

**Current:** 61 tracked files in `supabase/migrations/`, with a confirmed, repeated pattern of live schema/RLS state existing with no corresponding migration (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §5, §9.6). `schema.ts` (the generated Postgres→TypeScript types file) is itself evidence of this gap, not a fix for it — regenerating it against the *final* production schema is already tracked as a separate pre-launch blocker in project memory, and should happen only once §7's new project reaches parity, not before.

**Needed before cutover:** a full schema comparison between tracked migrations and Chiuba-dev's live reality (`supabase db diff` or equivalent), so nothing untracked is silently missing from the new production project.

---

## 9. Backups — ⚪ DECISION NEEDED / UNKNOWN

> **UPDATE 2026-10-31: HIGH-PRIORITY PRE-LAUNCH BLOCKER.** The founder has decided to subscribe to a suitable Supabase plan before launch (the plan decision is closed; the work is not done). Real customer financial operations must not launch until managed backups + PITR are enabled, independent encrypted logical backups exist, and a restoration has been verified end to end (balances, ledger integrity, Stage 1 evidence, trigger modes, permissions, function security). Requirements, objects to protect, procedure and checklist: `docs/BACKUP_AND_RECOVERY_RUNBOOK.md` section 8. Not complete until verified on the subscribed production project; the boot gate attestation `database-backups-verified` stays required.

**Current:** no repo-level backup automation exists, and whether Supabase's own managed backups/PITR (point-in-time recovery) are enabled for Chiuba-dev is a dashboard/billing-plan setting entirely invisible from the codebase (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §9.3).

**Needed:** a human needs to check the Supabase dashboard directly and confirm the production project's plan tier includes PITR with a retention window that actually satisfies CLAUDE.md §14's "financial records must be reproducible during audits" requirement — this matters considerably more for CHiUBA than for a typical app, and shouldn't be left at whatever the default free/starter tier happens to offer.

---

## 10. RLS — ✅ verified, needs re-verification on a new project

**Current:** RLS enabled platform-wide, verified during the Layer 18 Security Architecture review (2026-07-21) and re-verified 2026-08-13 (project memory — "RLS item resolved/re-verified ... do not re-flag"). No outstanding gap is known today, **on Chiuba-dev specifically**.

**Needed:** RLS state is per-project. If §7's new production project is provisioned, this verification must be redone against that project independently — it cannot be assumed to carry over via migration replay, precisely because §8's untracked-baseline pattern is what caused the original RLS gaps to exist undetected in the first place.

---

## 11. Provider Credentials — 🔴 CRITICAL where it blocks money movement

- **VFD** (payments + KYC + liveness) — sandbox not yet received. Full, already-compiled ask list: `docs/VFD_SANDBOX_REQUEST.md`. This is the single largest external blocker in this entire document; see §12.
- **Termii** (SMS + Email) — Sender ID pending approval. `SMS_MOCK_MODE`/`EMAIL_MOCK_MODE` are deliberately designed (`backend/src/lib/env.ts`) to stay `"true"` indefinitely without blocking production boot — this does **not** block go-live the way VFD does, but real OTP delivery and real transactional messaging both depend on it eventually (§13).
- **Expo push** — `EXPO_ACCESS_TOKEN` is optional, only needed if this Expo project ever turns on "Enhanced Security." No blocker today.
- **Geolocation** (ip-api.com) — free tier, no API key required. No blocker.

---

## 12. VFD Sandbox → Production — 🔴 CRITICAL, external, blocked

**Current:** 100% mock mode everywhere. The provider abstraction (`backend/src/lib/payments/PaymentProvider.ts`) is real and ready to receive a live implementation without touching route, ledger, or reconciliation code — confirmed via `docs/INFRASTRUCTURE_ARCHITECTURE.md` §8 and CLAUDE.md's frozen Transfers & Payments entry.

**Needed:** VFD sandbox access (request already fully drafted — `docs/VFD_SANDBOX_REQUEST.md`) → fill in the `TODO`s in `VFDPaymentProvider.ts` (confined to that one file by design) → verify against sandbox → repeat for production credentials. **This is the single largest external blocker to a real money-moving launch** — every other item in this document can, in principle, be resolved without VFD; the app cannot move real money until this is done.

---

## 13. OTP Production Configuration — 🟠 HIGH, architecture already correct

**Current:** the Onboarding Remediation Phase 1/2/3 work (live-verified — `backend/scripts/verify_onboarding_remediation_phase1.ts`, 24/24 checks) confirmed production OTP delegates entirely to **Supabase Auth's own native phone-OTP mechanism** (`signInWithOtp`/`verifyOtp`), not Termii — that architectural question is answered, not open.

**What's actually missing:** Supabase's own SMS provider is present in config but disabled — `supabase/config.toml` shows Twilio scaffolded with `enabled = false`. This is a Supabase-dashboard-level setting, not a repo code change.

**UPDATE 2026-11-06 (Termii, interim sender ID):** the delivery half is built — `POST /hooks/supabase/send-sms` (Supabase Auth "Send SMS" hook, Standard-Webhooks signature verified, fail-closed) sends the code through Termii; Supabase keeps generating/expiring/rate-limiting/verifying it, so no auth control changes. Not yet wired in any hosted project; no real SMS has been sent (no controlled test number supplied; Termii account has no sender ID registered). Details and the post-launch sender-ID migration: `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md` section 2.x.

**Status 2026-11-06 (later):** Termii account has no sender ID and the Chiuba-dev hook is not configured (no public HTTPS URL, no hook secret, hosted OTP expiry unread); default channel corrected from `generic` to `dnd` per Termii's docs; real delivery untested. Full live onboarding is deferred to device testing. See register sections 2.x and 2.y.

**Needed:** enable a real SMS provider inside Supabase Auth's own settings (Twilio is already scaffolded, or any other Supabase-supported provider) with real credentials and cost approval — without this, `signInWithOtp({ phone })` in production has no real SMS channel to send through.

---

## 14. Liveness — 🔴 CRITICAL, external, blocked (same root cause as §12)

**Current:** the CBN-mandated liveness check is live in the real onboarding flow (`e7d8d97`), but backed entirely by `vfdKYCProvider`'s mock `verifyLiveness()`. Real VFD Liveness/Image Match API integration is a `TODO` pending VFD's own documentation.

**Found this pass — a real gap, fixed directly (see §24):** `docs/VFD_SANDBOX_REQUEST.md`'s capability ask-list does **not** currently include Liveness/Image Match at all — meaning if that VFD conversation happened today using only that document, this capability would be missed entirely. Added.

**Needed:** same VFD sandbox blocker as §12, now explicitly including Liveness/Image Match in the ask.

---

## 15. Webhooks — ✅ real, correctly gated

**Current:** VFD webhook signature verification is real — HMAC-SHA256 over the raw request body, constant-time compared (`VFDPaymentProvider.ts:159-175`). `env.ts` refuses to boot production at all while mock mode is still on, specifically because mock mode short-circuits this exact check to always pass (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §4, §8).

**Needed:** a real `VFD_WEBHOOK_SECRET` once sandbox/production credentials exist (§11/§12). The code side is already production-ready.

---

## 16. Reconciliation — ✅ frozen, real, ready — one honest caveat

**Current:** the reconciliation pipeline has grown from the originally-frozen 6 checks to 8 (the Platform Accounts pass added `checkMfbMirror`) — see CLAUDE.md's Reconciliation System and Platform Accounts frozen-baseline entries. Runs nightly (02:00 WAT) plus on-demand via admin trigger, with abandoned-run recovery and a single-active-run lock.

**One honest caveat, not a defect:** `docs/INFRASTRUCTURE_ARCHITECTURE.md` §6 already notes that most scheduled jobs — reconciliation included — are better *tested via manual trigger* than *observed running unattended*, because the local dev server rarely stays up across an exact cron window. This job's first truly continuous, unattended run will be **in production itself**. Worth watching closely in the first week post-launch rather than assuming "it's scheduled and frozen" already means "proven under continuous real-world operation."

---

## 17. Monitoring — 🟠 HIGH, nothing exists yet

**Current:** no APM, no error-tracking SaaS, no external alerting on an unhandled error (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §7 — confirmed absent across all three `package.json` files: no Sentry, Datadog, New Relic, Bugsnag, Rollbar, Prometheus, Grafana). Real internal observability exists (`system_state_metrics` every 30 min, `GET /system/status`) but nothing pages a human — an error is logged, never escalated.

**Minimum recommended for launch** (not built in this documentation-only pass):
- An uptime monitor (even a free tier) pointed at `GET /health`.
- A lightweight error-tracking SaaS (Sentry's free tier is a realistic fit) wired into `globalErrorHandler` — small, contained, low-risk addition.
- A full APM/Grafana-class stack is explicitly **not** recommended pre-launch — matches this phase's own "don't add unnecessary infrastructure" instruction. Revisit once real production traffic patterns exist to actually inform what's worth watching.

---

## 18. CI/CD — 🟡 MEDIUM

**Current:** none. No `.github/workflows/` or equivalent for any CI provider (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §9.2). Every `tsc`/`vitest` check in this project's history has been run manually by whoever was in the session.

**Needed minimum for launch:** doesn't strictly block a first launch — the manual discipline has held so far — but a GitHub Actions workflow running `tsc --noEmit` + `vitest run` on every push/PR is independent of the §2 hosting decision and worth adding regardless, as a regression backstop. A full auto-deploy pipeline (merge to `master` → deploy to the chosen host) is a natural follow-on once §2 is actually decided — not attempted in this documentation-only pass.

---

## 19. Mobile Production API Configuration — 🔴 CRITICAL, not implemented

**Current:** `src/lib/apiConfig.ts` has **no production code path today.** It derives the API URL from Expo's dev Metro host (`Constants.expoConfig?.hostUri`) or an explicit `EXPO_PUBLIC_API_BASE_URL` override, falling back to `http://localhost:3000`. A real app-store build has no Metro host to read from, and no reason `EXPO_PUBLIC_API_BASE_URL` would be set at build time unless someone remembers to configure it — today, a production build of this app would silently try to reach `localhost` on the end user's own phone.

**Needed:** once §2 produces a real backend URL, add an explicit production branch — e.g. an EAS build-time environment variable (ties directly to §20), or a hardcoded production fallback used specifically when `Constants.expoConfig?.hostUri` is absent and `__DEV__` is false — so a real app-store build reliably points at the real backend.

---

## 20. EAS Profiles — 🟠 HIGH, not implemented

**Current:** no `eas.json` anywhere in the repo (`docs/INFRASTRUCTURE_ARCHITECTURE.md` §8). Only **EAS Update** (over-the-air JS/asset updates) is wired, via `app.json`'s `extra.eas.projectId` — already used once to publish to the `preview` branch for out-of-network testers. There is no EAS **Build** profile, meaning this project cannot currently produce an installable App Store / Play Store binary through EAS at all.

**Needed:** create `eas.json` with at minimum `development`/`preview`/`production` build profiles, and decide the production environment-variable injection strategy (ties to §19). Separately, actual App Store / Play Store developer accounts and store listings are a business/legal step, outside engineering scope, but worth flagging now given typical review-time lead times.

---

## 21. Rollback — 🟡 MEDIUM, two different meanings

**Deploy rollback:** no hosting exists yet (§2), so there's nothing to roll a deploy back on today. This resolves itself once a host is chosen — Render (and Railway, Fly) all keep prior deploy history with one-click rollback built in, same as §3. At the git level, one freeze-checkpoint tag exists today (`v1-freeze-emergency-fund-debt`, 2026-08-02) as a known-good baseline; recommend tagging again at the actual go-live commit.

**Financial/data rollback:** deliberately **not** "restore from a backup." CLAUDE.md §14's core rule — an immutable ledger, corrections only via reversing/compensating entries, never edits or deletes — already *is* CHiUBA's rollback model for money, and it's real and frozen (Transaction Engine; Wallet & Ledger). This section exists mainly to state explicitly that these are two different concepts so they're never conflated in an incident: never "restore the database to an earlier backup" to undo one bad transaction — that would violate §14 and silently erase every legitimate transaction that happened after it. A bad transaction gets a reversal entry, same as always.

---

## 21a. Production Readiness Gate — ✅ implemented (Phase 9, 2026-09-25)

`backend/src/lib/productionReadinessGate.ts`, called from `index.ts` immediately after `validateEnv()`. A complete no-op outside `NODE_ENV=production` — never interferes with development. Two layers, on top of (never duplicating) `validateEnv()`'s existing checks:

- **Automated:** refuses to boot if `SUPABASE_URL` is the known dev project's URL (a hardcoded, zero-false-positive check against the single worst possible mistake — production pointed at the shared dev database, §5/§7), and refuses to boot if `RATE_LIMIT_DEV_BYPASS` (Phase 10, §21b) is left `"true"` in a production environment at all.
- **Attested:** the items in this document that genuinely cannot be verified from inside the process (separate prod Supabase project, service-role key rotated, `schema.ts` regenerated, Supabase Auth's SMS provider really enabled, RLS re-verified on the new project, VFD credentials tested live not just present, a rollback tag created) must each be individually named in `PRODUCTION_READINESS_ATTESTED` (comma-separated ids) before production will boot at all. Missing any one refuses boot and prints exactly which. The full attested list is also printed on every successful production boot — a standing, visible record in the boot log, not a boolean nobody looks at again.

Live-verified this pass: rejects the known dev URL, rejects an incomplete attestation list (prints exactly what's missing), passes clean with a full attestation list, and is a silent no-op in development — confirmed by actually booting the dev server afterward and observing zero gate output plus a normal `/health` 200.

Mobile side: `src/lib/apiConfig.ts` now throws immediately, instead of silently falling back to `localhost`, if a real (non-`__DEV__`) build has no `EXPO_PUBLIC_API_BASE_URL` and no Metro dev host — the concrete fix for §19's "production API missing" gap. Expo Go / dev client / simulator usage (`__DEV__` true) is unaffected.

**What this gate deliberately cannot do:** verify anything on Supabase's own dashboard (SMS provider, RLS, backups), verify a VFD credential is actually valid (only that it's present — `validateEnv()`'s job), or provision anything. It converts "did a human actually do this" from a silent assumption into an explicit, visible, per-item commitment — it doesn't replace the human doing it.

## 21b. Rate Limiting — ✅ verified intact, plus a controlled dev bypass (Phase 10, 2026-09-25)

**Re-inspected from source** (`backend/src/middleware/rateLimiter.ts`), not assumed from prior docs — confirmed none of this session's earlier phases (Onboarding Remediation, dev infra, the readiness gate) touched this file, and every limit named in this phase's own checklist is real and still wired to a route:

| Limit | Value | Keyed by |
|---|---|---|
| General | 200/min | IP |
| Auth (blanket, all of `/auth`) | 10/15min | IP |
| OTP request (doubles as resend cooldown) | 3/10min | phone/email |
| OTP verify | 5/10min | phone/email |
| Liveness | 5/15min | user |
| Transfers | 5/min | user |
| Group payouts | 1/10min | user (defined, not currently wired to a live route — payouts are fully system-driven) |
| Statements | 5/15min | user |
| Admin | 60/min | user/IP |

**Found and fixed — a real development friction point, not hypothetical:** the blanket `authLimiter` (10/15min per IP) applies to every `/auth/*` call. One full manual signup pass (request-otp → verify-otp → verify-identity → verify-liveness → set-pin) is already 5 of those 10; two passes in a row from the same dev machine exhausts it. `docs/TESTING.md`'s own manual test sequence hits this directly.

**Fix:** a single, narrow, shared bypass function (`isDevBypassActive()`) added to every limiter via `express-rate-limit`'s own `skip` option. It returns `true` only when **both** `NODE_ENV !== "production"` **and** `RATE_LIMIT_DEV_BYPASS === "true"` — the first condition is unconditional and can't be defeated by the flag, so this cannot silently weaken production regardless of how the flag is left set. Defense in depth: `productionReadinessGate.ts` separately refuses to boot production at all if the flag is left `"true"`, treating its mere presence as a misconfiguration signal (§21a).

**Live-verified** (`backend/tests/middleware/rateLimitDevBypass.test.ts`, 4/4 passing): the real limit still applies with the flag unset (safe default); the bypass works when both conditions hold; **the bypass cannot activate when `NODE_ENV=production`, even with the flag deliberately left `"true"`** — the one test that actually matters; and any value other than the exact string `"true"` is treated as inactive. Also confirmed the gate's own new check rejects a production boot with the flag set, and that a normal dev boot with the change applied is unaffected (server started, `/health` returned 200 as before).

## 22. Consolidated Go-Live Blocker List

> **Also a mandatory release gate (not yet met): Decision Snapshots.** See `docs/CHiUBA_REAL_DEVICE_TESTING.md`, "Decision Snapshots — Mandatory Pre-Release Verification", and register D-S2-12. The production boot gate refuses to start unless `ENABLE_DECISION_SNAPSHOTS=true` and the attestation `decision-snapshots-verified` is present.

🔴 **Critical — blocks a real launch:**
1. Choose and provision production hosting for backend + ops-dashboard — §2
2. Provision a genuinely separate production Supabase project — §5, §7
3. VFD sandbox access, then production credentials (payments + KYC + liveness) — §11, §12, §14
4. Enable a real SMS provider inside Supabase Auth for OTP delivery — §13
5. Add a real production API URL path to the mobile app — §19

🟠 **High — should be resolved before go-live:**
6. Rotate the Supabase service-role key before go-live (already tracked in project memory)
7. Regenerate `schema.ts` against the final production schema, once §7 reaches parity (already tracked in project memory)
8. Set `NODE_ENV=production` on the real deploy (already tracked in project memory)
9. Re-verify RLS on the new production project specifically — don't assume it carries over — §7, §10
10. Create `eas.json` with real build profiles — §20
11. Host-native secrets injection at minimum; a full vault can follow later — §6
12. Minimum viable monitoring: uptime check + error tracking — §17
13. Full schema audit/diff before cutover, given the untracked-baseline pattern — §8

🟡 **Medium — can launch without, should follow soon:**
14. Basic CI: typecheck + test on every push — §18

**Doc-hygiene fixes applied this pass** (see §24 — safe, mechanical, not launch-blocking themselves, but would have caused real confusion later):
- `.env.example` was missing `VFD_WEBHOOK_SECRET` and `STATEMENT_ENCRYPTION_KEY`.
- `docs/VFD_SANDBOX_REQUEST.md`'s capability ask-list didn't include Liveness/Image Match.

---

## 23. Explicitly Out of Scope For Now

Per this phase's own instruction: no Docker, no Kubernetes, no raw AWS/GCP. A PaaS covers CHiUBA's actual current shape — one backend service, one static dashboard, one managed Postgres — without that operational complexity. Revisit only if a concrete requirement emerges that a PaaS genuinely can't fit (e.g. real multi-region latency requirements once there's traffic data to justify it), not speculatively.

---

## 24. Fixes Applied This Pass

Same scope discipline as `docs/INFRASTRUCTURE_ARCHITECTURE.md` §10: this pass documents production readiness and fixes only what's a safe, mechanical, zero-behavior-risk correction — not anything requiring a hosting/vendor/budget decision only the user can make (all of §22's numbered items are explicitly **not** touched here).

- **Fixed: `.env.example` missing two required variables.** Added `VFD_WEBHOOK_SECRET` (required in production per `env.ts`) and `STATEMENT_ENCRYPTION_KEY` (Download Statement's AES key, read directly but never previously documented), both with explanatory comments, no values.
- **Fixed: `docs/VFD_SANDBOX_REQUEST.md` missing Liveness/Image Match from the capability ask-list.** Added as a new row so the real ask (§14 of this document) doesn't get missed when that VFD conversation happens.
- **Not fixed, deliberately:** everything in §22 — each requires a decision, credential, or provisioning step only the user (or an external vendor) can make.

---

## 25. Update 2026-10-27 (Task 12, production reliability)

Full detail, evidence and the five-way status split: `docs/PRODUCTION_RELIABILITY_2026-10-27.md`. What changed in this checklist:

- **§4 Health checks** now has two routes: `GET /health` (readiness, bounded to 5 s, never returns the database's error text) and `GET /health/live` (liveness, no database). Point the uptime monitor at `/health`, the host's restart check at `/health/live`.
- **§6 / env:** `TRUST_PROXY` (set to `1` behind a load balancer, otherwise every customer shares one rate-limit bucket), `SUPABASE_READ_TIMEOUT_MS`, and the production templates now list every variable the server requires. The two encryption keys are format-checked at production boot.
- **§9 Backups:** still unverified for managed backups (the CLI lists none; the plan is unknown). A manual, restore-tested procedure exists: `docs/BACKUP_AND_RECOVERY_RUNBOOK.md`.
- **§17 Monitoring:** unchanged in substance (nothing external watches the app). The gate now requires the attestation `uptime-monitor-configured`.
- **§18 CI/CD:** corrected. A workflow exists (`.github/workflows/ci.yml`: typechecks, the environment-isolation test, the production-config check) and now has an offline test-suite job (its first GitHub run is not yet observed). There is still no deployment pipeline.
- **§20 EAS:** `eas.json` exists at the repository root (this section's "no eas.json" is out of date; its profiles were not reviewed in this task).
- **§21a gate:** the attested list is now **nine** ids; two were added: `database-backups-verified` and `uptime-monitor-configured`.
- **`docs/INFRASTRUCTURE_ARCHITECTURE.md` is partly out of date** (it predates the CORS allowlist, the crash recorder and CI); this checklist and the reliability document are current.

## Change Policy

Same convention as `docs/INFRASTRUCTURE_ARCHITECTURE.md`: update this document only when a real production decision actually gets made (a host is chosen, VFD sandbox arrives, a production Supabase project is provisioned) — not speculatively. When an item in §22 is resolved, move it here with a done-date, the same way `docs/RECOMMENDATIONS.md` tracks implemented recommendations.


## Stage 1 final remediation status (2026-10-31)
R-053, the transaction-status guard and the ledger movement key are applied on Chiuba-dev only. Backups: none exist (`backups: []`, PITR off); a local restore rehearsal passed but the attestation `database-backups-verified` must remain unset until a managed-backup restoration passes. See `docs/stage1-review/FINAL_REMEDIATION_REPORT.md`.


## Stage 1 outstanding items status (2026-10-31, later)
Admin group-dissolution refunds fixed and tested (local PostgreSQL); orphan EF record resolved; MFB mirror duplicate and counter analysis documented (`docs/stage1-review/LEDGER_AND_COUNTER_FINDINGS.md`). **Still open and mandatory before launch:** (1) managed backups + PITR and a real hosted restoration rehearsal (procedure and scripts prepared in `docs/BACKUP_AND_RECOVERY_RUNBOOK.md` section 9; `database-backups-verified` stays unattested); (2) provider-backed transaction protection requires VFD answers and sandbox wiring (`docs/VFD_PROVIDER_TRANSACTION_PROTECTION.md`).


## Stage 2 (Decision Snapshots) status (2026-11-01)
Implemented and tested on local engines only (`docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md`); the migration `20261101100000_decision_snapshots.sql` is NOT applied to Chiuba-dev (register D-S2-01) and `ENABLE_DECISION_SNAPSHOTS` is off. Stage 2 changed no financial or intelligence policy. The Stage 1 launch blockers (hosted backup + restoration, provider-backed transaction protection) remain OPEN: see `docs/FOUNDER_DECISION_REGISTER.md` section A.

> **HIGHEST-PRIORITY LAUNCH-CONTROL DOCUMENT: `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`.** Every switch, scheduled job, hook and database trigger that can activate or change functionality is listed there with its state and who may approve it. Before opening Chiuba to real customers, review every entry and explicitly approve each permitted activation; no automatic activation is assumed to be authorised. In production the system refuses to boot if an activation switch is on without a named approval (`LAUNCH_ACTIVATIONS_APPROVED`).

## Launch blockers: OPEN (maintained here and in the register; unchanged by Stage 2)
1. **Hosted managed backups/PITR and a successful hosted restoration** (register D-S1-01). `database-backups-verified` stays unset.
2. **Provider-backed transaction protection against delayed first-debit requests** (register D-S1-02; scope D-S1-06). UPDATE 2026-11-06: the database first-debit guard is implemented and applied to Chiuba-dev; the provider-backed half stays open under item 3.
3. **Outstanding VFD requirements, sandbox verification and provider integration** (register D-S1-08; `docs/VFD_PROVIDER_TRANSACTION_PROTECTION.md`).
4. **B-SEC-01 (added 2026-11-06): API-role table privileges. UPDATE 2026-11-06: fixed and live-verified on Chiuba-dev; production must be built from the fixed baseline and verified (grant query returns no rows) before any customer.** Original finding: The API roles `anon` and `authenticated` hold ALL privileges on 151 of 166 public tables on Chiuba-dev, and 14 row-level policies let a logged-in customer change their own row without a column restriction; reproduced on a catalog-identical local database: a customer can raise `profiles.kyc_tier`, mark KYC verified, un-freeze their account and replace `authentication.recovery_email` using only the app's public key and a normal login. The fix is tested (`supabase/proposed/20261106100000_revoke_api_role_table_writes.sql`, 10 real-engine tests) but is **NOT applied** (the permission layer declined the shared-database change; it needs the founder's go) and **production has not been checked**. Before real customers: apply to Chiuba-dev, audit production's grants, apply the same change there (details: `docs/stage3-review/STAGE3_FOLLOWUP_2026-11-03.md` Part XVI section 7).
None of these is complete, and none is moved into a Stage 2 completion list. Stage 2 (decision snapshots) is a separate track: see `docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md` section 6. Stage 3 (full intelligence-pipeline audit) has not begun: `docs/FOUNDER_DECISION_REGISTER.md` section E.

## Stage 2 status update (2026-11-01, after founder decisions)
Decision-snapshot infrastructure is applied to Chiuba-dev (not production) and verified; `ENABLE_DECISION_SNAPSHOTS` stays OFF. Not complete: promotion/early-payout snapshots (Stage 3), Group Health and Financial Identity decision interfaces, remaining callers, detector scheduling, retention (legal review) and explanation access. The three launch blockers above (hosted backup + restoration, first-debit protection, VFD requirements) are unchanged and OPEN. See `docs/FOUNDER_DECISION_REGISTER.md` section H.

## 21c. Decision Snapshots: mandatory production release gate (2026-11-01)
Production must not ship without Decision Snapshots enabled and verified, and must not silently ship with them off. Requirements, procedures and the bundling rule: `docs/CHiUBA_REAL_DEVICE_TESTING.md` section "Decision Snapshots — Mandatory Pre-Release Verification". Enforcement in code: `backend/src/lib/productionReadinessGate.ts` (automated: `ENABLE_DECISION_SNAPSHOTS` must be exactly `true`; attested: `decision-snapshots-verified`). Current state: switch OFF everywhere (development included); migration applied and verified on Chiuba-dev only; gate NOT met. Separate from, and in addition to, the three Stage 1 launch blockers (hosted backup + restoration, first-debit protection, VFD requirements), which remain OPEN.

## Stage 2 status update (2026-11-01, completion pass)
Remaining agreed callers wired behind the (off) switch; gap detector scheduled; audited explanation route built but disabled; application decision paths verified in a local controlled environment (8 of 8); Decision Snapshots made a mandatory release gate with a production boot gate (section 21c). Stage 2 is NOT complete: see `docs/FOUNDER_DECISION_REGISTER.md` section H for the exact classification and remaining blockers. Stage 1 launch blockers unchanged and OPEN.

## Stage 2 formal closure (2026-11-02) — NOT launch readiness
Stage 2 (Decision Snapshots) is formally closed as implementation: 60 test files / 1,099 tests passing, TypeScript clean, mutation checks detected every deliberately reverted safeguard. Both Decision Snapshots switches remain OFF; `VFD_MOCK_MODE=true`; no migration, deployment or production change. Founder-approved: automatic leader removal proceeds when its snapshot cannot be recorded; the gap stays detectable and reconcilable; outstanding limitations (no durable retry of a failed removal; if the audit write and the system-event write both fail only a log line remains) are documented in the register, section H.

**Still OPEN and blocking production (unchanged, not downgraded):**
- D-S1-01 hosted managed backup/PITR and an independent restore verification.
- D-S1-02 provider-backed first-debit protection.
- D-S1-08 outstanding VFD requirements and live integration.
- Decision Snapshots release gate (D-S2-12): production database migration, release-candidate verification of every path (Procedures B2 and C2), live gap-monitor operation, explicit release approval to enable the switch.
- The `decision-snapshots-verified` attestation is a bare name, not bound to a release, commit or database (separate founder decision).
- D-S2-06 retention (not approved; legal/privacy review) and D-S2-07 explanation access (endpoint must stay off).
- Production environment configuration: `NODE_ENV=production` and `APP_ENV=production`, separate production database, every readiness attestation, `ENABLE_DECISION_SNAPSHOTS=true` through the release procedure.
