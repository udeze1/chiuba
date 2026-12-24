# CHIUBA KYC — external dependencies, Stage 3 completion plan, independent review, and the next stage (2026-12-01)

Nothing here simulates a provider, invents a number, appoints a person, or creates a secret. All statuses use the established vocabulary.

## 1. VFD dependency assessment (BLOCKED — PRODUCTION API REQUIRED)
What we must obtain, in writing, from VFD. Cost note: the recorded commercial basis is about ₦230 per customer for the full onboarding package (BVN/NIN lookup + liveness + image match); per-attempt pricing for retries is **unknown**.
| # | Question to VFD | Why we need it | Unblocks |
|---|---|---|---|
| V1 | Liveness and image-match: one call or two? Request shape (single image, several frames, video)? Response fields? | the adapter is modelled as one call by assumption | adapter contract, D-K8 |
| V2 | Score scale and meaning for liveness and for image match (range, higher = better?, provider "pass" flag and how it relates to scores) | thresholds cannot be set without it | D-K8, `LIVENESS_MIN_SCORE`, `IMAGE_MATCH_MIN_SCORE` |
| V3 | VFD's own threshold guidance and the false-accept / false-reject rates at those values | policy basis for the numbers | D-K8 |
| V4 | Marginal and inconclusive results: is there a third state? What should the customer be asked to do? | today any score below threshold is a plain retry | D-K8, KYC-09 |
| V5 | Retry and call constraints: per-customer limits, rate limits, whether a retry is billed, lock-out behaviour | cost ceiling and escalation design | D-K9, KYC-11 |
| V6 | Timeouts, error taxonomy, outage behaviour, idempotency of a repeated request, callbacks/webhooks and their field names | customers must never be silently approved or rejected | KYC-08/09, failure tests |
| V7 | NIN-only verification: permitted and sufficient? | confirms the BVN-or-NIN path | P2 in the Batch 7 file |
| V8 | What VFD retains about a presented BVN/NIN/selfie, for how long, where processed, sub-processors | privacy statement and counsel Q9-Q10 | Batch 6/7 |
| V9 | Sandbox access (stable) and production API access and date; VFD will test against production | contract tests, then a controlled real-device test | Stage 5B exit |
| V10 | Data-processing agreement, security terms, breach-notification duty and timeline, audit rights | legal prerequisite | D-S3-12, counsel |
| V11 | Sanctions screening: does VFD provide it? If not, which provider; fields sent (name, date of birth), match semantics | the sanctions guard is verified, the match source is a mock | P5 |
Prepared, not sent: sending is a founder action.

## 2. Independent-review readiness
No second reviewer is appointed; none is assumed. Today one holder has all authority.
| Action needing a second person | Today | Needed |
|---|---|---|
| Tier 2/3 approval (D-K7) | disabled | evidence rules defined; second approver |
| Release of a sanctions hold | ordinary approval refused; no release path | a two-person release function |
| Identity correction (D-K4) | single person, no self-approval, enhanced audit proposed | second approver once available |
| Erasure approval, legal-hold release | **two-person enforced in code and database** (unused) | a named second person |
| Identity-claim release / conflict resolution | staff review, no release rule | counsel Q2 first |
| Role assignment and wildcard retirement | prepared seven-step plan | holders and a reviewer named |
Required separation: requester and approver are different people (checked in the database, not only the route); the approver holds a distinct permission that the requester role cannot hold; the founder wildcard is break-glass only and every use is audited. Required role/permission work (after you name people): an `independent_reviewer` role with only the approve permissions, the matching database checks for correction and Tier 2/3, and a monthly access review. Audit: intent-first rows (built) plus append-only decisions with both actor ids (built for erasure; to build for correction/Tier 2/3).

