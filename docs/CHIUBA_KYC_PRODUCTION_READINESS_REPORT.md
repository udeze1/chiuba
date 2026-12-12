# KYC audit — 7. Production-readiness report (2026-11-30)

**Verdict: NOT PRODUCTION READY.** No real identity verification, no real liveness, no real sanctions screening, unkeyed identifier hashes, a verified name that customers can edit, a non-atomic tier write, and no operating model for review. The happy path works end to end against Chiuba-dev with the mock provider (Stage 4, five accounts); that is not production evidence.

## 1. Finding register (new IDs link to their sources; original IDs preserved)
| ID | Finding | Class | Source | Status |
|---|---|---|---|---|
| FI-013 | non-atomic KYC dual write (4 sites) | High (broken atomicity) | original | OPEN |
| FI-014 | B-SEC-01 reconciled | n/a | original | CLOSED on Chiuba-dev; production UNVERIFIED |
| FI-026 | duplicate identity event / reward on failed write | High (reward on unverified) | original | OPEN |
| KYC-01 | unkeyed SHA-256 identifier hashes (also in the claim registry) | High | INITIAL_RISK_ASSESSMENT F1; I-7 | OPEN |
| KYC-02 | verified name (and DOB/address) editable via `PATCH /auth/profile`, name shown to other customers by `resolve-recipient`; no verified-vs-declared separation | High | new (historical "edit verified name") | OPEN |
| KYC-03 | selfie-to-ID match score discarded; no liveness/match threshold applied | High | historical | OPEN (BLOCKED on provider scale) |
| KYC-04 | admin approve can grant Tier 1 to 3 with no evidence check, no four-eyes, unchecked dual write; service_role can write tier/status directly | High | extends FI-013; LR-020 | OPEN |
| KYC-05 | `profiles_self_access` FOR ALL policy; only the revoked privilege protects tier/status; no triggers protect verified facts | Medium | new | OPEN |
| KYC-06 | tier 0 is given Tier 1 limits; money rules require `selfie_verified` but not verified BVN/NIN; legacy backfill set `selfie_verified` true for all 9,688 existing profiles | Medium | new | OPEN |
| KYC-07 | sanctions screening is a mock; "cleared" is meaningless | High | new | BLOCKED (provider choice) |
| KYC-08 | KYC provider calls and failures are not recorded (`verification_attempts`, `identity_audit_logs` unused; no provider_call telemetry) | Medium | new | OPEN |
| KYC-09 | no pending, timeout, expiry/refresh or generic manual-review state | Medium | new | OPEN |
| KYC-10 | no retention schedule for identity data | Medium (legal) | register line 84 | OPEN, needs counsel |
| KYC-11 | no per-user cap on verification calls; per-IP limiter throttles genuine users; provider cost exposure; database text returned on the liveness write error | Medium | new | OPEN |
| KYC-12 | tier 1 and the `kyc_verified` referral reward are granted at BVN/NIN time, before liveness | Medium | new (links FI-026) | OPEN |
| KYC-13 | `documentNumber` stored raw if supplied; document review has no evidence rule | Low-Medium | new | OPEN |
| KYC-14 | effect of account deletion on claims, checks, consents, documents unverified | Medium | new | OPEN |
| KYC-15 | VFD KYC live mode not built; BVN-or-NIN flow vs VFD ₦100 BVN+NIN mandatory; image match absent; contract unknown | Critical for launch | LR-004 | BLOCKED — PRODUCTION API REQUIRED |
| KYC-16 | consent: policy version supplied by the client; no separate biometric/liveness consent; no withdrawal flow | Medium (legal) | new | OPEN |
| KYC-17 | no operating model: 7 open identity conflict cases, no owner or hours (support has the same gap, FI-055) | Medium | new | OPEN |
| KYC-18 | Chiuba-dev data: 3 real divergent profiles, 225 seeded divergences, 195 ZZ_TEST tier >= 1 without verified identity, 3,855 ZZ_TEST rows verified at tier 0 | Low | new | documented, not repaired |
| KYC-19 | production never inspected (X-17); privilege, policy and gate state unverified | High (unknown) | existing X-17 | BLOCKED — PRODUCTION API REQUIRED |
| KYC-20 | mock mode is the default when the variable is unset (guard refuses it in production) | Low | new | CLOSED by guard; keep the guard |
Critical: KYC-15 (no real verification). High: KYC-01, 02, 03, 04, 07, 19, FI-013, FI-026. Medium: the rest. Low: KYC-18, 20.

