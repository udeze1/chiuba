# KYC Stage 2 — FI-026 evidence: identity events and referral integrity (2026-11-30)

## 1. Lifecycle as found
`emitEvent` (`lib/events.ts`, unchanged) is idempotent only when a `transactionId` is passed; the identity events pass none, so a retry could emit them repeatedly (data check: 0 users with duplicate `identity_verification_completed` today, so no historical damage). After the old unchecked tier write the route emitted `identity_verification_completed` and started `creditReferralRewardIfEligible(userId, "kyc_verified")` even when the write had failed. The reward payment itself is atomic and keyed per referral (`atomicKeys.referralReward(referral.id)`, `postOperatingCreditResilient`; `referral-reward-atomic.isolated.test.ts` 4/4 passes), so a payment could not double; the exposure was reward-after-failed-write and event duplicates.

## 2. Controls now in code
| Control | Where | Behaviour |
|---|---|---|
| Event once per customer | `emitEventOnce(userId, eventType, ...)` in `lib/kycDecision.ts` (`events.ts` untouched) | looks up an existing event of that type for the customer; emits only if none; a failed lookup emits nothing and raises the alert line |
| `kyc_submitted` once | `verify-identity` | emitted once per customer |
| `identity_verification_completed` only on a recorded decision | `verify-identity` | emitted only when the decision CHANGED state (`decision.changed`), after the decision succeeded; never after an error, a divergence or a sanctions hold |
| Reward only on a NEW completed event | same | `creditReferralRewardIfEligible("kyc_verified")` runs only when this call emitted the event; its own deterministic claim still protects the payment |
| Crash-gap repair | early exit of `verify-identity` | if the decision committed but the process stopped before the event, the next request finds the step complete, emits the missing event once and starts the reward once; further requests do nothing |
| Policy untouched | `referral_reward_policies` | the active policy trigger is `first_contribution` (verified in the database); the `kyc_verified` path is a no-op today; nothing activates it |
| Reward cannot follow an unsuccessful onboarding | all of the above | proven at route level (tests below) |

## 3. Route-level test evidence (isolated, stub database that mirrors the function's contract)
`tests/auth/onboarding-state.isolated.test.ts` (42 tests: 31 existing, adapted fake, plus 11 new): success emits each identity event once and one reward trigger; repeating the step emits nothing and rewards nothing; failed decision: no completed event, no reward, tier not granted, retry completes once; divergence: no event, no reward; sanctions hold: none; evidence failure: no decision; crash gap: exactly one event and one reward across repeated calls; fallback success and failure; non-uuid org id; two simultaneous requests: one tier grant, one event, one reward. Mutation check: against the original route 10 of the 11 new tests FAIL (the eleventh, fallback success, matches old behaviour), so the tests do discriminate.
Admin side: `kyc_approved` / `tier_upgraded` / `kyc_rejected` are emitted only for a new (not replayed) decision and never after an error (11 tests in `kyc-admin-decision.isolated.test.ts`).

## 4. What is NOT proven
- Not verified on a real database (events table, real `emitEvent`, real reward claim): the stub mirrors behaviour only.
- The event-once rule is check-then-emit: two simultaneous crash-gap repairs could both emit. The decision-change rule closes this for the main path (only the request that changed state emits); a database uniqueness rule would close it fully but needs a migration, which is out of Stage 2 scope.
- `account_created` is not made once-only (outside FI-026).
- Existing referral eligibility policy and amounts were not changed; no reward behaviour for first-contribution was touched.

## 5. Status
FI-026: IMPLEMENTED — NOT VERIFIED (isolated route-level evidence plus the unchanged atomic reward; hosted verification pending the function installation and a run through the real routes).

## Addendum (2026-11-30, completion pass): is a database rule required, and the evidence
Race reproduced on the disposable restore: two simultaneous "look then insert" sequences created 2 identity events; with a partial unique index the second insert is refused (`kyc_stage2/event_uniqueness_experiment.txt`). Real Chiuba-dev data has 0 duplicate identity events. For durable once-only behaviour a database rule IS required. Draft: `supabase/proposed/20261202100000_identity_event_once.sql` (+ rollback; hashes in the approval plans). Tested on the restore: refuses when duplicates exist, builds when they do not, refuses a second identity event, leaves `account_created` and `kyc_approved` free, rolls back cleanly (`kyc_stage2/event_migration_draft_test.txt`; the success-path script's transaction handling had a harness fault, described in the completion report). The application now treats a refused duplicate as success (new test). Reward: still only after a NEW completed event; policy untouched; the `kyc_verified` policy remains inactive. Status unchanged: IMPLEMENTED — NOT VERIFIED until A-10 and A-9.
