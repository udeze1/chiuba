# CHIUBA KYC Stage 5 — Batch A2: provider-independent internal contracts, version 1 (PROPOSAL, 2026-12-01)
**Status: APPROVED WITH AMENDMENTS by the founder on 2026-12-01 (see section 13, which supersedes any conflicting text below). Not implemented, not wired, no migration, no storage design (S56-02 and S56-03 are undecided).** These are **Chiuba's own internal contracts**. They are **not** VFD's API and no field below is confirmed by any provider. Decisions: `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` (S56-01). ₦230 onboarding cost unchanged; no contract here prices or counts a provider call.

## 1. Field label convention (used in every table)
| Label | Meaning |
|---|---|
| **INT** | Internal field Chiuba needs regardless of provider; Chiuba defines it |
| **CUR** | Already exists in current code or schema (reused, not new) |
| **ASM** | Assumption about what a provider could return; must be checked against the real specification |
| **DEF** | Provider-specific, **deferred**: not designed until the specification exists |
| **CONF** | Confirmed by an authoritative provider specification. **There are none today.** |

## 2. What exists today and its weaknesses (inspected)
`KYCProvider` (`lib/kyc/types.ts`): `verifyBVN`, `verifyNIN`, `verifyLiveness`. Results are `{ success, verifiedFullName, providerReference, matchScore?, message? }`. Weaknesses addressed here: no version; `success:false` merges "provider said no" with "provider unreachable" (the same defect class as F5-1); scores have no stated scale or direction; liveness and image match are assumed to be one call (the file's own comment says this is unconfirmed); no mode (mock/live) on the result; no request correlation; `message` is free text that could carry personal data.
`SanctionsProvider` (`lib/sanctions/types.ts`): result `match | no_match | error`, no pending, no potential-versus-confirmed, no retry data. A1 added `mode` and fail-closed clearance.

## 3. Common envelope (every operation)
```ts
// PROPOSED, not wired. contractVersion lets old stored records stay readable.
type ContractVersion = "kyc.v1";
type ProviderMode = "mock" | "live";                       // INT; mock is never a production decision

type VerificationRequestMeta = {                          // INT
  contractVersion: ContractVersion;
  operation: "identity_lookup" | "liveness" | "image_match" | "sanctions_screen";
  correlationId: string;                                   // Chiuba-generated; ties retries and duplicates to one logical request
  idempotencyKey: string;                                  // Chiuba-generated, stable per logical request (see section 8)
  subjectUserId: string;                                   // CUR (users.id)
  requestedAt: string;                                     // ISO-8601
  attempt: number;                                         // 1-based; the bound is a decision (D-K9, numbers DEFERRED)
};

type VerificationResponseMeta = {                         // INT
  contractVersion: ContractVersion;
  correlationId: string;
  mode: ProviderMode;                                      // CUR for sanctions (A1); new for identity
  providerName: string;                                    // INT label, e.g. "vfd"; not an endorsement
  providerReference: string | null;                        // CUR; null when the provider issued none
  respondedAt: string | null;
  latencyMs: number | null;
  outcome: VerificationOutcome;                            // section 4
  failure?: FailureClass;                                  // section 5; present when outcome != "completed"
};
```

## 4. Outcome vocabulary (shared by all operations)
`VerificationOutcome = "completed" | "pending" | "unavailable" | "rejected_input" | "ambiguous"`.
| Value | Meaning | May it clear or verify a customer? |
|---|---|---|
| `completed` | the provider answered and the answer is usable | only if the operation-specific decision below allows |
| `pending` | accepted, final answer not yet available | **No.** Hold; poll or wait for a webhook only if a specification confirms one exists (ASM today) |
| `unavailable` | timeout, network, provider error, no answer | **No.** Hold and retry within bounds |
| `rejected_input` | **Chiuba-side input validation failed before any provider call** (malformed number, missing image, unsupported format). It is never a provider decision | **No** verification; no provider call, no charge; customer may correct the input |
| `ambiguous` | an answer arrived but cannot be classified safely (unknown value, missing fields, contradictory fields) | **No.** Treated as `unavailable` for decisions; recorded for review |
Rule (S56-05, already implemented for sanctions by A1): **only `completed` with an affirmative decision clears; everything else holds.** A mock `completed` is marked `mode: "mock"` and is never a production decision.

## 5. Failure classes
`FailureClass = "timeout" | "network" | "provider_error" | "provider_refused" | "invalid_response" | "auth_or_config" | "rate_limited" | "duplicate_request" | "internal"`. INT. Each maps to an outcome: timeout, network, provider_error, rate_limited, auth_or_config, internal → `unavailable`; provider_refused → `completed` with a **negative decision** when the provider gives a definitive answer (for example, number not found), otherwise `ambiguous`; Chiuba-side validation failure → `rejected_input` (no provider call); invalid_response → `ambiguous`; duplicate_request → returns the earlier result and **creates no new provider call and no new charge**. `auth_or_config` must alert operations and must never include a secret in any message.

## 6. Operation contracts

### 6.1 Identity lookup (BVN or NIN)
| Request field | Label | Note |
|---|---|---|
| `idType` `"bvn"|"nin"` | CUR | D-K1 (BVN or NIN) |
| `idNumber` | CUR | sent to the provider only; never logged; never stored beyond existing keyed hash and masked forms |
| meta | INT | section 3 |
| Response field | Label | Note |
|---|---|---|
| `verified: boolean` | INT | derived by Chiuba from the provider answer, not copied |
| `verifiedFullName` | CUR | existing; compared with the customer name per existing policy |
| `dateOfBirth` | ASM | whether the provider returns it is unknown; used only if present |
| `photoAvailable: boolean` | ASM | needed for image match; **the photo itself is not part of this contract** (minimisation, S56-02) |
| `nameMatchScore` | DEF | scale and direction unknown |
| provider-specific fields | DEF | |
Decision rule: `verified=true` only when `outcome="completed"` and the provider answer positively confirms the number.

### 6.2 Liveness
Request: `selfieImage` (INT: transient bytes or reference, **not stored by the contract**), meta. Response: `livenessPassed: boolean` (INT, Chiuba-derived using the configured threshold), `livenessScore: number | null` (ASM; **scale, direction and meaning DEF**, D-K8), `scoreScale: { min:number; max:number } | null` (**filled only from a provider specification**; null means the score cannot be compared and live mode fails closed, as today), meta.
Existing behaviour preserved: live mode requires both `LIVENESS_MIN_SCORE` and `IMAGE_MATCH_MIN_SCORE`, otherwise 503 `LIVENESS_UNAVAILABLE`.

### 6.3 Selfie-to-ID image match (separate operation)
The current code assumes liveness and image match are **one call** returning both scores (ASM, stated in the file). VFD bills them as separate items (₦90 and ₦40, per project notes). The v1 contract therefore models **two operations**, with an adapter allowed to implement them as one provider call and return both. Response: `matchPassed: boolean` (INT), `matchScore: number | null` (ASM), `scoreScale` (DEF). Reference photo is fetched by the adapter and is **not** returned to Chiuba.
Cost note (founder review, not a change): if a provider charges per call, one combined call versus two calls changes cost; the adapter must not silently make two paid calls where the agreed ₦230 package assumes one. Pricing is **DEF** and listed for founder review.

### 6.4 Sanctions screening
| Field | Label |
|---|---|
| request: `fullName`, `dateOfBirth?`, `nationality?` | CUR |
| response `screeningOutcome` | INT |
| response `matches[]` (`listName`, `matchedName`, `matchScore`) | CUR |
| `matchStrength: "potential" | "confirmed"` | INT (new; today a match is not graded) |
| `listsScreened`, `listVersionOrDate` | ASM (needed for audit; whether providers return it is unknown) |
`screeningOutcome = "cleared" | "potential_match" | "confirmed_match"` is meaningful only with `outcome="completed"`. Mapping to holds: `cleared` → may clear; `potential_match` and `confirmed_match` → hold and escalate (existing aml_cases/STR path); any other outcome → hold. Who confirms a potential match is a compliance process (no second reviewer exists; four-eyes not claimed). Re-screening interval: S56-06 deferred. Provider choice: S56-07 deferred.

## 7. Verification status model (customer-visible and internal)
`VerificationState`: `not_started → in_progress → (verified | held | failed | review)` per operation, derived from outcomes above and never set by a client. `held` = unavailable/pending/ambiguous or sanctions hold (customer sees a neutral message, never the reason, to avoid tipping-off, consistent with MLPPA s.19 and the existing behaviour). `failed` = `rejected_input` or liveness/match not passed, with retry within bounds. `review` = staff decision needed. Existing states (`tier1_verified`, `sanctions_review`, `rejected`, `approved`) keep their meaning; this model sits underneath and does not rename them.

## 8. Reliability rules the contracts require (to be built in A4, simulated provider only)
1. **Idempotency:** one `idempotencyKey` per logical request; a repeat returns the stored result; no second provider call.
2. **Duplicate detection:** same key in flight → return `pending`/409-style "in progress", not a new call (mirrors the inbound-credit design, which was verified).
3. **Timeouts and bounded retry:** a timeout is `unavailable`; retries are bounded; **the number is a decision (D-K9) and is DEFERRED**; no assumption that the provider retries, deduplicates or charges once.
4. **Pending is not success;** unknown or late answers never promote a customer.
5. **No charge amplification:** the adapter records `attempt` per call so cost can be reconciled against provider invoices.
6. **Escalation:** repeated `unavailable` or any `ambiguous` raises an operations alert (routing not live, OV).

## 9. What is stored from a call: NOT DECIDED
Shape depends on S56-02 (minimisation) and S56-03 (reuse `provider_interactions` or a KYC table). This proposal says only which **fields exist**; it does not say where they are stored. Candidate minimal evidence (for discussion): `contractVersion, operation, correlationId, mode, providerName, providerReference, outcome, failure, latencyMs, attempt, timestamps, a hash of the request, derived booleans, and scores with their scale. Excluded by default: images, document numbers, full names, raw payloads.

## 10. Deferred provider-specific items (ED; none blocks this proposal)
X-VFD-01 score scales; X-VFD-02 retry numbers and cost per call; X-VFD-03 request/response shapes for identity, liveness and image match; X-VFD-04 webhooks, timeouts, duplicate delivery; X-VFD-05 DPA (including **processing location**, GAID Art 34); X-VFD-06 production access. Sanctions provider not chosen (S56-07). When a specification arrives, each DEF/ASM field is re-labelled CONF or removed, and `kyc.v2` is created only if a change is not backward compatible.

## 11. Founder review points
1. Approve the five-value outcome vocabulary and the "only `completed` clears" rule (extends S56-05 to all operations).
2. Approve modelling liveness and image match as two operations (adapter may combine).
3. Approve that provider-specific fields stay DEF until a specification exists.
4. Note the cost-count caution in 6.3.
5. Confirm that `potential_match` goes to the existing compliance path with no new "auto-clear" step.

## 12. Dependent implementation held until review
Adapter refactor (`KYCProvider` → v1), simulated-provider reliability tests (A4), and any storage migration (A3). No code from this proposal is in the repository.

## 13. Founder decision 2026-12-01: APPROVED WITH AMENDMENTS (supersedes conflicting text above)
1. The five outcomes are retained: `completed`, `pending`, `unavailable`, `rejected_input`, `ambiguous`.
2. `rejected_input` means **Chiuba-side input validation only**. A provider's refusal is never `rejected_input`: a definitive provider answer (for example "number not found", "no match") is `completed` with a negative decision; an unclassifiable refusal is `ambiguous`.
3. **Only a `completed`, valid, operation-specific result may clear a customer.** "Valid" means the response passes shape and range checks for that operation (required fields present, score inside a confirmed scale, mode consistent). A result that answers a different operation never clears this one.
4. **Liveness and image matching stay separate operations with separately recorded outcomes** (own outcome, own score, own pass decision, own record).
5. **A combined provider call is acceptable only where it genuinely satisfies both operations:** the adapter splits the response into two operation results; if one half is missing or invalid, that operation is `ambiguous` and does not clear, while the other keeps its own outcome. **No additional paid call may be added** to make up a missing half without founder approval; the ₦230 package is not to be undermined.
6. **Provider-specific fields stay DEFERRED** until confirmed specifications exist. Nothing in this document is a confirmed VFD specification.
Implementation of the adapter refactor waits for the storage review (`CHIUBA_KYC_STAGE5_A3_STORAGE_PROPOSAL.md`).

## 14. Note (2026-12-01): storage and request hash
Storage is now designed as a separate table (Option C, `CHIUBA_KYC_STAGE5_A3_STORAGE_PROPOSAL.md`). Section 9 and the candidate "hash of the request" are superseded: **no hash of any identity number, image or image-derived value is stored**, and the A3 reassessment proposes no request hash at all (awaiting founder acceptance). The contract fields here map to typed columns there; the `rejected_input` and `ambiguous` meanings follow section 13.



## Closure assessment (2026-12-01): classification and corrections
Authority: the central register section "Stages 5 and 6: closure assessment (2026-12-01): NEITHER STAGE QUALIFIES FOR IC"; full evidence in `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md`. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR claimed.** Corrections recorded there: (a) Batch A1's mock handling is a **database label only**; in production a mock sanctions `no_match` still clears (finding F5-7); (b) A1 is IMPLEMENTED — NOT VERIFIED at the route and hosted level; (c) A2 is a design approval, not implemented; (d) the sanctions rows stored before A1 (54 labelled `chiuba_sanctions_gateway`, 32 with a null provider) are all mock-era; (e) the original PDF of CBN circular 001/053 was read as images and matches the OCR text, and MLPPA s.7, s.8 and s.19 were read from a Gazette-layout copy; the CBN AML/CFT/CPF Regulations 2022 remain unverified; (f) migration history: 266 is a row count, `20261203170000` the largest version, ten versions are future-dated labels; new migrations must exceed `20261203170000`. No code, migration, database, provider or production change was made.



## Implementation note (2026-12-01, Priorities 3 to 5): what was built and the resolutions it forced
- **A2 is now implemented as an internal layer** (`src/lib/kyc/contract.ts`, `adapter.ts`, `providerCall.ts`) and wired into the identity-lookup route, the liveness route and the sanctions orchestrator. It is **Chiuba's own contract, not a VFD specification**; live execution stays BLOCKED — PRODUCTION API REQUIRED. Evidence: `tests/auth/kyc-adapter-contract.isolated.test.ts`, `kyc-provider-reliability.isolated.test.ts`, `onboarding-state.isolated.test.ts`, `sanctions-production-safety.isolated.test.ts`.
- **Resolution 1: `invalid_input` was added to the failure classes.** It is used only with `rejected_input` (Chiuba-side validation). The classes in section 5 of the original proposal are otherwise unchanged.
- **Resolution 2: `rejected_input` is NOT a provider interaction and is never stored in provider history.** The A3 migration therefore allows only `completed`, `pending`, `unavailable` and `ambiguous`; rejected input belongs to the audit trail.
- **Resolution 3: the request hash is omitted from the prepared migration** (still the founder's decision to accept). Omitting it is the reversible choice: a nullable column can be added later; a stored hash cannot be un-stored.
- **Resolution 4: a logical request is one customer-initiated submission**, with its own key; automatic retries inside it share the key and add attempts. A corrected resubmission after a definitive negative is a NEW logical request. Without this, the "one completed row per key" rule would have blocked a legitimate retry (a design flaw in the first A3 text).
- **Resolution 5: the history records a write-ahead "pending" row before each call**, so attempt numbers advance per record (intent, then result). A call that started but never finished is never silently repeated.
- **Resolution 6: the history keeps only the contract fields.** A test found the in-memory history retaining a verified name; it now stores `recordable()` copies (no name, no provider message).
- The reliability numbers (15 s timeout, 1 attempt, 300 ms to 2 s backoff, 120 s pending window) are **recommended, configurable defaults, not approved policy** (D-K9 and provider behaviour undecided).
- **Prepared migration (NOT APPLIED):** `supabase/proposed/20261203180000_kyc_provider_interactions.sql` and `.down.sql`; 98/98 local scratch tests (`p4_scratch_tests.sh`). Applying it needs the founder's explicit approval of the exact design and of the request-hash treatment; the durable store implementation is not written until then.

## Reconciliation (2026-12-01, Task 2): logical submission versus provider attempt
Earlier text said "exactly one provider call per submission". The reconciled, implemented model is: a **logical submission** (one customer action; an opaque random key) has **one or more provider attempts**, but only after a **definite, safe failure** and only up to `maxAttempts` (**default one, i.e. no automatic retry**). Each attempt is recorded as a **started** record (before the call) and a **finished** record. A completed outcome ends the submission and is never called again; a timeout, ambiguous or pending answer, a definitive negative and an interrupted attempt are **never retried by the system**; the customer's own retry is a **new** logical submission. The provider's own idempotency is **unknown and never assumed**; nothing sends the key to the provider. Liveness and image match remain separate operations; a combined call is split and a missing half is ambiguous without an extra paid call. The same description appears in `providerCall.ts` (header), the A3 proposal (Revision 3) and this section. Evidence: `tests/auth/kyc-provider-reliability.isolated.test.ts` (46 tests, 12 added for this reconciliation) and the 114-check scratch suite for the table.


## Final reconciliation (2026-12-01): uncertain completion, definite failure, durable history
Rule now implemented and tested: **retry only when the previous attempt is known to have failed DEFINITELY before provider completion** (the connection could not be made, a refusal, "live mode not configured"). Those outcomes are `unavailable` and are the only retryable ones (`network`, `rate_limited`; default `maxAttempts` is still **1**). A **timeout, a reset or lost connection, an unclassified thrown error or a missing answer** means completion is **uncertain**: the outcome is `ambiguous` (class `timeout`/`network`/`provider_error`), it is recorded, audited, escalated, and **never retried**; the customer's own retry is a new logical submission. There is no provider status-check API to reconcile with (none is specified), so reconciliation is by the audit trail and, for a late answer, an audit entry with the classified outcome (`lateOutcome`, `lateDecision`, `conflictsWithRecorded`), never an overwrite. `success: true` alone never verifies; liveness and image matching remain separate operations; the provider's idempotency is never assumed or relied on. The durable history (`kyc_provider_interactions`, installed on Chiuba-dev) stores started and finished records per attempt, one completed outcome per logical request; the store is implemented and not yet enabled. Evidence: `kyc-provider-reliability.isolated.test.ts`, `kyc-adapter-contract.isolated.test.ts`, `kyc-provider-call-store.isolated.test.ts`, 114/114 scratch checks, 22 hosted checks.