## 2. Dimensions
| # | Dimension | Implementation and evidence | Limits | Risk | Required before closure | Status |
|---|---|---|---|---|---|---|
| 1 | Identity accuracy | provider name stored; no name/DOB cross-check; mock returns a fixed name | accuracy unprovable without the provider; self-declared fields mixed with verified | High | real provider; verified/declared separation; correction process | BLOCKED — PRODUCTION API REQUIRED |
| 2 | Verification authenticity | provider reference stored; no response authenticity check | contract unknown | High | contract tests, signature/shape validation | BLOCKED — PRODUCTION API REQUIRED |
| 3 | Liveness and fraud resistance | route, JPEG checks, rules gate, device binding (tested) | mock accepts any image; match score unused; thresholds unwired | High | real liveness + image match, thresholds, retry limits | BLOCKED — PRODUCTION API REQUIRED |
| 4 | Data confidentiality | raw numbers/selfies not stored or logged; RLS and privileges | unkeyed hashes; no field encryption; no access log | High | keyed hashing; access logging | PARTIAL |
| 5 | Data integrity | uniqueness registry; checked `identity_verification` write | verified facts mutable; no history | High | immutability triggers/history; correction process | PARTIAL |
| 6 | Database consistency and atomicity | atomic function designed and tested (disposable) | not installed; 3 live divergences; events/rewards unguarded | High | install pair after route change | IMPLEMENTED — NOT VERIFIED (design), OPEN (live) |
| 7 | Provider reliability | none to judge | no timeout, retry, outage, attempt record or alert | High | adapter hardening with provider contract | BLOCKED — PRODUCTION API REQUIRED |
| 8 | Regulatory and privacy readiness | consent before account; deletion guard | no DPIA, retention, breach procedure; limits not confirmed | High | counsel review and decisions D-K6, D-K4 | OPEN |
| 9 | Customer experience | resume, clear refusal messages, conflict handled quietly | retry on provider failure only; no pending/refresh states; per-IP throttling; no explanation of review | Medium | status model and messages | PARTIAL |
| 10 | Operational support | admin review route and documents queue; conflict review route | no owner, hours or playbook; support unrun (FI-055) | Medium | minimum operating model (section 5) | OPEN |
| 11 | Monitoring and incident response | monitor F17 (divergence) exists; reminders job | no KYC failure alerts; scheduler not running on a host | Medium | KYC metrics and alerts on a running runtime | OPEN |
| 12 | Backup and recovery | verified encrypted backups of Chiuba-dev | identity data classification not applied; hosted backups/PITR absent; custody open | Medium | covered by the Stage 4 backup track (D-MF-61) | DEFERRED (pre-launch) |

## 3. What works and is verified (so it is not re-done)
Uniqueness registry (catalog-verified); consent before account creation; liveness and identity order enforced server-side; money gate requires liveness; B-SEC-01 privilege fix; no identity values in logs; mock guard in production; Stage 4 end-to-end mock onboarding (5 accounts, tier 1, claims written).

## 4. Why the happy path is not enough
Every step that makes KYC trustworthy (the real provider's answer, the real watchlist, a name that cannot be changed, a tier that always matches its evidence) is either mock, absent, or unprotected.

## 5. Minimum viable operating model (solo founder, initial launch)
- **One review queue, one person, one daily slot:** identity conflicts (`identity_conflict_cases`), sanctions holds, rejected verifications, document reviews. Target: first response within one working day; every decision recorded with reason in `kyc_actions`.
- **No second compliance hire needed at launch if:** onboarding is capped at Tier 1 (no manual Tier 2/3 approvals), new-customer volume is small and capped, and the provider returns clear pass/fail.
- **Customer messages:** three statuses only (verified, we are checking, we couldn't verify), each with what to do next.
- **Alerts to the founder:** verification failure rate, provider outage, conflict created, divergence monitor F17 non-zero.
- **Tier 2/3 stays off** until D-K7 is decided and a reviewer other than the approver exists.
- **Incident:** identity data breach procedure with the NDPC 72-hour clock (counsel to confirm), provider outage fallback (pause new signups, never fall back to mock).
- **Recovery/revocation:** `kyc_actions` trail; revoke an approval by a recorded reverse decision, never by direct edit.


> Status note 2026-11-30: statuses in this document are superseded by CHIUBA_KYC_STAGE1_FINDINGS_REGISTER.md (the single source of truth). Content is kept as history.