## 3. Stage 3 completion plan, batch by batch (Stage 3 remains NOT CLOSED)
| Batch | Status | Exactly what is left | Who |
|---|---|---|---|
| 0 Backup/recovery | PARTIAL (owner-blocked) | (a) decrypt the October file with the passphrase you hold and tell me pass/fail; (b) two encrypted copies of the newest backup on devices that are not this laptop; (c) name passphrase custodians (D-S3-10); (d) a **restore** test (BKP-07/08/09/10 are INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED; I can run a restore into a disposable local database on your word) | founder; restore: me |
| 1, 2 | CLOSED for in-scope | claim immutability triggers wait for counsel; wildcard retirement waits for named holders | counsel, founder |
| 3, 4 | CLOSED | audit alert routing to a real channel before launch; customer-side signed URLs need an app change | founder, app |
| 5 Keyed hashing | PARTIAL, dormant | activation checklist below; installed code re-verified by the 46 database and 21 unit tests of Batch 5 and untouched by Stage 4 (erasure and deletion paths re-tested) | founder |
| 6 Retention/erasure | PARTIAL | counsel brief `CHIUBA_KYC_STAGE3_COUNSEL_BRIEF.md` (11 questions + addendum Q12-14, plus the position paper): not sent; no period invented; no deletion behaviour changed | counsel |
| 7 Provider work | BLOCKED — PRODUCTION API REQUIRED | section 1 above; P1-P10 in `CHIUBA_KYC_STAGE3_BATCH7_PROVIDER_DEPENDENT_WORK.md` | VFD |

### Batch 5 production activation checklist (no secret exists; none was created)
1. Production host and secret store chosen (a managed secret service, not a file in the repository).
2. Generate the pepper (32 random bytes) **in the secret store**, never on this laptop, never in chat, never committed.
3. Three custody copies of the key on separate media with named custodians; written recovery test.
4. Rotation rule written (new version N+1 added to the ring, old versions stay forever while any row uses them; legacy version 1 is never removed).
5. Environment: `IDENTITY_HASH_ACTIVE_VERSION`, `IDENTITY_HASH_PEPPER_V<N>`, optional `IDENTITY_HASH_KCV_V<N>` (key check value), `IDENTITY_HASH_REQUIRE_KEYED=true` in production.
6. Engineering step I can do after approval: wire `assertIdentityHashingReadyForProduction` into the production boot check (written, not wired) and add a boot test.
7. Counsel answer on whether the keyed fingerprint is personal data and the privacy sentence (Q9).
8. Rehearsal on Chiuba-dev with a **test** key: a number claimed under the legacy hash is matched, upgraded in one transaction, and a misconfigured key refuses with 503.
9. Cut-over: set the variables, restart, run the three smoke checks, keep `REQUIRE_KEYED` on; rollback = unset the active version (existing keyed rows then refuse, never downgrade).

### Design items (nothing started; no irreversible work)
| Item | Dependency | Plan once decided |
|---|---|---|
| **D-S3-04 field encryption** | decision; production secret store; counsel Q on data classes | recommended: accept platform encryption plus access control for launch (already built: Batch 4 access control); later encrypt `document_number` and date of birth with envelope keys and a blind index for lookups, backfill by migration with backup |
| **D-S3-08 consent** | counsel (biometric consent wording); app change | server refuses a missing consent version; one consent record per purpose (terms, privacy, liveness/biometric, marketing); withdrawal flow; today the default `1.0.0` remains |
| **D-S3-10 backup custodians** | founder names | custodian per copy, annual restore drill, written recovery procedure |
| **D-S3-12 incident runbook** | D-S3-01/03 (built), VFD DPA breach terms, counsel Q10 | runbook for identity-data compromise: contain, rotate key (version N+1), force re-verification of affected claims, session/device revocation (**does not exist yet** and must be built first), notify |

