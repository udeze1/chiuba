# CHIUBA KYC Stage 5.8 — Controlled production-test preparation (PREPARED PLAN, 2026-12-01)
**Status: A PREPARED PLAN. NOTHING HAS BEEN TESTED. No provider call, sandbox call, production call or credential use has occurred or is authorised by this document.** A prepared plan is not a completed production test. Provider-specific steps are **DEFERRED — EXTERNAL PROVIDER / PRODUCTION API DEPENDENCY** and are completed only from the provider's own documentation. VFD's sandbox is reported unstable and VFD directed that real-time testing needs production API access (project record); this is an **external dependency, not a reason to stop internal work**. The agreed **₦230 onboarding cost** is preserved and is a hard constraint on this plan.

## 1. Preconditions (all must be true before ANY step below; none is true today)
| # | Precondition | Owner | State |
|---|---|---|---|
| 1 | Founder written approval of this plan and of each gate in section 8 | founder | not given |
| 2 | Provider access: sandbox and/or production API access granted in writing; credential model known | VFD / sanctions provider | **not obtained (ED)** |
| 3 | Signed data-processing agreement covering test and production data, processing location, retention and breach notice (NDPA s.29(2); GAID Art 34) | founder; provider | **not signed (ED)** |
| 4 | Provider specifications received: request/response, score scales and direction, status/error codes, timeout and retry guidance, duplicate-delivery behaviour, pricing per call | VFD | **not received (ED)** |
| 5 | Credentials supplied through the secret store per `CHIUBA_KYC_STAGE5_CREDENTIAL_DESIGN.md` | founder/engineering | no host or store |
| 6 | The A3 table approved and applied (durable call history), or the founder's written acceptance of running tests with in-memory history only | founder | **A3 not approved** |
| 7 | Cost controls in place (section 6) | engineering | design only |
| 8 | Test identities and consent prepared (section 3) | founder/engineering | none |
| 9 | Alert recipients and channel set and a delivery test passed | founder | **not set** |
| 10 | A rollback owner named for the test window | founder | not named |
| 11 | Counsel answers on the biometric lawful basis (Q19) and on whether the test data may include real people | counsel | **not asked** |

## 2. Environments and boundaries
- **Sandbox** (if VFD offers a stable one): functional contract tests only. Results are **not** evidence of production behaviour (VFD said the sandbox is unstable and not representative). Recorded as `mode: live` against a sandbox endpoint only if the provider labels it so; otherwise the mode stays `mock` for Chiuba's decisions.
- **Production**: the only place the real scores, real latency, real cost and real duplicate behaviour can be observed. **Production tests are limited to a small, founder-approved set of people who have given informed written consent** (section 3). No customer is ever used without consent.
- **Chiuba side:** tests run against a clearly marked non-customer environment first (Chiuba-dev with the sandbox), then, only with approval, against production with the **restricted-mode sanctions provider** configured (the production path requires a registered live provider: Priority 1).
- No mock or sandbox result may satisfy a production clearance (enforced in code: FV tests).

## 3. Test identities and consent
- Use **founder-approved volunteers or the founder's own identity documents only**, never customer data and never scraped or purchased identities. Do **not** invent identities or use another person's BVN/NIN.
- Each volunteer gives **explicit written consent** to: the specific checks, the provider receiving their BVN/NIN and selfie, retention of the result, and withdrawal. The consent text and version are recorded (B2-04 PROPOSED; for tests use a dedicated test-purpose consent record). **The lawful basis for biometric test data is an open counsel question (Q19).**
- For sanctions screening use **provider-documented test names** if the provider publishes any; do not use a real person's name as a "match" test. If none exist, rely on the provider's own sandbox fixtures; do not fabricate a watchlist entry.
- Test records are marked synthetic/test in Chiuba, kept apart from customers, and never used to grant a customer-facing tier outside the test.

