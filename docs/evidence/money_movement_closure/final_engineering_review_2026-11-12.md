# Final engineering review of every uncommitted change — 2026-11-12

Scope: the working tree on branch `expo-sdk-57-upgrade` at HEAD `de50f68`: 66 modified files, 94 untracked top-level entries (146 files when expanded), 0 deleted. **Nothing has been committed, pushed or deployed.** The unrelated `backend/duplicate` (10 bytes, 2026-10-30) and the two scratch files `summary.txt` and `backend/summary.txt` (2026-11-11, one line each) predate this mandate and were left untouched; the two `summary.txt` files look like abandoned script output and should be deleted by a person once they confirm.

## 1. Method and its limits (stated honestly)
Automated scans over every changed file (`review_scan.json`, `review_src.js` in the run folder), a targeted reading of every money-path hunk I had not written myself, and the test results. I did **not** re-derive the correctness of each of the roughly 1,600 changed lines in 28 modified source files and 20 new ones by independent proof; I relied on the tests that exercise them and on reading the hunks that write money statuses. A second human review of the commits is still recommended before release.

## 2. Mandatory checks
| Check | Result | Evidence |
|---|---|---|
| No secrets, keys or credentials in the diff or in untracked text files | **Clean** | 8 secret patterns (JWT-looking tokens, provider-style keys, private keys, cloud keys, long secret assignments, Bearer literals, Supabase tokens, passwords in database URLs) over all added lines and untracked files: 0 hits. Test fixtures use the public fixed password `TestPass123!` only |
| No production configuration altered | **Yes** | no `.env*` file is modified; no deployment file changed; the only environment reads added are `VFD_BASE_URL` (sandbox host guard) and `VFD_MOCK_MODE` (read-only, in the mismatch-release proof check) |
| Mock defaults not disabled | **Yes** | no added or removed line sets `VFD_MOCK_MODE`, `OTP_MOCK_MODE` or `SMS_MOCK_MODE` in source or config (the one match is prose in `FOUNDER_DECISION_REGISTER.md`); the live provider methods refuse any host but the VFD DEV sandbox host (`vfdSandboxGuard.ts`) |
| No committed test overwritten | **Yes, after a correction** | I overwrote `tests/utilities/bills-journey.test.ts` in the second mandate; restored byte-for-byte from HEAD (blob `9a068bf…` = HEAD) and renamed mine `bills-live-journey.test.ts`. Today: still byte-identical to HEAD |
| No assertion weakened to manufacture a pass | **Yes** (35 modified test files, net +151 assertion lines) | every file that lost an assertion line was read; see section 4 |
| No unrelated file changed or deleted | **Yes** | 0 deletions; every modified file maps to a work item below |
| No duplicate or abandoned implementation | **Yes** | no `.bak`/`.orig`/temp files; scratch scripts I created were deleted; the pre-existing strays are listed above |
| No new financial side effects | **Yes** | new write paths are fenced: evidence attach (no money), approval (existing resolution primitive, once, audited), the marker (flag only, refuses accounts with history); the shared integrity report only caches reads |
| Type checks | **Pass** | `tsc --noEmit` clean for the backend and the dashboard |
| Migration names | **Pass** | `check-migration-names.js`: 215 files, 142 grandfathered, 73 follow the timestamp rule |

