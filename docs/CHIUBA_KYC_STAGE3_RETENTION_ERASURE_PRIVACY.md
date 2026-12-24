# CHIUBA KYC Stage 3 — Batch 6: retention, erasure and privacy (engineering position, 2026-12-01)

Status: **PARTIAL — engineering controls VERIFIED; every counsel-dependent item BLOCKED on counsel.** This document is engineering evidence, not legal advice. It does not claim legal compliance.

## 1. Words used (they are not interchangeable)
| Term | Meaning in Chiuba | Where it happens |
|---|---|---|
| **Account deletion (customer closure)** | the customer closes the account: personal profile fields cleared, phone replaced by a tombstone, wallet account closed. Soft: **no row is removed** | `DELETE /auth/account` → `delete_user_account()` after `accountDeletionGuard` (balance, in-flight money, group obligations, open disputes, Suspense items) |
| **Erasure (anonymisation on lawful request)** | staff-approved removal of listed personal columns on `users` and `profiles` only; every other record kept | `/admin/retention/erasures/*` → `plan_erasure` / `erasure_blockers` / `execute_erasure` → `anonymise_personal_data` |
| **Hard deletion** | removing a row. **Refused** for protected identity records (Batch 1 triggers; `auth.users`/`users` deletes that would cascade into them are refused too) | not available to any role |
| **Claim protection / duplicate prevention** | the one-way BVN/NIN fingerprint and its owner link in `identity_claims` stay so one number cannot be registered twice | `identity_claims` (kept by erasure and by account deletion) |
| **Legal retention** | records the law may require Chiuba to keep (ledger, transactions, STR, AML, KYC evidence, audit) | never erased by any path; periods are **not decided** |
| **Legal hold** | a staff-placed freeze that blocks erasure for a user, a transaction or all evidence | `/admin/retention/holds` |
Distinctions that matter: erasing personal columns is not deleting records; account deletion is not erasure (it clears the same kind of columns but is customer-initiated, guarded by money checks and has no second person); claim protection is a fraud-prevention control and its lawful basis is a counsel question; keeping a hash is not keeping the number.

## 2. What exists and was verified (no code was needed to meet the Batch 6 controls; tests were added)
- **Permissions** — `view_retention`, `manage_retention`, `manage_legal_holds`, `approve_erasure`. The last three are founder-only (held through the break-glass `founder_owner` role; named roles cannot hold them; verified by `admin-permission-coverage`). New route test `retention-erasure-routes.isolated.test.ts` **19/19**: each action needs its own permission (an identity reviewer, a viewer and an unrelated role are refused), the founder wildcard passes.
- **Two people and a reason** — a request needs `manage_retention` and a reason of 10+ characters; approval needs `approve_erasure`, a recent request (7-day window), and **a different person**; the database re-checks both people and the reason; every step is a REQUIRED audit write (503 `AUDIT_UNAVAILABLE` and nothing happens if the audit cannot be written; tested). A hold cannot be released by the person who placed it.
- **Blockers** — legal hold, non-zero balance, in-flight transaction, open AML case, **any** STR report on file, open audit discrepancy, open recovery case; a blocked attempt is recorded (`erasure_operations`, audit) and changes nothing.
- **Scratch-database proof** (`b6_erasure_tests.sql`, rolled back; `b6_erasure_tests_result.txt`): short reason refused; same person refused; a hold blocks and the personal data is untouched; a non-zero balance blocks; with no blockers it completes and **every protected row is kept** (identity claims, KYC profile, KYC actions, consents, identity verification, identity documents, BVN checks, transactions, accounts — row counts equal before/after); the BVN fingerprint and its version are unchanged (also compatible with the Batch 5 hash-protection trigger); the claim still blocks the number; the name is cleared; a repeated erasure is harmless; both operations are recorded.
- **Hosted (Chiuba-dev):** the existing framework is installed, 0 erasures and 0 legal holds have ever been recorded; the read-only `plan_erasure` for a synthetic customer says: anonymise `profiles` (full name, date of birth, gender, address, photo, occupation, phone) and `users` (phone, email); retain audit/evidence, **the BVN/NIN fingerprints "pending a legal decision"**, and ledger/transactions. No erasure was executed on hosted (irreversible; not approved).
- **No retention period is applied by any code** (source guard): the 18 `data_retention_policies` rows are labels marked `provisional` / `legal_review_status unconfirmed`; no job reads a period or acts on `action_on_expiry`; the policy route can change only the minimum, the review status and the notes. The periods in those rows (for example five years, 365 days) were entered earlier as working assumptions and are **not decisions**.

