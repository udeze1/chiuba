> **ARCHIVAL (2026-11-30):** Stage 1 record; its decision ids are indexed in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` (Part 3). Kept unchanged below.

# KYC Stage 1 — 6. Founder decisions register (2026-11-30)

Only decisions that govern the KYC workstream. Unrelated decisions stay in `FOUNDER_DECISION_REGISTER.md`. IDs are quoted from the registers; D-K1 to D-K10 are the audit's proposed numbering for open KYC decisions (not founder-assigned).

## A. Confirmed decisions (do not reopen without new provider evidence)
| Decision | Source | Effect |
|---|---|---|
| Onboarding accepts BVN OR NIN; both not mandatory | Stage 1 instruction 2026-11-30 | closes the audit's BVN-or-NIN doubt |
| ₦230 per customer for the full onboarding package (VFD BVN/NIN creation + liveness + image match; all-VFD, no Mono) | memory decision 2026-09-24; confirmed Stage 1 | do not re-litigate |
| VFD sandbox is unstable; complete internal readiness before requesting production API; VFD will test against production | Stage 1 instruction | drives internal-first sequencing |
| Failed identity verification is escalated and communicated to VFD; never silently approved | Stage 1 instruction | requirement KYC-21 |
| D-MF-42: KYC (OW-79, D-MF-37, LR-018 to LR-021) is a separate subsequent workstream; evidence preserved | `FOUNDER_DECISION_REGISTER.md` Day 9 | this workstream |
| One verified BVN and one NIN per Chiuba account; conflicts never merged or revealed; manual review | header of `20261108140000_identity_claims.sql` ("founder-approved rule"); installed | closed as a rule |
| B-SEC-01 privilege fix | register, applied 2026-11-06 | closed on Chiuba-dev |
| Production is built fresh from the fixed baseline (no legacy migration of test data) | register notes (FI-014, LR-021) | affects D-K2 |
| Verified facts are kept separate from calculated Financial Identity (FD-04, D-S2-10) | register | interface only |
| Frozen baseline: Auth/KYC code changes need a bug or dependent feature and explicit approval | CLAUDE.md section 17 | every fix needs approval |
| Stage 4: admission deferred to real-device testing; admission switches untouched | Stage 4 closure | not KYC; do not touch |

## B. Decisions still outstanding (material to the KYC work)
| ID | Decision | Needed for | Options in brief |
|---|---|---|---|
| D-MF-37 / D-K1 | approve the atomic KYC route change (four sites), the function, the lock (after), and whether to repair the 3 divergent profiles (LR-021) | FI-013, FI-026, KYC-04 | route + function + later lock (recommended); route + function only; defer |
| D-K2 | keyed hashing of BVN/NIN (register line 84, "BVN / NIN hash decision") | KYC-01, H-U1 | keyed for all new claims from the start in production (no legacy there); dual lookup for Chiuba-dev; keep plain |
| D-K3 | verified legal name immutable and used as payee name; nickname separate | KYC-02 | immutable (recommended); editable with re-verification; status quo |
| D-K4 | correction process for verified identity | KYC-02 | staff-reviewed with before/after and evidence |
| D-K5 | tier 0 and liveness-before-tier/reward policy | KYC-06, KYC-12 | tier 0 cannot move money (recommended) |
| D-K6 | retention and deletion of identity records (counsel; AML period unconfirmed) | KYC-10, KYC-14 | schedule per record type |
| D-K7 | Tier 2/3 evidence rules and four-eyes | KYC-04, KYC-13 | require reviewed document and second approver for Tier 3; keep Tier 2/3 off at launch |
| D-K8 | liveness and match thresholds, retry limits, marginal-match handling | KYC-03, KYC-09 | after VFD scales are known; fail-closed when unset |
| D-K9 | per-user caps on verification calls and cost ceiling | KYC-11 | per-user daily cap |
| D-K10 | review operating model (owner, hours, SLA); handling of the 7 historical conflict cases | KYC-17, H-U2 | one daily slot; close or keep the test cases |
| D-K11 (new) | what the "escalation to VFD" contains and through which channel (email, ticket, portal), with what customer wording | KYC-21 | needs VFD's process; internal record can be prepared first |
| D-K12 (new) | approval to commit the untracked KYC package to Git (pair files, OW-69 spec, plan, tests, audit documents) | KYC-22 | commit to a KYC branch, or leave |
| (existing) D-MF-29 | operating-account floor and budget (gates reward payments) | FI-026 reward context | only if a `kyc_verified` reward is ever wanted |

## C. Decisions that should NOT be reopened in this workstream
BVN-or-NIN; ₦230 economics; all-VFD provider; the uniqueness rule; D-MF-42 sequencing; the Trust, TrustScore and Financial Identity designs; Stage 4 admission deferral; the 36-payout track.