## 3. Per-file inventory
Flags: **M** touches money movement, **L** ledger, **A** audit, **S** authentication/permissions, **R** reporting only. Item = work register (OW) or decision (D-MF) it closes.
### Modified source (28)
| File | What and why | Item | Flags | Tests |
|---|---|---|---|---|
| `lib/transactionAttempts.ts` | provider call only after the attempt row is durably written; a thrown insert is a definite "not sent" | OW-30, D-S1-02 | M A | `attempt-fail-closed` + `customer-error-safety` 36 (isolated, with the strict-order case), crash files |
| `lib/outwardPayments.ts` | unknown-outcome handling, bounded back-off, 30-day dormancy, evidence + different approver, operator search | OW-40 | M A S | `old-pending-withdrawal` 14, `withdrawal-crash` 10, `scheduled-airtime-crash` 9, `outward-payments` (isolated) |
| `lib/withdrawalRelease.ts` | atomic compare-and-set before a held withdrawal's debit; fee facts before debit | G-24, D-MF-12 | M L | `money-flows-http` 33, `withdrawal-controls` 3 |
| `lib/scheduledPayments.ts` | a schedule follows what the ledger proves (replay lease) | F-C1 | M | `scheduled-airtime-crash` 9 |
| `lib/payoutEngine.ts` | every record of a payout is written and checked; resume pays nobody twice | G-22, D-MF-11 | M L | `full-lifecycle-simulation`, `money-outcome` |
| `lib/groupMoneyReconciliation.ts` | group payouts and contributions judged by ledger amounts | D-MF-11 | M R | S1 `money-outcome` 26 |
| `lib/treasury.ts` | exported event sets; stable paging order (float was mis-stated across page boundaries) | found 2026-11-11 | L R | `ledger-remediation-e2e` 5, `ordered-paging` |
| `lib/payments/VFDPaymentProvider.ts`, `vfdHttpClient.ts` | sandbox-only live methods; DEV host guard; status mapping | D-MF-16 | M | `vfd-sandbox-boundaries`, `vfd-status-mapping` (isolated) |
| `routes/webhooks.ts` | evidence stored before processing; amount-mismatch deposits held, not credited; payout success/failure never overrides a status query | D-MF-08, G-17 | M L A | `money-flows-http` 33, `webhook-inbound-credit` |
| `routes/admin.ts` | mismatch deposits released only against proof; deterministic dissolve order | D-MF-15, G-26 | M S A | `admin-mismatch-release` 5, `admin-dissolve-refund` 6 |
| `routes/adminOps.ts` | unresolved-payments list, evidence, approval, history routes | OW-40 | M S A | `old-pending-withdrawal` API, `admin-routes-http` 26 |
| `routes/wallet.ts` | provider-error safety, fee facts before debit, customer-safe transaction view | D-MF-15, OW-30 | M S | `money-flows-http`, `customer-error-safety` |
| `routes/utilities.ts` | provider-error safety and error masking | OW-30 | M | `bills-journey` 46, `bills-live-journey` 15, `airtime-data-journey` 15 |
| `lib/statementData.ts` | a held deposit shows as "held for review", not failed | D-MF-15 | R | `airtime-data-journey` statements |
| `lib/opsOverview.ts`, `lib/notificationDeliveryHealth.ts` | Command Center wiring; health check reads the whole 48 h window in ordered pages | D-MF-17 | R | `ops-api` 12, `money-health-volume` 2 |
| `lib/supportAttention.ts` | pages tickets and messages, no caps, no 431 | OW-31 | R | `attention-large-population` 7 |
| `lib/scheduler.ts` | new scheduled controls (pending escalation, operating funds, mirror retry) | D-MF-05..07 | M R | `ops-money-checks` 4, `pending-escalation` |
| `lib/capitalIntelligence.ts` | accounts whose owner no longer exists are counted and skipped, not a nightly failure | found 2026-11 | R | `capitalIntelligence/*` |
| `lib/reconciliation.ts` | honours the system test-origin marker where installed (this mandate) | OW-37 | R | `test-origin-marker` 11 |
| `index.ts` | mounts the new admin routes; production refuses an open test-origin policy (this mandate) | OW-37, D-MF-25 | S | `test-origin-policy` 7 (isolated) |
| `routes/groups.ts`, `auth.ts`, `support.ts`, `notifications.ts`, `referrals.ts` | **error-text masking only**: `err.message` replaced by `safeClientMessage(...)` (no logic change) | customer error safety | S | `customer-error-safety` (in the 36 above) |
| `ops-dashboard/src/App.tsx`, `components/Layout.tsx` | routes and nav for the new pages | OW-40 | R | Edge 45 + 10 |
### New source (20)
`customerErrors`, `heldDepositReview`, `interruptedUtilityRecovery`, `mirrorControls`, `operatingFunds`, `opsDrilldown`, `opsMoneyChecks`, `pendingEscalation`, `providerStatements`, `providerWebhookEvidence`, `withdrawalControls`, `payments/vfdLive`, `vfdSandboxGuard`, `vfdStatus`, `routes/adminMoneyIntegrity` (now includes the test-origin read route), `routes/adminProviderReconciliation`, **`integrityReportShare`** (single-flight report, OW-49), **`testOriginPolicy`** (OW-37), and the dashboard pages `MoneyControlsPage` and `PaymentsAwaitingProviderPage`. Each has isolated or live tests listed in the registers; none writes money except through the existing primitives.
### Tests, migrations, scripts, docs
- **35 modified and 33 new test files/helpers.** Net +151 assertion lines.
- **Migrations:** 9 files in `supabase/migrations/` are **untracked** (20261111100000 … 20261112120000), all already applied to Chiuba-dev, with rollbacks in `supabase/proposed/`; 4 more drafts only in `supabase/proposed/` (notification priority rank, test-origin marker, each with a `.down.sql`) that are **not applied anywhere but the local disposable database (marker only)**.
- **Scripts:** `command_center_dev_check.ts` (read-only), `probe_vfd_ref.ts`, `probe_vfd_tsq.ts` (sandbox probes) are untracked.
- **Docs:** 2 modified registers, 69 untracked documents.

