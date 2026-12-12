> **SUPERSEDED (2026-11-30):** the authoritative record is `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This document is kept unchanged below as history; do not update it.

# KYC Stage 2 — outstanding founder decisions and external blockers (2026-11-30)

## Decisions and approvals needed to finish Stage 2's own scope
| Item | Needed to | If not given |
|---|---|---|
| A-1 approve installing the function migration (fresh backup first) | move FI-013, FI-026 and OW-69 from IMPLEMENTED — NOT VERIFIED to CLOSED | routes keep using the checked, non-atomic fallback |
| A-2 / A-3 commit approvals for the exact Stage 2 code and KYC package | stop depending on one machine's untracked files (KYC-22) | package stays untracked |
| A-5 repair of the 3 historical profiles (LR-021) | remove the only real dashboard divergence | stays visible, harmless (limits read `kyc_profiles`) |
| A-6 resolution of the 7 historical conflict cases | close H-U2 | cases stay open (test data) |
| A-8 deletion of local disposable databases | tidy the machine | they remain |

## Decisions that belong to later stages (not blocking Stage 2)
D-K2 keyed hashing; D-K3 and D-K4 verified name and correction; D-K5 tier 0 and reward timing (KYC-06, KYC-12); D-K6 retention; D-K7 evidence for Tier 2 and 3 (KYC-04 remainder); D-K8 thresholds; D-K9 caps; D-K10 operating model; D-K11 escalation channel to VFD; D-K12 commit approval for the wider package.

## External blockers (unchanged by Stage 2)
VFD production API access and the real KYC, liveness and image-match contract (KYC-15); a real sanctions provider (KYC-07); production inspection (KYC-19). Mock tests are not evidence of real verification.

## Fixed (not reopened)
BVN or NIN; ₦230 per customer; failed verification never silently approved; tier limits and permissions unchanged; the active first-contribution referral policy untouched; the inactive `kyc_verified` policy not activated.
