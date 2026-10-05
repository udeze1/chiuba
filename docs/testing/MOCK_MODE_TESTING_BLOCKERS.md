# Mock-Mode & Sandbox Testing Blockers — Master Checklist

**Purpose.** A living record of everything that currently prevents CHiUBA from being tested the way it will actually behave in production — because mock mode hides it, the sandbox can't produce it, test fixtures don't set it up correctly, or the tooling available can't safely inject it. This is **not** a defect list. A blocker here means "we don't yet have evidence either way," not "this is broken." Nothing in this file should be read as a confirmed product issue unless its own entry says so explicitly.

**Rule for every entry:** record what can't be tested, why, which test category it affects, what would be needed to actually test it, whether production code must stay untouched to investigate it further, what to test once that capability exists, and current status. Update statuses in place as capabilities become available — don't delete rows, this is the historical record of what was unverified and when it got resolved.

---

## 1. VFD provider failure simulation

**What cannot currently be tested:** a VFD API call failing, timing out, or returning a non-success/pending status.

**Exact test names and real output (verbatim, from `backend/scripts/verify_group2_reliability_suite.ts`):**

- **`17b: external-provider (VFD) retry/failure simulation`**
  - `initial`: "VFD_MOCK_MODE=true (confirmed, unchanged)"
  - `action`: "inspected VFDPaymentProvider.ts source"
  - `condition`: "attempted to find a way to simulate a provider failure/timeout without code changes"
  - `response`: "confirmed: every mock-mode method (transfer/deposit/nameEnquiry/etc.) returns a synthetic SUCCESS after a fixed delay — there is no configuration path to make mock mode return a failure, pending, or timeout state"
  - `finalCheck`: "cannot safely or realistically trigger this without modifying VFDPaymentProvider.ts, which is explicitly off-limits"
  - `verdict`: BLOCKED

- **`19b: real VFD-side timeout/uncertainty (provider never confirms)`**
  - `condition`: "same constraint as 17b — mock mode cannot represent this state"
  - `finalCheck`: "cannot be realistically triggered without modifying VFDPaymentProvider.ts"
  - `verdict`: BLOCKED

**Why:** `VFDPaymentProvider.ts`'s mock-mode implementation (`VFD_MOCK_MODE=true`) always returns a synthetic success after a fixed artificial delay, for every method (deposit, transfer, airtime, data, bill). There is no configuration flag or parameter that makes any mock method return a failure, a timeout, or a pending state — confirmed directly by reading the source, not inferred.

**What remains unverified as a result:** whether CHiUBA's retry logic, reconciliation, and manual-review escalation behave correctly when VFD itself fails, times out, or leaves a transaction's outcome genuinely uncertain (the "sent a request, got no definitive answer" case) — as opposed to the client-side timeout-then-retry scenario (test 19a), which *was* fully verified and passes, since that's an internal CHiUBA concern independent of VFD's own behavior.

**Which test/category it affects:** Group 2 tests 17 (retry behaviour) and 19 (timeout/network failures), specifically the "external provider" half of each — the internal/client-side halves (17a, 19a) are fully verified and pass. Will also affect any future test of withdrawal manual-review flows, deposit failure notifications, or provider-settlement reconciliation under real failure conditions.

**What environment/capability is required:** either (a) real VFD sandbox credentials with the ability to deliberately trigger a real failure (e.g. an invalid destination, a declined transfer) through the real API, or (b) a mock-mode failure-injection parameter added to `VFDPaymentProvider.ts` itself (a code change, requires explicit approval since that file is treated with the same care as frozen financial code).

**Appropriate future solution:** add an opt-in failure-injection mode to `VFDPaymentProvider.ts`'s mock methods (e.g. an env var or parameter selecting a forced failure/pending/timeout response per call), gated so it can never activate outside test runs, OR exercise these two cases against real VFD DEV sandbox credentials once that integration pass is authorized (see blocker #9). Either path requires its own explicit approval and impact analysis before implementation, per standing policy — not undertaken here.

