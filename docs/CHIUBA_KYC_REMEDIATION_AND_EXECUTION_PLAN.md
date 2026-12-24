# KYC audit — 8. Prioritised remediation and execution plan (2026-11-30; PLAN ONLY; nothing implemented, installed or approved)

All fixes touch frozen Auth/KYC/Rule Engine areas (CLAUDE.md section 17): each needs explicit founder approval naming the exact files, and any database change needs the migration protocol (tracked file, disposable test, backup, exact hash, history row). Severity: Critical = false verification/identity compromise/cross-user disclosure/identity corruption; High; Medium; Low.

## 1. The deferred migration pair, reassessed (not installed; no approval implied)
| Item | `20261118100000_kyc_atomic_decision.sql` | `20261118100500_kyc_direct_write_lock.sql` |
|---|---|---|
| Location, SHA-256 | `chiuba/supabase/proposed`; `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62` (rollback `a2d53dfae3203c2624a7f69ed0ae00fa690cd17e1fa6472afcbcbc4d58522d99`) | same folder; `7232f0554a20fde7836f7a9338b2ffc39c631e3992ccbd6f266f0ad63c7d2b49` (rollback `aa3a77cf932340357096d23d2409eb5140d35066ce1a62369630f58aef2e7169`) |
| Still valid? | Yes: hosted catalog today has no `apply_kyc_decision`, no `sync_profile`, `kyc_actions` still has 7 columns and 0 rows; the defect (unchecked dual write) is unchanged in code | Yes: `service_role` still holds UPDATE on `profiles` and `kyc_profiles` |
| Superseded? | No (nothing else provides an atomic KYC decision) | No |
| Dependencies installed? | `kyc_actions`, `kyc_profiles`, `profiles` exist; function is additive (adds 5 audit columns, a unique index, one SECURITY DEFINER function, service_role only) | requires the first file; revokes table-level UPDATE on `profiles` and regrants UPDATE on every other column; any column added to profiles later is not writable until granted (the file's own trap note) |
| Application code depends on it? | not yet: the four sites (`auth.ts` ~342-351 verify, ~376-379 sanctions hold; `admin.ts` approve ~496-507, reject ~591-596) do not call it; the function is inert until they do | **applying it before the routes change would break the four sites silently** (their errors are ignored): never first |
| Changes existing customer data? | no rows changed | no rows changed; privileges only |
| Rollback | yes, tested (R1: audit columns kept if decisions exist, evidence is never destroyed) | yes, tested (P6) |
| Disposable test | done 2026-11-18 (45/45) on an older baseline; **must be re-run on a restore of the current backup** (baseline moved: Session A/B, new profile triggers) | same |
| Gaps the pair does NOT fix | `bvn_checks`/hash writes, the claim, events and the referral reward (needs the route plan K1-K11), admin evidence rules (KYC-04), verified-name protection (KYC-02), tier-0 (KYC-06) | |
Assessment: both remain valid and necessary for FI-013 and LR-018/020, but only after the route change; they are not sufficient for KYC readiness on their own.

## 2. Remediation items, by priority
| # | Fix | Sev | Exact files and database objects | Code-only or DB | Dependencies | Risk / reversibility | Test plan | Founder decision |
|---|---|---|---|---|---|---|---|---|
| R1 | Real VFD KYC, liveness and image match; contract tests; sanctions provider (KYC-15, KYC-07, KYC-03) | Critical | `lib/kyc/vfdProvider.ts`, `lib/kyc/types.ts`, `lib/sanctions/*`, `verify-identity`/`verify-liveness` routes, thresholds from env (`livenessAttempt.ts` contract) | code; config | VFD documentation, sandbox, written answers (BVN vs BVN+NIN, one or two calls, signatures, timeouts) | high; flag-gated, reversible | recorded sandbox payload contract tests, then sandbox, then a controlled real device test | provider choice, D-K8, D-K9 |
| R2 | Keyed hashing for identifiers (KYC-01) | High | `routes/auth.ts` hash site, `lib/identityClaims.ts`, env `IDENTITY_HASH_PEPPER_*` (versioned like the PIN pepper), `claim_identity` accepts a key version; columns `identity_claims.hash_version`, `profiles`/`bvn_checks` hash version | code + additive DB | D-K2; secret manager | medium; reversible while dual lookup exists | disposable: collisions, dual lookup, rotation | D-K2 |
| R3 | Protect the verified name and facts (KYC-02, KYC-05) | High | `routes/auth.ts` PATCH /profile (refuse `fullName` once verified), `PersonalProfileScreen.tsx`, `routes/wallet.ts` resolve-recipient (use the verified field), trigger on `profiles` for verified columns, new `profile_corrections` history table | code + DB | D-K3, D-K4 | low-medium; reversible | route tests + trigger test on disposable | D-K3, D-K4 |
| R4 | Atomic KYC decisions: route change at four sites, then install the pair, then the lock (FI-013, FI-026, LR-018/019/020) | High | `routes/auth.ts`, `routes/admin.ts`, `lib/events.ts` call sites, the two migrations above | code then DB | revised plan `DAY8_KYC_ROUTE_INTEGRATION_PLAN_REVISED.md` (K1-K11), D-K1, backup, pair re-test | medium; each step has a rollback | K1-K11, failure injection at each write, re-run OW-69 suite on the current baseline | D-K1 (D-MF-37) |
| R5 | Admin tier grants bound to evidence; four-eyes for Tier 3 (KYC-04) | High | `routes/admin.ts` approve/reject/document review, `kyc_actions`, a decision-evidence column | code (+ small DB) | D-K7 | medium | route tests | D-K7 |
| R6 | Tier 0 and the money gate (KYC-06), liveness-before-reward (KYC-12) | Medium | `lib/rules.ts` (frozen Rule Engine), `lib/referrals.ts` trigger placement | code | D-K5 | medium; reversible | rule fixtures | D-K5 |
| R7 | Attempt and audit trail for KYC provider calls; pending/expired states (KYC-08, KYC-09) | Medium | write `verification_attempts` and `identity_audit_logs` (both exist, unused), route code, status values | code (tables exist) | R1 contract | low | route tests | none beyond R1 |
| R8 | Consent and privacy (KYC-16, KYC-10, KYC-14) | Medium | server-side policy version, separate biometric consent record, retention job and deletion matrix, DPIA, breach procedure | code + documents + possible DB | counsel, D-K6 | medium | disposable deletion test | D-K6 |
| R9 | Cost and abuse limits (KYC-11) | Medium | per-user daily cap on verification routes, limiter keying; remove database text from the liveness error | code | D-K9 | low | limiter tests | D-K9 |
| R10 | Document handling (KYC-13) | Low-Medium | ignore or hash `documentNumber`; evidence rule for document review | code | D-K7 | low | route tests | with D-K7 |
| R11 | Operating model, monitors and alerts (KYC-17) | Medium | queue process, F17 monitor wiring on a running runtime, KYC failure-rate alert | process + config | runtime decision OW-91 | low | dry run of the daily review | D-K10 |
| R12 | Hosted evidence: concurrent claim test, tier-0 test, NIN hosted path, sanctions match path (gaps G1, G4, G6, G7) | Medium | tests only | none | R1 for realism | none | on disposable DB / synthetic data | none |
| R13 | Production verification (KYC-19) | High | read-only inspection of the production project (X-17) after it exists | none | production exists | none | catalog comparison | founder |

## 3. Shortest safe sequence to production readiness
1. **Decide** (founder, one short session): D-K1, D-K2, D-K3, D-K5, D-K7 first (they gate code); D-K4, D-K6, D-K8 to D-K10 can follow. Send VFD the written questions in parallel (the provider lead time is the critical path).
2. **Local code, no database change, no provider:** R3 (name lock), R7 (attempt records), R9, R10, plus the failing-state design for R6. Isolated tests only.
3. **Atomic KYC (R4)** on a restore of the current backup: route change, re-run of the OW-69 suite, then hosted installation of the function, then the lock, each with its own approval, backup and history row.
4. **Keyed hashing (R2)** before any real customer (production starts clean, so no legacy migration is needed there).
5. **Provider integration (R1)** when VFD answers: sandbox contract tests, then a controlled real-device test with real credentials; sanctions provider chosen and wired.
6. **Legal and operations (R8, R11):** counsel review of retention, consent, DPIA, breach procedure and the CBN tier figures; start the one-person review routine.
7. **Production (R13):** read-only inspection and a minimal real onboarding rehearsal.
Parallel and not blocking each other: steps 1 and 6; steps 2 and 5. Real customer onboarding is blocked until R1, R2, R3, R4 (at least the route change and function), KYC-07 and the legal items are closed.

## 4. Out of scope and untouched
Trust Intelligence, TrustScore, Financial Identity (only the interface where it reads KYC facts), Stage 4 evidence, the 36-payout operation, app bundling.


> Status note 2026-11-30: statuses in this document are superseded by CHIUBA_KYC_STAGE1_FINDINGS_REGISTER.md (the single source of truth). Content is kept as history.
