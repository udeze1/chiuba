# CHiUBA Phase 3 review package, 3 December 2026

For independent review before any implementation. Phase 3 is OPEN. Nothing here is authorised to be applied.
Files are byte-for-byte copies; the last column is the start of each SHA-256.

## Missing or incomplete (read before reviewing)
- **All nine requested diffs and the report were found.** Nothing was reconstructed.
- **P1, P2 and P3 are untested and not type-checked**, and carry no test changes.
- Patches 01-04 were verified earlier **as a set** with the seed move; none was tested alone.
- **No diff exists** for: app re-lock and resume; mandatory recovery channel; stolen-phone reset protection (report C5-C10); the permanent database form of the new-device limit; group, email-change or device-removal protection. These are design only.
- Not included: founder decision register, backup register, earlier plans, the case-evidence migration proposal (`fraud_aml_proposals/migration/`). Ask if wanted.
- `03_supporting/superseded_do_not_apply/06-...` is replaced by Step 2 and no longer applies.
- `step2-changes.diff` is **already present** in the working folder (uncommitted). The proposed diffs sit on top of it; do not apply it again.
- Probe files record simulated tests; a passing probe shows behaviour was observed, not that it is safe.
- The package contains real source code, local folder paths, the hosted development project reference and test phone numbers. No key, token or password pattern was found by the export scan, which is pattern-based, not a guarantee.

## Diff guide
Paths are relative to `C:\Users\DELL\chiuba-integration`. **None is applied.** P4 has the only destination change.

| Diff | Source file(s) | Type | Behaviour change | Dependencies and side effects |
|---|---|---|---|---|
| 01 | `backend/src/lib/productionReadinessGate.ts`; `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md` | production code; documentation | production refuses to start if `CONSENT_WITHDRAWAL_ENABLED=true` without named approval | none in development; fixes 1 failing test |
| 02 | `backend/src/index.ts` | production code | live identity mode only: a failing start-up history check logs and exits | exits directly, skipping the global handler's drain and crash record; fixes 1 |
| 03 | `backend/tests/devEdition/boot-isolation.test.ts` | test (synthetic settings) | none in product | fixes 3 |
| 04 | `backend/tests/audit/audit-unit.isolated.test.ts` | test | none in product | RL-10; fixes 2 |
| 05 | `backend/tests/security/frozen-debit-authority.isolated.test.ts`; `frozen-debit-authority-identity.live.test.ts` | tests | none in product | **only with P4**: alone it points at a file that is not there; live test never run |
| P4 (D7) | `supabase/proposed/20261126130000_frozen_debit_role_seed.sql` -> `backend/tests/fixtures/frozen_debit_role_seed.sql` | file move (a data-seed proposal becomes a test fixture) | no runtime change; the release no longer contains the seed | **needs 05**; fixes the 8th failure; D7 is deferred. The file content is in `03_supporting/current_source/` |
| P1 | `backend/src/routes/authPin.ts`; `src/lib/requestSigningPolicy.ts` | production server and app | Login PIN reset requires the bound phone's signature | server and app should ship together (the app also retries with a signature when asked); existing reset tests may need signing; does **not** stop a stolen phone |
| P2 | `backend/src/lib/rules.ts` | production (frozen Rule Engine) | while a new-phone restriction is active, the N20,000 cap counts the trailing 24 hours | database trigger unchanged, so simultaneous requests can still exceed; an honest customer who spent earlier then changes phone is blocked until it rolls off; cap tests may need updating |
| P3 | `backend/src/routes/transactionPin.ts`; `backend/src/routes/groups.ts`; new `backend/src/middleware/requireRecentPin.ts` | production server | contributions and Transaction PIN create, reset and biometric enable need a Login PIN proof under 15 minutes old | 15 minutes is **not approved**; app does not resume the interrupted action; no app re-lock; existing contribution and PIN tests may need fresh proofs; frozen Group Savings route touched |

No diff changes hosted configuration or contains a database migration.

## Match against current files (checked at export, by text comparison, without Git)
- 01-consent-switch-register.patch: backend/src/lib/productionReadinessGate.ts: 1 hunk(s) match; docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md: 2 hunk(s) match
- 02-floating-startup-promise.patch: backend/src/index.ts: 1 hunk(s) match
- 03-boot-isolation-fixture.patch: backend/tests/devEdition/boot-isolation.test.ts: 2 hunk(s) match
- 04-rl10-audit-unit.patch: backend/tests/audit/audit-unit.isolated.test.ts: 1 hunk(s) match
- 05-r01-seed-to-fixture.patch: backend/tests/security/frozen-debit-authority.isolated.test.ts: 1 hunk(s) match; backend/tests/security/frozen-debit-authority-identity.live.test.ts: 1 hunk(s) match
- P1-pin-reset-requires-device-signature.patch: backend/src/routes/authPin.ts: 1 hunk(s) match; src/lib/requestSigningPolicy.ts: 1 hunk(s) match
- P2-new-device-cap-trailing-window-app-only.patch: backend/src/lib/rules.ts: 1 hunk(s) match
- P3-recent-pin-gate-contributions-and-transaction-pin.patch: backend/src/routes/transactionPin.ts: 4 hunk(s) match; backend/src/routes/groups.ts: 2 hunk(s) match; backend/src/middleware/requireRecentPin.ts: new file, not present yet
- P4-frozen-debit-seed-move-to-fixtures.patch: supabase/proposed/20261126130000_frozen_debit_role_seed.sql -> backend/tests/fixtures/frozen_debit_role_seed.sql: source present, destination free