**Must production code remain untouched:** Yes, for now — explicitly instructed across both Group 1 and Group 2 testing phases, and reconfirmed by this documentation-only pass.

**What to test later:** a real transfer to an invalid/closed destination account, a real insufficient-float decline, a real timeout under network conditions, and confirm CHiUBA's retry/reconciliation/manual-review logic all behave correctly against genuine failure responses, not just synthetic success.

**Status:** OPEN — confirmed blocker, not a defect. Found 2026-10-02 during Group 2 testing; test names/evidence verified and reconfirmed unchanged on 2026-10-03 (same two tests, same BLOCKED verdict, same underlying cause) after the Emergency Fund reliability fix — this blocker is independent of that fix and was not affected or reopened by it.

---

## 2. VFD outward (payout) webhook — unconfirmed

**What cannot currently be tested:** whether `payout.success`/`payout.failed` webhooks ever actually fire from VFD's real sandbox, under what conditions, or to what URL.

**Why:** a real intra-bank sandbox transfer was triggered and resolved synchronously (final status returned in the same API call) — no webhook arrived, and the tunnel/receiver were independently confirmed healthy throughout, ruling out an infrastructure problem. The two live possibilities (intra-bank transfers never trigger this webhook at all since there's nothing async to report; or a separate, not-yet-located VFD dashboard registration is needed for payout webhooks specifically) were not yet distinguished.

**Which test/category it affects:** any future reliability testing of outbound transfer confirmation, and the Group 2 finding that `VFDPaymentProvider.ts`'s webhook-handling only has the inward-credit shape verified live (see `docs/archive/BACKEND_REVIEW_GROUP1_INTELLIGENCE_LAYER_RELIABILITY.md` for that fix).

**What environment/capability is required:** either a real inter-bank (not intra-bank) sandbox transfer attempt, which is more likely to be genuinely asynchronous, or a direct answer from VFD support on when this webhook type fires.

**Must production code remain untouched:** Yes.

**What to test later:** replay the real captured payout webhook payload (once obtained) through `VFDPaymentProvider.ts`'s `parseWebhookEvent()`, the same way the inward-credit fix was verified against real captured data.

**Status:** OPEN — deliberately paused by explicit user decision 2026-10-02, to be revisited later.

---

## 3. `trust_engine` fixture/seeding requirement

**What cannot currently be tested:** any flow that depends on `enforceRules()`'s trust-gated actions (e.g. `group_create`) for a freshly-created test user, without extra manual setup.

**Why:** `tests/helpers/testUser.ts`'s `createTestUser()` does not seed a `trust_engine` row. A brand-new test user has zero trust history and is correctly blocked by the real trust gate (`MIN_SCORE_GROUP_CREATE`) — which is itself correct, intended behavior, not a bug — but it means every test involving group creation needs a manual `trust_engine` seed step first, or it is blocked by the real gate before the actual test scenario is ever reached.

**Which test/category it affects:** Group 1's group-fixture setup, Group 2's concurrency/authorization tests that needed a real active group, and will affect all upcoming Group-Savings/Emergency-Fund testing.

**What environment/capability is required:** none externally — this is a test-helper gap, fixable by adding an optional trust-seeding parameter to `createTestUser()` or a shared test helper, but that is itself a code change to test infrastructure (not production code) and hasn't been requested/approved yet.

**Must production code remain untouched:** N/A — this would be a test-helper change, not production code, if ever addressed.

**Status:** OPEN — known, worked around manually each time so far. Found originally during Group 1, reconfirmed during Group 2.

---

## 4. Live background scheduler running during isolated tests

**What cannot currently be tested in isolation:** whether a test's assertions could ever be affected by CHiUBA's real 44-job scheduler (event processing every second, notification dispatch every minute, and others) running concurrently in the same process during a test run.

**Why:** booting the real Express app for route-level testing (as Group 2 did for authorization testing) necessarily boots the real scheduler too — there's no current flag to run the app without it. No interference was observed in Group 2's specific assertions, but this hasn't been stress-tested for a longer-running or more timing-sensitive test suite.

**Which test/category it affects:** any future route-level test that boots the real app and runs for more than a few seconds, or that asserts on exact timing/exact row counts shortly after an action.

**What environment/capability is required:** a test-mode flag to boot the real app without the scheduler, if this ever proves to actually cause flakiness (not yet observed).

**Must production code remain untouched:** Yes — this would need a non-invasive opt-out flag, not a behavior change, if ever pursued.

**Status:** OPEN — theoretical risk, not yet observed to cause an actual problem. Found during Group 2.

---

## 5. No direct SQL/schema introspection available

**What cannot currently be tested or verified directly:** real Postgres constraint definitions, index shapes, or other schema-level facts, without inferring them from application-level error messages or empirical probing.

**Why:** no `exec_sql`-style RPC is exposed on the Supabase project (confirmed by direct attempt during the Trust Engine concurrency investigation), and there are no tracked SQL migration files covering large parts of the schema's history (see item 6 below) to read instead.

**Which test/category it affects:** any investigation needing to confirm a real DB constraint's exact shape before relying on it (this is how the Trust Engine's residual idempotency-key gap was found — inferred from a live error message, not read directly from schema).

