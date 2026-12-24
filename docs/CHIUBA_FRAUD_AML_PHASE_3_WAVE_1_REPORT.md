# CHiUBA: Fraud and AML Phase 3, Baseline and Wave 1

7 December 2026. Local work in `chiuba-integration` (head `ebb2a78`, uncommitted). No Git state change, migration, hosted or provider call, or deployment. Phase 3 is **OPEN**; nothing is closed.

## Baseline (before wave 1)
Integration: 107 uncommitted entries (64 modified, 43 untracked), unchanged since 3 December; the 25 exported source files were byte-identical and the Step 2 diff reverse-applied. Main checkout: `8447394`, `expo-sdk-57-upgrade`, 1,323 status entries, not touched except documentation and `CLAUDE.md`. Another session (`chiuba-73`) appended to the register and ledger on 7 December; it changed no integration file.

## Preservation
Done: SRC-2026-12-07-01 (see `BACKUP_REGISTER.md`). Source only, not a database backup. Taken before wave 1, so wave 1 is not in it. Cloud upload not confirmed.

## Documentation
`CLAUDE.md` section 10 now holds the architecture principle (main checkout copy; the integration copy is older and was not edited). Register: mandatory recovery-channel policy and the 4 December directive recorded.

## Wave 1 changes (diff: `fraud_aml_proposals/wave1/wave1-changes.diff`)

| Item | Change |
|---|---|
| Patch 01 | consent switch added to the production gate; register row with all four cells; refusal test |
| Patch 02, corrected | a failing live-identity start-up check now logs and goes through `lifecycle.beginShutdown` (crash record, drain, exit 1); source-guard test |
| Patch 03 | boot-test settings; refusal assertions unchanged |
| Patch 04, hardened | audit stand-in refuses what the database function refuses |
| P1 | Login PIN reset requires the bound phone's signature, server and app; tests for unsigned, wrong key, replay and app signing. **Stops a stolen session token, not a stolen phone** |
| Patch 05, P4 | not applied (D7 deferred) |

## Tests (`npx vitest run --maxWorkers=1 <paths>`)

| Batch | Paths | Result |
|---|---|---|
| Patches | `tests/launch tests/reliability tests/devEdition tests/audit tests/auth/consent-withdrawal-route tests/security/r01-activation-switches` | 318 passed |
| PIN | `tests/security/fg39-transaction-pin-privacy tests/auth/pin- tests/auth/transaction tests/security/pin-takeover-chain tests/security/transaction-auth` | 135 passed |
| Device | `tests/security/first-device-binding tests/auth/onboarding tests/auth/device tests/security/device tests/auth/pin-protection tests/auth/phone-change tests/security/new-device` | 236 passed |
| Recovery | recovery policy, admin review, lost number, notifications | 101 passed |
| D7 | `tests/security/r01-release-exclusions tests/security/frozen-debit-authority` | 1 expected failure (seed present) |

Backend type check passed. Not run: full isolated suite (due at a release gate), 141 live files, app type check, dashboard build, device, SMS, hosted. The live-identity start-up path has a source guard, not an executed test.

## Waiting for the founder
P3 time window. P2 Rule Engine approval. FG-36, FG-39 and the two limits: keep, modify or revert. D7.