## Files
| In package | Original path | Bytes | SHA-256 |
|---|---|---|---|
| `01_report/CHIUBA_FRAUD_AML_PHASE_3_CONSOLIDATED_SECURITY_PLAN_41.md` | `C:\Users\DELL\chiuba\docs\CHIUBA_FRAUD_AML_PHASE_3_CONSOLIDATED_SECURITY_PLAN_41.md` | 48289 | `b38f1067312677d7` |
| `02_diffs/01-consent-switch-register.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\01-consent-switch-register.patch` | 5368 | `a5dc279c107f41bf` |
| `02_diffs/02-floating-startup-promise.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\02-floating-startup-promise.patch` | 928 | `249e653d11d3f054` |
| `02_diffs/03-boot-isolation-fixture.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\03-boot-isolation-fixture.patch` | 2067 | `b5e42b2184371302` |
| `02_diffs/04-rl10-audit-unit.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\04-rl10-audit-unit.patch` | 1761 | `420a4b7a50be7578` |
| `02_diffs/05-r01-seed-to-fixture.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\05-r01-seed-to-fixture.patch` | 2656 | `6b32a80f53a1a0c7` |
| `02_diffs/P1-pin-reset-requires-device-signature.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P1-pin-reset-requires-device-signature.patch` | 1734 | `f0f19187d8dc471a` |
| `02_diffs/P2-new-device-cap-trailing-window-app-only.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P2-new-device-cap-trailing-window-app-only.patch` | 1161 | `9c5c5a65c1428655` |
| `02_diffs/P3-recent-pin-gate-contributions-and-transaction-pin.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P3-recent-pin-gate-contributions-and-transaction-pin.patch` | 6406 | `12aae4326e3eb9a6` |
| `02_diffs/P4-frozen-debit-seed-move-to-fixtures.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\phase3_next\P4-frozen-debit-seed-move-to-fixtures.patch` | 279 | `61225efae6b44774` |
| `03_supporting/step2/step2-changes.diff` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\step2\step2-changes.diff` | 113310 | `40e76c743c5ebc65` |
| `03_supporting/reports/CHIUBA_FRAUD_AML_PHASE_3_STEP_2_REPORT.md` | `C:\Users\DELL\chiuba\docs\CHIUBA_FRAUD_AML_PHASE_3_STEP_2_REPORT.md` | 23775 | `43c914765cf4edee` |
| `03_supporting/reports/CHIUBA_FRAUD_AML_PHASE_3_FG37_FG40_REVIEW.md` | `C:\Users\DELL\chiuba\docs\CHIUBA_FRAUD_AML_PHASE_3_FG37_FG40_REVIEW.md` | 36262 | `ae341d8f9ae73c00` |
| `03_supporting/probes/probe_new_device_allowance_restart.ts.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_new_device_allowance_restart.ts.txt` | 3368 | `22cf26d4f9aae32c` |
| `03_supporting/probes/probe_pin_sequences.ts.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_pin_sequences.ts.txt` | 10068 | `3433e07305165c9b` |
| `03_supporting/probes/probe_stolen_phone_chain.ts.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_stolen_phone_chain.ts.txt` | 9036 | `ff78e017f4d9a118` |
| `03_supporting/probes/probe_transaction_pin_oracle.js.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_transaction_pin_oracle.js.txt` | 1927 | `ca803dd47d2ea05a` |
| `03_supporting/probes/probe_unlocked_session_and_pin_change.js.txt` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\probe_unlocked_session_and_pin_change.js.txt` | 3428 | `7b5dafd67f6cbb0b` |
| `03_supporting/superseded_do_not_apply/06-fg33-password-signin.patch` | `C:\Users\DELL\chiuba\docs\fraud_aml_proposals\patches\06-fg33-password-signin.patch` | 1088 | `ec3d720b279a1e2a` |
| `03_supporting/current_source/backend/src/lib/productionReadinessGate.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\productionReadinessGate.ts` | 17324 | `96e0c756da27a68d` |
| `03_supporting/current_source/docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md` | `C:\Users\DELL\chiuba-integration\docs\launch\CHIUBA_LAUNCH_TRIGGER_REGISTER.md` | 134428 | `888b94cd67e62e0d` |
| `03_supporting/current_source/backend/src/index.ts` | `C:\Users\DELL\chiuba-integration\backend\src\index.ts` | 69443 | `6f9fa43ffca666c9` |
| `03_supporting/current_source/backend/tests/devEdition/boot-isolation.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\devEdition\boot-isolation.test.ts` | 3612 | `a1f46dfd82c804df` |
| `03_supporting/current_source/backend/tests/audit/audit-unit.isolated.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\audit\audit-unit.isolated.test.ts` | 12595 | `bf68d152ef10ac20` |
| `03_supporting/current_source/backend/tests/security/frozen-debit-authority.isolated.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\security\frozen-debit-authority.isolated.test.ts` | 10364 | `3a48dbcb570ea0e9` |
| `03_supporting/current_source/backend/tests/security/frozen-debit-authority-identity.live.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\security\frozen-debit-authority-identity.live.test.ts` | 20854 | `0c7d772a1dc6d3cc` |
| `03_supporting/current_source/backend/tests/security/r01-release-exclusions.isolated.test.ts` | `C:\Users\DELL\chiuba-integration\backend\tests\security\r01-release-exclusions.isolated.test.ts` | 2017 | `b48f3e9371370f13` |
| `03_supporting/current_source/supabase/proposed/20261126130000_frozen_debit_role_seed.sql` | `C:\Users\DELL\chiuba-integration\supabase\proposed\20261126130000_frozen_debit_role_seed.sql` | 746 | `80602ecefd9dace9` |
| `03_supporting/current_source/backend/src/lib/frozenDebitAuthority.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\frozenDebitAuthority.ts` | 8767 | `145cdabf4d2d91ab` |
| `03_supporting/current_source/backend/src/routes/authPin.ts` | `C:\Users\DELL\chiuba-integration\backend\src\routes\authPin.ts` | 19258 | `daedeb8e7b5f4a66` |
| `03_supporting/current_source/src/lib/requestSigningPolicy.ts` | `C:\Users\DELL\chiuba-integration\src\lib\requestSigningPolicy.ts` | 1332 | `1e0f1f89c9221f77` |
| `03_supporting/current_source/src/lib/apiClient.ts` | `C:\Users\DELL\chiuba-integration\src\lib\apiClient.ts` | 6059 | `cfcd28a2ce935db7` |
| `03_supporting/current_source/backend/src/lib/rules.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\rules.ts` | 63574 | `0f063acab2c4495e` |
| `03_supporting/current_source/backend/src/lib/deviceBinding.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\deviceBinding.ts` | 21309 | `ce136aceac444b0a` |
| `03_supporting/current_source/backend/src/routes/transactionPin.ts` | `C:\Users\DELL\chiuba-integration\backend\src\routes\transactionPin.ts` | 19270 | `53df56a80f7ec0c4` |
| `03_supporting/current_source/backend/src/routes/groups.ts` | `C:\Users\DELL\chiuba-integration\backend\src\routes\groups.ts` | 147246 | `97a73bfe9a7b93be` |
| `03_supporting/current_source/backend/src/lib/pinService.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\pinService.ts` | 13133 | `6ee4715090be2ee5` |
| `03_supporting/current_source/backend/src/lib/accountRecovery.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\accountRecovery.ts` | 6978 | `5e0a905e29c54555` |
| `03_supporting/current_source/backend/src/lib/recoveryPolicy.ts` | `C:\Users\DELL\chiuba-integration\backend\src\lib\recoveryPolicy.ts` | 9732 | `42bac5fca71e229c` |
| `03_supporting/current_source/backend/src/middleware/requirePinVerified.ts` | `C:\Users\DELL\chiuba-integration\backend\src\middleware\requirePinVerified.ts` | 1839 | `40acbccbadc6bf8f` |
| `03_supporting/current_source/backend/src/middleware/requireBoundDevice.ts` | `C:\Users\DELL\chiuba-integration\backend\src\middleware\requireBoundDevice.ts` | 2272 | `17bc58f6666fc51e` |
| `03_supporting/current_source/backend/src/middleware/requireDeviceSignature.ts` | `C:\Users\DELL\chiuba-integration\backend\src\middleware\requireDeviceSignature.ts` | 3213 | `80f9ce3f62da815c` |
| `03_supporting/current_source/supabase/migrations/20261004120000_device_binding.sql` | `C:\Users\DELL\chiuba-integration\supabase\migrations\20261004120000_device_binding.sql` | 7529 | `ce370edb287a38bb` |
| `03_supporting/current_source/supabase/migrations/20261108120000_new_device_cap_internal_transfers.sql` | `C:\Users\DELL\chiuba-integration\supabase\migrations\20261108120000_new_device_cap_internal_transfers.sql` | 2883 | `ab2b532d6a4240c3` |