**What environment/capability is required:** either a safe, narrowly-scoped read-only SQL execution RPC, or direct Postgres connection credentials (a `DATABASE_URL`) for read-only introspection.

**Must production code remain untouched:** Yes — this is a tooling/visibility gap, not something requiring a code change either way.

**Status:** OPEN — worked around successfully so far via careful empirical testing and duplicate-data scans before every schema change, but remains a standing limitation.

---

## 6. Supabase migration-tracking backlog

**What cannot currently be done safely:** running `supabase db push` to apply a new migration through the normal CLI flow.

**Why:** 49 pre-existing migration files (dating back to at least July 2026) use a letter-suffixed naming convention (`20260930b_...`, `20260930c_...`, etc.) that the current CLI version refuses to parse as valid migration timestamps, and the remote migration-history table has drifted out of sync with what the CLI can enumerate locally. This is a pre-existing condition, not something introduced by any work this session.

**Which test/category it affects:** nothing about test correctness directly, but it affects how any future real schema change (new constraints, new tables) gets applied — the safe path found and used this session was writing a correctly-named migration file for the repo's own record, then applying its SQL manually via the Supabase Dashboard's SQL Editor rather than `db push`.

**What environment/capability is required:** a dedicated migration-history repair pass (`supabase migration repair`), which is a significant, separate piece of work requiring its own careful audit — explicitly not something to fix as a side effect of an unrelated change.

**Must production code remain untouched:** N/A — this is purely a tooling/ops concern.

**Resolution (2026-10-03):** investigated directly to answer the question "are these 49 migrations' SQL actually live on the database, or is the schema genuinely missing something?" `supabase db push --dry-run` confirmed the exact 49 skipped files; `supabase migration repair`'s own suggestion revealed the remote migration-history table already has tracking rows for 44 of them, leaving only the 5 newest (`20260930b` through `20260930f`) genuinely untracked on the remote side too.