## 4. Test-file changes that removed an assertion line (all read)
| File | What was removed and why | Verdict |
|---|---|---|
| `mock-otp-gating` | registration route retired, so the "auto-confirm" regexes became "the route does not exist" and "account is created only after the OTP"; one `VFD_MOCK_MODE` assertion now ignores a single informational label | replaced by equivalent or stricter checks |
| `wrapper-and-capacity-hook` | `capacity_score not null` → `null`, per settled decision D-S3-05 (fewer than 3 inflows means unknown, never invented) | justified by a documented decision; not a money path |
| `decision-paths.live` | now skipped unless run on the S1 stack (failure injection must reach the app) | environment gate, passes on S1 (8/8) |
| `admin-dissolve-refund` | asserts refunds per member instead of by list position | stricter |
| `emergency-fund-debt-check` | the database now refuses an unproven disbursement, so the "orphan" fixture cannot be built; the test asserts the refusal instead | **finding F3** below |
| `device-binding`, `new-device-cap-atomic`, `request-signing` | updated to the approved 2026-11-08 policy (CHiUBA-to-CHiUBA transfers are capped; an account that never bound a device cannot move money) | stricter |
| `outward-payments`, `airtime-data-journey`, `admin-routes-http` | additions far exceed removals; `"pin"` leak regex narrowed to `"pin"\s*:` | **finding F2** below |
| `evidence-reference`, `worker-crash-recovery`, `roadmap-phase1` | mine: settle the background recompute first; bound scales with backlog; drain events; assertions unchanged | proven (30/30, 1/1, 31/31) |

## 5. Findings and required follow-ups
- **F1 (confirm before commit):** `routes/groups.ts`, `auth.ts`, `support.ts`, `notifications.ts` and `referrals.ts` belong to frozen layers (Group Savings, Security, Customer Support, Notification Inbox). The change is mechanical error-text masking (customers no longer see database or runtime internals), but the freeze policy asks for the founder's explicit authorisation per frozen area. Recorded as D-MF-30; not assumed approved.
- **F2 (reviewed, low risk):** the financial-trace test's leak regex `"pin"` became `"pin"\s*:` because 145 audit rows legitimately contain the value `"method":"pin"` (checked in the database); a real `"pin": <value>` key is still caught. A reviewer may prefer a dedicated allow-list instead.
- **F3 (coverage note):** after the EF-integrity guard, `emergency-fund-debt-check` no longer exercises reconciliation's second-line detection of an orphaned disbursement reference (the state can no longer be created). It remains for rows created before the guard; worth a unit test with a stubbed row if that code is kept.
- **F4:** nine applied migrations are untracked in git; committing them is a precondition for the migration protocol's "history and files agree".
- **F5:** two scratch `summary.txt` files and `backend/duplicate` are untracked strays (not mine); decide and delete.
- **F6:** line-ending warnings (`core.autocrlf=true`, no `.gitattributes`): commits will normalise to LF; no content change.
- **F7:** `backend/scripts/probe_vfd_*.ts` are sandbox probes that use real provider calls when run with the sandbox switch; keep them out of CI and consider not committing them.
- No defect that blocks internal closure was found by the review. The test-origin marker needs the decisions in its design paper before it can leave the local database.
