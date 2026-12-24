# CHIUBA KYC Stage 3 — exact founder decisions for D-S3-04, D-S3-08, D-S3-10, D-S3-12 (prepared 2026-12-01)
Status of all four: **AWAITING FOUNDER** (register unchanged). Each section gives the options, my recommendation, what each choice causes, and what must exist first. Nothing is started; nothing irreversible is assumed.

## D-S3-04 — field encryption of name, date of birth and document number
Today: readable inside the database; protected by platform encryption at rest (not independently verified), row-level security, and, since Batch 4, audited, reason-gated staff access that never shows full numbers in lists.
| Option | Effect | Cost / risk | Needs first |
|---|---|---|---|
| **A (recommended for launch)** accept platform encryption plus access control; verify the host's encryption at rest in writing; revisit after launch | no code change; nothing becomes unreadable by mistake | a database owner or backup holder can read the fields | production host chosen; written host statement; counsel Q on data class |
| B encrypt `document_number` and date of birth in the application (envelope encryption, per-field keys, a blind index for lookups) | database readers see ciphertext | migration with backfill; key loss makes data unrecoverable; search and the erasure framework need changes | production secret store (same as Batch 5), custody and rotation, backup first, tests, counsel |
| C encrypt everything including name | strongest | breaks name search, sanctions screening input, support tools | all of B plus product decisions |
**Decision needed:** A, B or C, and the date to revisit. **Blocks:** launch only if you choose B/C.

## D-S3-08 — consent design
Today: the app may omit the policy version and the server records `1.0.0`; no separate consent for biometrics (liveness); no withdrawal.
Recommended: one consent record per purpose (terms, privacy notice, liveness/biometric processing, marketing), the version and wording id chosen by the **server** from the published text, an explicit app prompt for liveness before the camera opens, a withdrawal action that stops future processing but never deletes protected records, and a server refusal when the version is missing.
**Needs first:** counsel's answers to Q7 and Q17 (wording and whether separate biometric consent is required); an app change and a device test. **Decision needed:** approve the per-purpose model, and whether liveness consent is mandatory before the camera. **Blocks:** launch (consent before account creation is already enforced; the default version is the gap).

## D-S3-10 — backup custody
Today: backups are GnuPG streams verified by checksum (BKP-07 to BKP-11 integrity-verified, restore not verified); one passphrase file; October files decryptable only by you; no copy off this laptop.
Recommended: (1) two named custodians besides you, each holding an encrypted copy of the newest dump on separate media, none holding the passphrase; (2) the passphrase sealed in two places (you and one trusted person) with a written recovery rule; (3) a quarterly restore drill into a disposable database, recorded; (4) hosted point-in-time recovery on production (Stage 1 launch blocker).
**Decision needed:** the custodians' names, the places, the drill owner. **Blocks:** Batch 0 closure and launch.

## D-S3-12 — incident response for identity-data compromise
Today: no runbook; no way to revoke a customer's sessions or devices.
Plan once decided: (1) detect and declare (who, how); (2) contain: rotate service and hash keys (new version N+1), disable the affected route or provider; (3) preserve evidence (audit and backups); (4) **session and device revocation** (does not exist: an engineering task to build and test before launch); (5) notify: regulator, partner bank, VFD and customers within counsel's deadlines (Q10, VFD DPA); (6) force re-verification of affected customers; (7) review.
**Needs first:** VFD's DPA breach terms, counsel Q10, the revocation capability, named incident owner and deputy. **Decision needed:** incident owner and deputy, and approval to build session/device revocation. **Blocks:** launch.



## Closure reconciliation (2026-12-01) — classification
**Authority:** the section "KYC STAGES 3 AND 4 — IMPLEMENTATION CLOSURE AND DEFERRED-DEPENDENCIES RECORD" in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This document holds evidence only and carries no competing decision record.
Status convention: **IC** implementation closed; **OV** operational validation outstanding; **ED** deferred, external provider or production dependency; **PR** production readiness (not claimed).
- **Stage 3:** IC for the internal scope; Batches 3 and 4 remain CLOSED. Outstanding: OV (October decrypt, two off-laptop copies, custodians, BKP-10 restore test, audit-alert delivery); ED (production host, secret store, key custody, counsel answers, VFD items X-VFD-01 to 06); D-S3-04/08/10/12 AWAITING FOUNDER (D-S3-10 and D-S3-12 are launch gates). BKP-07 to BKP-11 remain INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED.
- **Stage 4:** IC for the internal scope; KYC-12 CLOSED for sequencing only. Outstanding: OV (device test not performed; independent reviewer not appointed; enhanced correction controls not built; four-eyes not claimed); ED (VFD thresholds and retry numbers, X-VFD-01/02). D-K8 and D-K9 principles unchanged.
- **Not claimed:** production readiness, restore, alert delivery, legal approval, provider integration, device verification.
- **Blocks programme progression:** none of the above. Hosted history re-verified at 266 (latest `20261203170000`).