Read all 49 files in full and extracted every independently checkable real-world claim (enum values, tables, columns, seeded rows, functions, RLS enablement) — 68 checks total. Built a one-off empirical verification script (`backend/scripts/verify_49_untracked_migrations.ts`, since deleted — a resolved one-time investigation, not a reusable regression test) using the same forced-error/direct-query technique used elsewhere in this project (no raw SQL execution RPC exists, per blocker #5), and ran it against the real dev Supabase instance.

**Result: 67/68 checks LIVE, 0 MISSING, 1 INCONCLUSIVE.** Every checkable schema object and seeded value across all 49 files — including all 5 of the remote-untracked AI Operational Layer migrations — is genuinely present and correct in the live database. The only INCONCLUSIVE items were the 3 RLS-enablement migrations, which can't be verified directly without raw `pg_class.relrowsecurity` access; these have strong corroborating evidence instead (CLAUDE.md's own frozen-baseline record of Layer 18's security architecture, plus an independently documented 2026-08-13 RLS re-verification pass).

**Conclusion: this is confirmed to be purely a CLI/tooling migration-tracking problem, not a missing-schema problem.** The live database schema is not missing anything from these 49 files. The repair work needed is bookkeeping (reconciling the local migration-file list and the remote `supabase_migrations.schema_migrations` table so `supabase db push` stops skipping them), not a re-application of any SQL.

**Status:** RESOLVED (schema-completeness question) / OPEN (tooling repair still not done — `supabase migration repair` remains a dedicated, separate piece of work, not something to fix as a side effect of an unrelated change). Until that repair happens, the workaround stands: apply any new schema change via a correctly-named migration file for the repo's record, then apply its SQL manually via the Supabase Dashboard SQL Editor.

---

## 7. No failure-injection point for mid-transaction Postgres failures

**What cannot currently be tested:** a genuine Postgres-level failure occurring partway through a multi-step atomic RPC (e.g. a connection drop between two writes inside `process_wallet_transfer`), as opposed to an application-level rejection (bad input) that prevents the RPC from being called at all.

**Why:** the only way to make an atomic RPC fail partway through, without modifying production code, is to supply genuinely invalid data that the RPC itself rejects (which Group 2 did successfully, and confirmed zero partial ledger state) — a true infrastructure-level failure (killing the DB connection mid-statement) isn't something the current sandbox/tooling can safely or deterministically trigger from outside.

**Which test/category it affects:** Group 2 test 23 (transaction rollback) — the tested scenario (invalid input causing an RPC to throw) is real and valuable, but doesn't cover the narrower "infrastructure dies mid-write" case, which Postgres's own transactional guarantees are relied upon (not independently re-verified here) to handle correctly.

**What environment/capability is required:** a controlled test environment where the database connection itself can be deliberately severed at a precise point — not safely available against a shared dev Supabase instance.

**Must production code remain untouched:** Yes.

**Status:** OPEN — the tested proxy (invalid-input-triggered RPC failure) is real evidence but narrower in scope than true infrastructure failure; noted as a gap, not escalated into a defect.

---

## 8. Webhook testing infrastructure instability (test tooling only)

**What cannot currently be relied upon:** the free `cloudflared` quick-tunnel used to expose the standalone webhook test receiver to the public internet for VFD sandbox testing.

**Why:** this tunnel type is explicitly documented by Cloudflare as having no uptime guarantee, and was observed to silently degrade into a connection-failure loop multiple times this session (confirmed via its own logs: `failed to run the datagram handler`, repeated reconnect retries) — requiring manual detection and restart each time, which also changes the public URL and requires re-registering it with VFD.

**Which test/category it affects:** any future real VFD webhook capture test (inward or outward).

**What environment/capability is required:** nothing for correctness — this is purely a property of the free testing tool, not of CHiUBA's real architecture. A real deployed backend with a permanent domain (the actual production target) would not have this problem at all, since it wouldn't need a tunnel.

**Must production code remain untouched:** N/A — this never touches production code.

**Status:** OPEN as a recurring testing-session annoyance; explicitly confirmed NOT a concern for live/production behavior (see conversation record 2026-10-02).

---

## 9. `VFDPaymentProvider.ts` not wired to any real flow yet

**What cannot currently be tested:** any end-to-end real-money-shaped flow through CHiUBA's actual user-facing routes (deposit, transfer, airtime, data, bill) against the real VFD sandbox.

**Why:** explicit, standing product decision (2026-10-02) — `VFD_MOCK_MODE` stays `true` and `VFDPaymentProvider.ts`'s other methods stay disconnected from the now-proven sandbox knowledge until a deliberate future integration pass, which will include a full live-simulation retest before going live. See `project_payment_provider.md` memory.

**Which test/category it affects:** everything about real provider behavior beyond the three webhook-parsing bugs already fixed and verified against real captured data.

**What environment/capability is required:** the deliberate future wiring pass itself, explicitly not started yet.

**Must production code remain untouched:** Yes, by explicit instruction, until that pass is explicitly authorized.

**What to test later:** full real deposit/transfer/airtime/data/bill flows against real VFD sandbox calls, end-to-end, as if live, before flipping `VFD_MOCK_MODE` off.

**Status:** OPEN — deliberately deferred, not a defect, not an oversight.

---

## 10. Orphaned real scheduler process mutates sandbox data unsupervised, long after a test script ends

**What cannot currently be trusted:** sandbox data state between the moment a route-level test script's own logic finishes (or is killed) and whenever its booted Express server process is actually terminated.

**Why, with real evidence:** during Group-Savings/Emergency-Fund route-level testing (2026-10-03), a test script that boots the real app (`require("../src/index")`, the same pattern Group 2 established) was killed by the harness due to unrelated system memory pressure. Its underlying Express server (with the real 44-job scheduler running inside it, per blocker #4) kept running as an orphaned process on its port for over 90 minutes afterward, undetected, until manually found and killed. Real evidence it kept mutating real sandbox data autonomously in that window: a second, unexplained-at-the-time "Emergency Fund cover" ledger movement (₦600, EF→pool) landed on a test group at `2026-10-03T04:17:02`, ~90 minutes after the test's own last real action at `02:42:38` — with no corresponding debt-state change, no completed payout, and the affected cycle left permanently stuck in `collecting` status. This specific anomaly is documented separately as a confirmed, unresolved finding in the Group Savings/Emergency Fund test report (not yet explained as either a real scheduler defect or a test-fixture artifact) — this entry is about the **general testing-hygiene hazard**, independent of whichever explanation that specific anomaly turns out to have.

**Which test/category it affects:** any future route-level test that boots the real app — the "live scheduler running during tests" risk from blocker #4 is now confirmed to have real, lasting, autonomous side effects when the test process outlives its intended lifetime, not just a timing-overlap risk during the test itself.

**What environment/capability is required:** a disciplined process-cleanup step after every route-level test run (verify the port is actually free, not just that the script exited), and/or a test-mode flag to boot the real app without the scheduler for tests that don't need it.

**Must production code remain untouched:** Yes — this is a testing-process discipline gap, not something requiring a product code change.

**What to test later:** re-run the same Emergency Fund lifecycle scenario end-to-end with the real missed-contribution detection pipeline (not a manual DB status flip) to see whether the same stalled-payout/second-disbursement pattern reproduces naturally, which would distinguish "real scheduler gap" from "artifact of an artificially-constructed test state."

**Status:** OPEN — confirmed real, high priority given it affects the Emergency Fund Debt / payout engine (the most heavily frozen subsystem in the codebase). Found 2026-10-03.

---

## 11. Accumulated real test-data volume makes comprehensive reconciliation/dress-rehearsal tests time out

**What cannot currently be tested to completion:** `tests/groupSavings/full-lifecycle-simulation.test.ts` (the full 10-member, 10-cycle production dress rehearsal, including its final comprehensive reconciliation/analytics pass) — confirmed hitting its own explicit 60-minute (`3_600_000`ms) test timeout on 2026-10-03, after the Emergency Fund reliability fix (Bugs A/B/C) was implemented.

**Why, with real evidence:** this session's extensive testing (Group 1, Group 2, VFD webhook work, and the Emergency Fund investigation/fix/verification) has accumulated **13,845 real `transactions` rows, 16,514 real `ledger_entries` rows, and 8,372 real `accounts` rows** in the shared dev database — confirmed by direct count at the time of the timeout. The test's own log shows the actual 10-cycle simulation (member contributions, defaults, EF cover, repayment, removal, leadership transfer — i.e. everything Bugs A/B/C's fix actually touches) completed normally, with real progress logged throughout (member counts correctly decreasing cycle-by-cycle, consistent with the expected rotation). The entire remaining 45+ minutes of runtime occurred **after** that simulation finished, during the test's final comprehensive reconciliation/analytics sweep — a phase that doesn't execute any of the fixed code at all. CPU-time measurements taken repeatedly during the stall (`wmic process ... get UserModeTime`, checked at multiple points) confirmed the process was genuinely, continuously computing throughout — not frozen, not deadlocked.

**Conclusion, stated plainly:** this is assessed as a confirmed environmental/data-volume characteristic, not a regression introduced by the Emergency Fund fix. The evidence (simulation-phase completion before the slow part begins, CPU activity confirmed throughout, and the sheer real row counts involved) supports this reading, but this has **not been definitively proven** by isolating the reconciliation step's own internal timing — that would require either instrumenting the reconciliation pipeline directly or a clean environment to compare against, neither of which was done here.

**Which test/category it affects:** `full-lifecycle-simulation.test.ts` specifically; likely any future test that invokes a comprehensive reconciliation/analytics sweep against the full, unfiltered real dataset.

**What environment/capability is required:** a dedicated test-data archival pass (distinct from the groups/events cleanups already performed this session) — out of scope to perform unilaterally given the volume and the fact `transactions`/`ledger_entries` cannot be deleted (RLS-blocked by design, per CLAUDE.md §14's immutability requirement) — any real remedy here would need to be a reconciliation-side test-data exclusion filter (the same pattern CLAUDE.md already records being added once for a similar reason) or a raised test timeout, not a data change.

**Must production code remain untouched:** Yes — no production code was changed to work around this; the test was left as-is and reported as timed out.

**What to test later:** re-run this exact test in isolation once either (a) a reconciliation-side test-data exclusion filter exists, or (b) a clean/lower-volume environment is available, to get a definitive pass/fail within budget, and to confirm the "simulation phase is fine, reconciliation phase is just slow" read holds up when properly isolated.

**Status:** OPEN — test timed out 2026-10-03, assessed as environmental with reasonable supporting evidence, not confirmed as a product defect, not proven innocent beyond doubt either. Bugs A/B/C's own correctness is independently confirmed via a dedicated 6-scenario script, the original 19/19 suite, and 2 of the 3 additional Group Savings files — all passing cleanly — so this specific file's inconclusive result does not stand alone as the only evidence for or against the fix.

---

## 12. Physical-device verification of CHiUBA device binding has not been done

**Not a VFD/mock blocker.** This entry is unrelated to `VFD_MOCK_MODE`, payment providers, or blockers #1-#11 above (all preserved unchanged). It records what the automated device-binding suite (`backend/tests/security/device-binding.test.ts`, 29 tests against real Supabase) structurally **cannot** show, because it simulates a phone as a bare P-256 private key in Node. It is also tracked separately from the eight device-binding code fixes (daily-limit type mismatch, atomic cap, mock OTP lockdown, Android reinstall, key protection, per-request signing, session-token restore, end-to-end tests), which are code work, not device testing.

**What cannot currently be verified:** that the device credential behaves on real iOS and Android hardware as the implementation (`docs/CBN_DEVICE_BINDING_IMPLEMENTATION.md`) assumes.

**Specific unverified behaviours (nothing below has been tested on a physical phone; none may be reported as passing until it is):**

1. **iOS Keychain after delete + reinstall.** Assumed from platform documentation: a `expo-secure-store` item written with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` survives deleting and reinstalling the app on the same iPhone, so the reinstalled app presents the same device key and is recognised as the already-bound device (no OTP, no ₦20,000 cap). Unverified: whether this holds for the exact Expo/SecureStore version in `package.json`, for Expo Go vs a dev client vs a standalone build (the bundle identifier differs between them, and Keychain access is scoped per app), and after an OS update or device restore.
2. **Android delete + reinstall.** Assumed: the key is erased with the app, so the reinstalled app generates a new key, is treated as a new device, and is put through OTP plus the 24-hour cap. Unverified: whether any Android configuration (Auto Backup, Keystore behaviour on specific OEMs) ever restores the key or leaves it behind, and what the user actually sees at each step.
3. **Device-key persistence.** Unverified on hardware: that the key is stable across normal app restarts, force-quits, OS upgrades and reboots; that it is created exactly once (not regenerated on a failed read, which would silently make the phone look "new"); and how the app behaves when the secure store is unavailable (locked device, biometric changes, corrupted keystore).
4. **Session restoration.** Unverified: what happens to the stored access/refresh tokens and PIN hash across reinstall and backup/restore. Specifically whether an iCloud/iTunes backup restored onto a different phone carries a live session (session secrets are now stored device-only through `secureItems.ts`, with a safe migration for existing installs, so the expectation is that a restored phone has no session; unverified on a device, and backups made before the upgrade may still hold old tokens), and how `LoginScreen` → `ensureDeviceBound()` behaves for a restored session with no matching key (expected: `NEW_DEVICE_VERIFICATION_REQUIRED`, sign-out, OTP flow).
5. **End-to-end user experience** of the new-device alert, the signed-out old phone, and the blocked-money messaging on a real network.

**What is already covered by automation (and so is not the blocker):** proof cryptography with the real client signing code against the server verifier, atomic server-side activation and unbinding, session revocation, the money-route gate with per-request device signing and replay protection, the ₦20,000 cap logic (including under concurrency), device-only session-storage logic against a faithful fake of `expo-secure-store`, the dev-only mock OTP gate, and the real OTP and device flows end to end over HTTP. None of that exercises real iOS/Android secure-storage behaviour.

**What environment/capability is required:** at least one physical iPhone and one physical Android phone, a build that matches what will ship (a development client or standalone build, not only Expo Go, since SecureStore/Keychain behaviour is per app identity), and the ability to inspect the dev database's `devices`/`sessions` rows during each step.

**Must production code remain untouched while testing:** observation only; any fix found is separate approved work.

**What to test later:** (a) iPhone: bind, delete app, reinstall, unlock: confirm same device, no OTP, no cap. (b) iPhone: restore a backup to a second phone: confirm no independent money authorization. (c) Android: bind, delete app, reinstall, sign in: confirm new device, OTP, cap applies. (d) Both: kill/restart, reboot, OS update, and secure-store-unavailable cases: confirm the key is not silently regenerated. (e) Two phones, one account: confirm the first phone is signed out and refused for money movement after the second activates.

**Status:** OPEN, not tested. No physical-device test has been run; the iOS Keychain and Android behaviours above are documented platform expectations only. Recorded 2026-10-04.

---

## Index of entries

| # | Blocker | Status |
|---|---|---|
| 1 | VFD provider failure/timeout simulation | OPEN |
| 2 | VFD outward (payout) webhook unconfirmed | OPEN — paused |
| 3 | `trust_engine` fixture/seeding requirement | OPEN |
| 4 | Live scheduler during isolated tests | OPEN — confirmed real (see #10) |
| 5 | No direct SQL/schema introspection | OPEN |
| 6 | Supabase migration-tracking backlog | OPEN — pre-existing |
| 7 | No mid-transaction Postgres failure injection | OPEN |
| 8 | Webhook test tunnel instability | OPEN — tooling only |
| 9 | `VFDPaymentProvider.ts` not wired to real flows | OPEN — deliberate |
| 10 | Orphaned scheduler mutates sandbox data unsupervised | OPEN — high priority |
| 11 | Accumulated test-data volume times out full-lifecycle-simulation | OPEN — inconclusive, not proven a regression |
| 12 | Physical-device verification of device binding (iOS Keychain/Android reinstall, key persistence, session restore) | OPEN — not tested; not a VFD blocker |