## 4. Scenarios (each lists the expected Chiuba behaviour; provider-specific expected values are TBD from the specification)
| # | Scenario | Expected result in Chiuba | Evidence to capture |
|---|---|---|---|
| T1 | Valid BVN lookup, name consistent | `completed/positive`; verified name stored; one provider attempt; history shows started + finished | provider reference, latency, one row pair |
| T2 | Valid NIN lookup | as T1 | as T1 |
| T3 | Number not found | `completed/negative` (definitive); customer-safe message; no retry | outcome, message class |
| T4 | Malformed number | `rejected_input`, **no provider call**, no cost | zero provider calls |
| T5 | Liveness pass with image match | liveness and image_match completed separately; thresholds from the provider's real scale; Tier 1 only after both and sanctions | both outcomes, scores, scale source |
| T6 | Liveness fail (covered face, photo of a photo) | liveness negative; customer retry is a NEW submission | outcome |
| T7 | Provider timeout (induced only if the provider supports it; otherwise observed) | `unavailable/timeout`, not retried, customer retryable, ops alert, **no sanctions hold** (S56-08) | alert delivery proof |
| T8 | Provider outage during screening | unavailable; no hold; no clearance; throttled alert | as T7 |
| T9 | Duplicate submission (double tap) | one provider call | call count vs provider invoice |
| T10 | Sanctions no-match / potential match using provider test data | cleared / match with hold, AML case and STR path; **no real person** | outcomes, audit rows |
| T11 | Late or duplicate provider response (observed or provider-supported replay) | late audited and ignored; duplicate ignored | audit rows |
| T12 | Webhook delivery and signature check (if the provider sends any) | verified signature; idempotent processing | delivery logs |
Anything that needs a provider capability that does not exist is **skipped and recorded**, not simulated as if it passed.

## 5. Failure handling and rollback
- **Stop conditions:** any unexpected clearance, a duplicate charge, an unexplained provider response, an exposed secret, a real-customer impact, or the cost budget reached → **stop at once**, set the sanctions provider back to unavailable/restricted mode (remove `SANCTIONS_PROVIDER`), disable live mode (`VFD_MOCK_MODE` handling per the production gate), and revoke the test credential.
- **Rollback is configuration, not data deletion:** the call history and audit are append-only and are retained; test rows are marked test. **No customer financial record is ever modified by a test.**
- A leaked credential or image follows the breach runbook.

## 6. Cost controls (the ₦230 package)
- A **hard budget** in naira and in number of calls, set by the founder in writing before the test (no budget exists today).
- **No retries** during tests (`KYC_PROVIDER_MAX_ATTEMPTS=1`); no scripted loops; one operator at a time.
- Reconcile Chiuba's call count (durable history) with the provider's invoice or usage report after each session; any difference is investigated before further testing.
- Liveness and image match are **separate operations** in Chiuba; if the provider bills them as separate line items (project notes: ₦90 and ₦40) a combined call must not become two paid calls. **Provider pricing is unconfirmed and is listed for founder review; nothing here changes the ₦230 cost.**
- No additional verification charge is introduced for customers.

## 7. Evidence collection and customer protection
Record for every session: date, operator, scenario, approval reference, number of provider calls, provider references, outcomes, latencies, cost, alerts raised, deviations. Store evidence as references and counts, **not** images or identity numbers. Customers are protected by: no real-customer use; restricted-mode defaults; fail-closed clearance; neutral wording; no tipping-off content; an immediate stop rule.

## 8. Founder approval gates (each is a separate written approval; none is given)
G1 plan and budget approved; G2 provider access, DPA and specifications in hand; G3 consent form and volunteer list approved (after counsel on Q19); G4 sandbox functional tests may start; G5 production test window opened (named dates, named operator); G6 results reviewed before any live-mode activation for customers; G7 live activation decision (a separate, later decision outside this plan).

## 9. Status
Stage 5.8: **PREPARED PLAN COMPLETE (internal)**. **Not performed. Not production readiness.** Everything provider-specific, every precondition and every gate remains outstanding (ED / founder).



## Finalisation note (2026-12-01)
Reviewed against the final A3 installation and the Task 2 retry rule. Changes: (1) **durable call history:** the table now exists on Chiuba-dev and the durable store is implemented but **not enabled** (`KYC_PROVIDER_HISTORY=durable`); any paid-call reconciliation needs it enabled and verified first; (2) **uncertain completion:** a timeout, lost connection or unclassified provider error means the provider may have processed and billed the request; it is recorded as **ambiguous**, never "unavailable", and is **never retried**; only a failure that definitely occurred before provider completion (cannot connect, refused, not configured) may be retried, and only if `KYC_PROVIDER_MAX_ATTEMPTS` is raised above its default of 1 (recommendation, not approved policy, D-K9); (3) the consent-withdrawal route is inert and its switches are configuration, not secrets. **Status:** this document remains **COMPLETE as an internal design/preparation document**; nothing here has been executed, no credential or provider call exists, and it is not production readiness. All items marked provider-specific stay **DEFERRED — EXTERNAL PROVIDER**; the production host, secret store and activation stay **BLOCKED — PRODUCTION DEPENDENCY**.