## 3. Gaps found (stated, not hidden)
1. **Identity documents and support attachments are not touched by erasure.** The `identity_documents` row (document type, **ID number**, storage path) and the file in the private bucket, and ticket attachments, remain after an erasure. Whether and when they may be deleted is counsel question 5. Engineering cannot safely add deletion until that is answered. (Staff access to them is now controlled: Batch 4.)
2. **Account deletion (`delete_user_account`) clears the profile BVN/NIN fingerprints but leaves the claim**, so the same person cannot re-register the number; erasure keeps both. The two paths therefore differ on the profile fingerprint. Which is right is a counsel question (2 and the addendum on two deletion paths); not changed.
3. `identity_claims` and `identity_conflict_cases` immutability triggers (Batch 1 rows 3-4) are **not installed** because the claim release/retention answer decides what they must allow.
4. Two-person erasure cannot be satisfied today by two real people (one holder of all authority); the code enforces it and nothing has been run. Any real erasure needs a named second approver (founder action; no second reviewer is assumed).
5. Backups hold erased data until they age out; `reapply_erasures()` exists as the post-restore control; counsel question 8 decides whether it is acceptable.

## 4. Counsel dependency register (all BLOCKED until actual legal guidance exists)
Counsel brief: `CHIUBA_KYC_STAGE3_COUNSEL_BRIEF.md` (11 questions + addendum Q12-14, two deletion paths). **Delivery status: not sent by Claude** — the brief must go through the founder's channel; no send is recorded. Nothing below is implemented or assumed.
| # | Topic | Blocked engineering | Interim safe behaviour (today) |
|---|---|---|---|
| 1 | KYC evidence retention period and start date | any retention job or deletion | nothing is deleted; no period applied |
| 2 | Keeping the claim/fingerprint after closure; override by erasure | claim immutability triggers, claim release rules, erasure of claims | claim kept; erasure and deletion do not touch it |
| 3 | Fields to anonymise and keep for closed accounts | changing the anonymised column list | current seven profile + two user columns |
| 4 | Sanctions/STR retention and tipping-off | erasure responses for flagged customers | any STR on file blocks erasure |
| 5 | Identity documents, files, support attachments | deleting files/rows, expiry jobs | kept; staff access audited and reasoned |
| 6 | Audit retention; anonymising audit rows | audit pruning | append-only, never pruned |
| 7 | Consent / biometrics (liveness selfie) | biometric retention wording | no biometric retention rule is applied by any code |
| 8 | Backups and erased data | backup pruning | encrypted backups kept; `reapply_erasures()` available |
| 9 | Keyed fingerprint as personal data; privacy sentence | publishing the sentence; Batch 5 activation wording | sentence not published; Batch 5 dormant |
| 10 | Regulator/partner obligations, breach timelines | notification workflows | none built |
| 11 | Customer request process and time limits | self-service access/erasure flows | staff-only two-person path |
| 12-14 | Two deletion paths; lost-number path; claim handling | harmonising the two paths | unchanged |
Founder action: send the brief; record the date and counsel's written answers in the register; name a second approver before any real erasure. **Blocks next batch: no. Blocks production readiness: yes** (a lawful basis for the fingerprint and the retention schedule are launch prerequisites).
