# KYC audit — 5. Test evidence and gap register (2026-11-30; no test was run in this audit: all evidence is existing; none repeated)

Existing KYC evidence reviewed: isolated suites `tests/auth/onboarding-routes`, `onboarding-state` (includes `claim_identity` outcomes), `resume-onboarding`, `liveness-attempt`, `liveness-upload`, `lost-number`, `tests/security/admin-recovery-review`, `tests/financialIdentity/financial-identity-record`; the OW-69 disposable-database suite `ow69_kyc_atomic_tests.sh` (45/45, 2026-11-18, for the UNINSTALLED function); Stage 4 hosted runtime (five synthetic accounts through the real routes with mock provider, 2026-11-30); the Stage 3/4 privilege captures. Isolated tests use fakes; the Stage 4 run proves the happy path against Chiuba-dev with the mock provider only.
Evidence level key: I isolated/fake; D disposable database; H hosted Chiuba-dev (mock provider); P provider/sandbox/production (none exists).

| # | Scenario | Existing evidence | Still valid? | Repeat needed? | Expected | Actual / recorded result | Failure and recovery behaviour |
|---|---|---|---|---|---|---|---|
| T1 | Successful verification (BVN) | H: 5 accounts 2026-11-30; I: onboarding-routes | yes | no | identity_verification verified, tier 1, claim active, consent, events | passed; rows as designed; name "MOCK VERIFIED USER" | n/a |
| T2 | Successful NIN | I only | yes | NIN path not run hosted (nin_checks 0 rows) | same with `nin_*` | untested hosted | n/a |
| T3 | Failed verification (provider says no) | I (route returns 422) | yes | mock cannot fail except empty image | 422, nothing created | I only | customer retries; no attempt record (KYC-08) |
| T4 | Duplicate identity | I (`claim_identity` conflict), schema index H | yes | yes: live two-account test needed | second account gets 409 `IDENTITY_UNDER_REVIEW`, case opened, no data about holder | not run hosted; 7 historical conflict cases exist | staff review route exists |
| T5 | Concurrent requests (same identity, two accounts / same account) | D/H none found; DB unique constraint verified in catalog | gap | YES (documented reason: only constraint-level proof) | exactly one claim | none | constraint is the referee |
| T6 | Provider timeout | none | gap | needs real/slow-mock adapter | 5xx, no partial state, retry safe | none; code path: 500, claim kept, resumable | claim retained (`already_yours`) |
| T7 | Provider outage | none | gap | | same | none | no alert (KYC-08) |
| T8 | Invalid provider response | none | gap | | refuse and keep nothing | none | no schema validation of the response |
| T9 | Webhook replay | not applicable (no KYC webhook) | n/a | | | | |
| T10 | Partial database write between steps | D for the pair (OW-69 45/45); route-level failure injection: none | gap | YES after routes change | no divergence | live divergence exists (3 profiles) | F17 monitor detects; repair via sync_profile (not installed) |
| T11 | Retry and recovery | I (`resume-onboarding`) | yes | no | completes missing steps | passed (isolated) | `resumingPartial` logic |
| T12 | Identity correction | none | gap | | verified facts preserved, history kept | name changes freely (confirmed) | no process |
| T13 | Unauthorised access (no token) | I | yes | no | 401 | passed | |
| T14 | Cross-user access | H privilege probes (8 tables), policies | yes | live API probe not repeated | no access | passed at catalog level | |
| T15 | Retention and deletion | none for identity rows | gap | | defined behaviour | unknown (KYC-14) | |
| T16 | KYC tier transition (1 to 2/3) | I admin route; none hosted | gap | after evidence rules exist | evidence-bound | admin can set any tier 1-3 (KYC-04) | |
| T17 | Liveness (mock) success/refusal, bad image | I (`liveness-upload`), H success | yes | no | validates JPEG, stores score | passed; match score discarded | |
| T18 | Liveness real/low quality/spoof | none | BLOCKED — PRODUCTION API REQUIRED | | | | |
| T19 | Tier 0 user money movement | none found | gap | yes (cheap, rules fixture) | decided policy | code treats tier 0 as Tier 1 limits | |
| T20 | Sanctions match path | I (STR pipeline), H cleared path only | partial | match path hosted not run | tier withheld, status sanctions_review, risk restricted | 1 historical `null:match` row; mock provider | mock |
No test may be repeated without the documented reasons above (T4, T5, T10, T19 are the only repeat/new tests proposed, all on a disposable database or with synthetic data; none is run now).

## Gap register (links to findings)
G1 hosted concurrent claim (KYC-01 context); G2 real-provider failure modes (KYC-15); G3 route failure injection for the four sites (FI-013); G4 tier-0 behaviour (KYC-06); G5 deletion effects (KYC-14); G6 NIN path hosted (KYC-15); G7 sanctions match path (KYC-07); G8 verified-name edit regression test once locked (KYC-02).
