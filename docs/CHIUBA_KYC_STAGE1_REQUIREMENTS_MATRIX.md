# KYC Stage 1 — 3. Requirements matrix (2026-11-30)

## 1. Recovery of the original requirements
Searched (all read-only): docs (all folders), supabase proposed and migrations, chiuba-tools, Downloads/Documents/Desktop (names), Claude memory, the full programme transcript, all registers. No file exists that is the "original KYC workstream export". **Unavailable:** any requirement list authored in that export itself. **Recoverable from existing records** (and therefore labelled O = original requirement from a record, A = later audit recommendation, F = founder context supplied in Stage 1):

| Req | Statement | Class | Recovered from |
|---|---|---|---|
| O-1 | KYC is a separate workstream after Money Movement; KYC items OW-79, D-MF-37, LR-018 to LR-021 are carried | O | D-MF-42 |
| O-2 | tier and verification status are written atomically and audited; a failed write is never silent; event and reward only on a real state change, once | O | FI-013, OW-69, D-MF-37, Day 8 plan K1-K11, LR-018/019 |
| O-3 | tier/status direct writes are locked after the routes call the atomic function (never before) | O | LR-020, OW-69 |
| O-4 | one verified BVN and one NIN per account; conflicts never merged, never reveal the holder, go to manual review | O | `20261108140000_identity_claims` header ("founder-approved rule") |
| O-5 | customers cannot edit their own KYC tier, status or recovery contact | O | B-SEC-01 / FI-014 |
| O-6 | real identity verification (BVN, NIN, liveness) through the real provider with CBN liveness evidence before launch | O | LR-004, memory (CBN circular 12 March 2026) |
| O-7 | liveness before an online account can move money; order enforced server-side | O | `rules.ts` Rule 0.5, `verify-liveness` and `set-pin` comments |
| O-8 | sanctions/watchlist screening before any tier is granted, on the provider-verified legal name | O | `sanctionsScreening.ts` comments, AML pipeline |
| O-9 | verified facts are kept separate from calculated financial identity | O | FD-04, D-S2-10, `financialIdentityRecord.ts` |
| O-10 | consent recorded before account records exist; marketing consent never bundled | O | `verify-identity` comments |
| O-11 | the raw BVN/NIN is never stored; hash only | O | CLAUDE.md section 17, Privacy Policy section 2 |
| O-12 | identity hash "never recoverable"; keyed hashing, retention and the BVN/NIN hash decision need legal confirmation (open) | O (open) | INITIAL_RISK_ASSESSMENT F1, `FOUNDER_DECISION_REGISTER.md` line 84 |
| O-13 | all-VFD provider for individual KYC (₦230) | O | memory decision 2026-09-24; confirmed in F-1 |
| F-1 | BVN or NIN accepted (not both); ₦230 per customer for the full package | F | Stage 1 instruction |
| F-2 | VFD sandbox unstable; internal readiness first; VFD will test on production; no production API yet | F | Stage 1 instruction |
| F-3 | failed verification is escalated and communicated to VFD; never silent approval | F | Stage 1 instruction |
| A-* | all KYC-01 to KYC-23 findings below are audit recommendations (A), not original requirements, except where a source column says otherwise | A | the eight audit documents |

## 2. Consolidated map: requirement to finding to current state
| Req | Findings that cover it | Current state (verified in Stage 1) |
|---|---|---|
| O-1 | n/a | satisfied: no KYC change during Stage 4 |
| O-2 | FI-013, FI-026, KYC-04, KYC-12, KYC-22, KYC-23 | NOT MET: 4 sites unchanged; 3 divergent mock-verified profiles; function not installed |
| O-3 | KYC-04 | NOT MET: lock not installed; correct to defer until O-2 |
| O-4 | H-U1 (uniqueness), KYC-01 | PARTIALLY MET: installed and atomic by constraint; only `verify-identity` uses it (the only identifier writer); 7 historical cases open; hash unkeyed; hosted concurrent test missing |
| O-5 | FI-014, KYC-05 | MET on Chiuba-dev (18 KYC-related tables, all anon/authenticated privileges false); production unverified (KYC-19); defence in depth thin (KYC-05) |
| O-6 | KYC-03, KYC-07, KYC-15, KYC-21 | NOT MET: mock; provider contract unknown; blocked by production API access |
| O-7 | KYC-06, KYC-12 | MET for the order and the money gate (selfie_verified); tier 0 and reward timing gaps |
| O-8 | KYC-07 | NOT MET in substance: mock provider |
| O-9 | H-F1 | MET in code (verified facts section); not verified on a live record |
| O-10 | KYC-16 | PARTIALLY MET: recorded before account; policy version client-supplied; no biometric consent |
| O-11 | KYC-01 | MET (no raw storage found in code, logs or tables) |
| O-12 | KYC-01, KYC-10 | NOT MET: unkeyed; retention undefined; decision open |
| O-13 / F-1 | KYC-15 | decision CONFIRMED; implementation absent |
| F-2 | KYC-15, KYC-19 | CONFIRMED context; drives the internal-readiness stages |
| F-3 | KYC-21, KYC-08, KYC-17 | NOT MET: no failure record or escalation path; the code never auto-approves on provider failure (422/500, nothing created, tier not granted), but an admin approval can grant tiers without evidence (KYC-04) |
| (audit) | KYC-02, 08, 09, 11, 13, 14, 17, 18, 20 | see the findings register |