## 4. The next KYC stage
**Is there an official next-stage definition? No.** The only sequence on record is in `CHIUBA_KYC_STAGE1_REPORT.md` section 11, which states **"stage names are PROPOSALS; the founder defined only 'Stages 2-8'"**. It proposed: S2 atomic integrity and verified facts; S3 identity data protection and privacy; S4 verification workflow, escalation and operations; S5 provider-readiness harness; S6 compliance and legal confirmation; S7 hosted verification; S8 closure. Note the naming drift: the work now called "Stage 4 — Identity Verification Quality and Tier Enforcement" (KYC-02/03/04/06/12) is, in that proposal, partly S2 (name lock, Tier 0, reward timing) and partly S4/S5 (thresholds). The remaining **original-S4 findings are untouched**: KYC-08 (attempt and provider-call records), KYC-09 (pending/expired/manual-review states), KYC-11 (per-user caps), KYC-17 (review operating model, 7 historical conflict cases), KYC-21 (escalating a failed verification to VFD). No document names the stage after Stage 4, so the following is a **PROPOSAL, not an official stage**.

### Proposed next stage (label: PROPOSAL) — "Stage 5: verification operations and provider readiness"
- **Objective:** make every verification attempt recorded, bounded, escalable and reviewable, and make the provider adapter contract-ready, with real calls still blocked.
- **5A, can start now (no production API):** attempt and provider-call records (KYC-08); explicit states pending / expired / manual review (KYC-09); per-user caps as configuration, unset = a documented fail-closed default (KYC-11, numbers blocked); internal escalation record for a failed verification, content of the VFD message pending D-K11 (KYC-21); review queue and the operating model for the 7 historical cases (KYC-17, needs a named reviewer).
- **5B, partly now:** adapter contract tests against clearly-labelled **synthetic** payloads shaped from VFD's documents once supplied; thresholds as configuration that fails closed (done); timeout/outage behaviour tests with a fake provider. **Blocked:** real sandbox or production calls, threshold values, real response shapes (BLOCKED — PRODUCTION API REQUIRED).
- **Dependencies:** Stage 3 Batch 5 dormant code and Stage 4 evidence tables (done); D-K8/D-K9 principles ratified; VFD answers for 5B.
- **Entry criteria:** D-K3-D-K9 principles confirmed; this document accepted; a backup taken before any migration.
- **Exit criteria:** each KYC-08/09/11/17/21 row has implementation plus test plus hosted evidence; failing provider never yields an approval (tested); caps enforced; escalation recorded; 5B contract suite green on synthetic fixtures; real-provider rows stay BLOCKED.
- **Deliverables / evidence:** one additive migration set with rollbacks, route tests, hosted route run, ledger and register updates, closure report.
- **After it (unchanged proposals):** S6 compliance/legal confirmation (counsel), S7 hosted verification and production inspection, S8 closure verdict.
- **Stays where it is:** Tier 2/3 policy in Stage 4 (blocked on the reviewer); retention, erasure, keyed-hash activation in Stage 3.

Next execution sequence is in the final report. No stage is renumbered; this proposal is recorded in the register as PROPOSED only.



## Closure reconciliation (2026-12-01) — classification
**Authority:** the section "KYC STAGES 3 AND 4 — IMPLEMENTATION CLOSURE AND DEFERRED-DEPENDENCIES RECORD" in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This document holds evidence only and carries no competing decision record.
Status convention: **IC** implementation closed; **OV** operational validation outstanding; **ED** deferred, external provider or production dependency; **PR** production readiness (not claimed).
- **Stage 3:** IC for the internal scope; Batches 3 and 4 remain CLOSED. Outstanding: OV (October decrypt, two off-laptop copies, custodians, BKP-10 restore test, audit-alert delivery); ED (production host, secret store, key custody, counsel answers, VFD items X-VFD-01 to 06); D-S3-04/08/10/12 AWAITING FOUNDER (D-S3-10 and D-S3-12 are launch gates). BKP-07 to BKP-11 remain INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED.
- **Stage 4:** IC for the internal scope; KYC-12 CLOSED for sequencing only. Outstanding: OV (device test not performed; independent reviewer not appointed; enhanced correction controls not built; four-eyes not claimed); ED (VFD thresholds and retry numbers, X-VFD-01/02). D-K8 and D-K9 principles unchanged.
- **Not claimed:** production readiness, restore, alert delivery, legal approval, provider integration, device verification.
- **Blocks programme progression:** none of the above. Hosted history re-verified at 266 (latest `20261203170000`).
