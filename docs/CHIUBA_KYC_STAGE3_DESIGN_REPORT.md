# KYC Stage 3 — design preparation: consolidated decision report (2026-11-30)

> **REVISION 2 (2026-11-30) at the end of this document extends and supersedes sections 1–7 where they differ** (audit tiers A/B/C, corrected permission lists, file-by-file backup disposition, 13-table inventory, access-path design, implementation order, checklist).

**Nature of this document:** design recommendations and evidence only. **Nothing was implemented, installed, generated, rewritten, deleted, staged, committed or written to Chiuba-dev.** Every inspection was read-only. Decisions that need your approval are collected in section 8 and in the central register (Part 2); recommendations here are not decisions.
**Corrections to numbers quoted earlier:** `bvn_checks` now holds **36** rows (33 before the A-9 test runs added three); `logAdminAction(` appears 71 times in `backend/src`, of which about 66 are executable calls (5 are comments) — the earlier "72" also counted the function definition.

---
## 1. D-S3-02 — backups and the plaintext review

### What is in the backups folder (`C:\Users\DELL\chiuba-backups`), checked read-only
| Item | What it is | Exposure | Duplicated elsewhere? | Needed? |
|---|---|---|---|---|
| `chiuba-dev-public-2026-10-26.dump` (24 MB) + `.sha256`, `MANIFEST`, `table-counts` | **PLAINTEXT** custom-format dump of schema `public`, 148 tables, 331,724 rows (accounts, ledger, identity hashes, claims, consent, support data); sha256 `5adeca2f…973a` matches its recorded value | readable by SYSTEM, Administrators and the local user | encrypted twin `encrypted\chiuba-dev-public-2026-10-26.dump.gpg`; a second encrypted dump of 27 October; newer verified encrypted backups | historical only (see coverage below) |
| `superseded-incomplete-dump.partial` (16 MB, 26 Oct 20:12) | a **plaintext, incomplete** PostgreSQL custom dump (header `PGDMP`), earlier attempt superseded by the full dump | same | no complete copy by design; its data is a subset of the 26 Oct dump | no |
| `chiuba-all-refs-2026-10-07.bundle` (3.3 MB) | Git bundle, 14 refs | source code only | **all 14 tips exist in the current repository** | no (recoverable from the repo) |
| `chiuba-pre-history-clean-2026-10-27.bundle` (0.9 MB) + encrypted copy | Git bundle, one HEAD `7f98a427…` | source code only | **that commit exists in the repository** (122 commits reachable) | no, unless repository history is rewritten |
| `chiuba-uncommitted-worktree-2026-10-07.tar.gz` | 29 uncommitted files of 7 Oct: app screens (`src/screens/onboarding/*`, `src/lib/*`), `backend/src/routes/utilities.ts`, VFD bills documents, **`.mcp.json`**, `app.json`, `eas.json`, `package.json` | `.mcp.json` may hold tool credentials (not opened) | files are presumably in later commits; not verified file by file | **needs a decision**: treat as sensitive until `.mcp.json` is checked |
| `encrypted\` (4 `.gpg` files + manifests + sums) | encrypted dumps of 26 and 27 Oct, a storage archive (23 files, 10 MB) and the encrypted bundle | protected by an owner-held passphrase | — | the 27 Oct **storage archive is the only backup of the storage objects** |
| `superseded-2026-10-30` (13 KB) | copies of one proposed migration | none | in the repository | no |

### Coverage comparison, old versus newer (a newer date alone is not the test)
| Test | October 26 dump | BKP-2026-11-30-04 (newest) | Conclusion |
|---|---|---|---|
| Tables | 148 | 195 | no table lost: 0 tables present in October are missing now; 47 new |
| Rows | 331,724 | 352,214 | one table smaller: `device_request_nonces` 95 → 23 (routine nonce cleanup) |
| Append-only evidence (ledger, audit, events, admin actions) | state at 26 Oct | superset | newer backup contains all of it |
| Mutable rows (profiles, KYC tier/status, claims) | the October values | current values | **October holds older versions that newer backups do not** (needed only to investigate a past dispute) |
| Integrity | recorded hash matches the plaintext file; encrypted twin cannot be opened here | encrypted hash verified, decrypted-stream hash equals the recorded one, 195 table-data entries readable | newest is the better verified |
| Recoverability | restore tested 2026-10-26 (148 table counts identical) | restore proved on BKP-2026-11-30-02 (fresh restore, OW-69 45/45) and counts equal live | both proven; newest proven more recently |
| Storage objects | in the 27 Oct archive (23 files) | **not included** | gap: newer backups do not copy storage |
| Auth users and passwords | not covered | not covered | gap in every backup |

### Controlled decrypt test for the owner (I cannot do this: the October passphrase is not on this machine)
Run in a terminal on this computer; the passphrase is typed at the prompt and must not be saved anywhere:
1. `gpg -d "C:\Users\DELL\chiuba-backups\encrypted\chiuba-dev-public-2026-10-26.dump.gpg" | sha256sum` — expected `5adeca2f2c2f3e40a829504ac3922aa71a1ecfd3524cb8bb47e067d438bd973a` (an empty-input hash `e3b0c442…` means the passphrase is wrong).
2. `gpg -d … | pg_restore -l | grep -c "TABLE DATA"` — expected **148**.
3. Restore into a throw-away local database and compare the table counts with `chiuba-backups\chiuba-dev-public-2026-10-26.table-counts.txt` (I can run steps 2–3 for you once the decrypt works, using a stream so no plaintext is written).
4. Repeat 1–2 for `chiuba-pjvspgmc-public-2026-10-27.dump.gpg` (expected plaintext sha256 `e083e0d02f89f63c20ce5ac578f796026a28d6cbfbc24f79af9d8143efdd9d71`) and the storage archive (`f64f30e6…b91a`).
Record the result in the register. Only then can deletion be requested.

### Outstanding risks before any deletion request
(a) the October passphrase is unproven on this machine and a single owner-held secret; (b) the storage archive is the only copy of the storage objects; (c) deleting the plaintext also needs a decision on the 16 MB partial dump; (d) the `.mcp.json` inside the worktree archive; (e) October mutable-row history would be lost if no encrypted copy decrypts; (f) a plaintext copy of identity hashes remains until deletion.
**Design recommendation:** do the owner decrypt test first; if it passes, delete the full plaintext dump and the partial dump together, keep the encrypted set, and add a storage-object copy to the routine backup. **Needs your approval:** the deletion itself, and the decision on the worktree archive.

---
## 2. D-S3-01 — keyed hashing design (no secret generated, nothing installed)

### Facts
Hashing today: `crypto.createHash("sha256").update(value)` (`routes/auth.ts:236`), unkeyed. Raw BVN/NIN are never stored, so **an existing hash cannot be converted into a keyed hash** (the number is needed to compute it). Hash-bearing rows on Chiuba-dev: `profiles.bvn_hash` 36 and `nin_hash` 0; `bvn_checks` 36; `nin_checks` 0; `identity_claims` 31 (31 BVN, 2 held with no owner); `identity_conflict_cases` 9 (they carry the same hash). Constraints that depend on the hash: `identity_claims_one_owner_per_identifier` UNIQUE (`identifier_type`, `identifier_hash`) and `identity_conflict_one_open` (partial unique including the hash). Code touching hash columns: `lib/kycDecision.ts`, `routes/auth.ts`, `routes/admin.ts`, `routes/adminRecovery.ts`, `routes/lostNumber.ts`, plus 7 test/script files. Backups also contain the old hashes.

### Proposed design
1. **Function:** `HMAC-SHA-256(pepper_vN, type || ":" || normalised number)`, hex, 64 characters (same shape as today, so no column change). Include the identifier type in the input to prevent cross-type collisions.
2. **Versioning:** add `hash_version smallint NOT NULL DEFAULT 1` to `identity_claims`, `profiles` (for `bvn_hash`/`nin_hash`), `identity_conflict_cases`, and the checks tables going forward. Version 1 = legacy SHA-256; version 2 = first pepper; version 3 = next rotation. The pepper itself is never in the database or the repository; a one-way **key check value** (HMAC of a fixed public string) is stored in this register so a recovered key can be proved correct without revealing it.
3. **Matching existing records without losing them (dual lookup):** when a customer presents a number the backend computes both the v2 HMAC and the legacy SHA-256. `claim_identity` (a new signature taking both) looks for the v2 value first, then the legacy value. If found by the legacy value and the owner is the same account, it **upgrades that claim, the profile hash and any open case in one transaction** to v2 and bumps `hash_version`; if the legacy value belongs to another account the normal conflict logic runs unchanged. Because the two forms never collide (different values) the unique index continues to work and a number cannot own two claims. Rows nobody re-presents stay at v1 and remain matchable.
4. **How the current rows migrate:** the 36 profile hashes, 36 `bvn_checks` and 31 claims are **not rewritten**: they cannot be. They are upgraded lazily, claim by claim, at the owner's next verification or recovery step. `bvn_checks` are historical evidence rows and stay unchanged (consistent with D-S3-03); new checks record v2. For the Chiuba-dev test data this is acceptable; for production, which has no legacy rows, **every claim starts at v2**, so there is no weak-hash exposure at all (this matches the earlier decision D-K2).
5. **Rotation:** a new pepper version is added; new hashes use it; presenting a number upgrades the matching row; old versions stay valid for lookup until a retirement date chosen by you. Rotate on suspected compromise or annually.
6. **Cut-over order (when approved):** migration adding columns and the new function with both lookups → deploy backend writing v2 → verify with synthetic accounts → later, optionally, a scheduled report of rows still at v1.

### Custody for a solo founder
- **Primary:** the pepper is a production secret in the hosting platform's encrypted secret store, readable only by the backend process; it is never in the repository, a `.env` committed to Git, logs or the database.
- **Independent recovery (two copies, different failure modes):** (1) an entry in your password manager (the vault is protected by your master secret and your recovery method); (2) a printed, sealed copy kept somewhere physically separate (a safe or bank deposit box). Optional upgrade: split into 3 shares, any 2 recover (Shamir), with one share held by a trusted person who cannot use it alone.
- **Recovery test:** once, before going live, and then every six months: retrieve the key from copy (2), compute the key check value and compare. Write the date and result in the register.
- **If the pepper is lost:** nothing is exposed, but every v2 claim becomes unmatchable; customers would have to re-verify (the raw number is not stored) and uniqueness protection would be rebuilt as they do. That is why two independent copies are non-negotiable.
- **If the pepper leaks:** the hashes are weak again for numbers an attacker can guess, so rotate (new version), force re-presentation over time, and treat it as an incident (D-S3-12).

### Rollback and recovery risks
Stop writing v2 and keep dual lookup: rows already upgraded to v2 **cannot be downgraded** (the number is needed), so rollback means "keep v2 rows, stop creating more"; the new function must keep the legacy path forever for v1 rows. Risks: a bug in normalisation (leading zeros, spaces) would make a customer look new and bypass uniqueness — mitigate with tests on a golden set of synthetic numbers; a key mismatch between environments (dev vs production) would invalidate matches — mitigate with the key check value; the backups taken before cut-over hold only v1 hashes. **Needs your approval:** where the pepper lives, the two custody copies and who holds them, the rotation rule, the cut-over, and the corrected policy wording (the privacy text says "never recoverable").

---
## 3. D-S3-03 — immutable and restricted records: complete proposed inventory
Principle used: **append-only plus traceable correction**, not "frozen". Corrections happen as new rows or through the audited functions. Existing protection: `admin_actions` and `audit_logs` are already append-only (`trg_…_append_only`, no-truncate, reserved-action guards) and `events` is protected; the tables below are not.

| Table (rows) | Why protect | Protect | Corrections that must stay possible | Existing writers (code / database functions) | Direct-write risk and dependencies | Proposed protection |
|---|---|---|---|---|---|---|
| `kyc_actions` (33) | the audit of every KYC decision | no UPDATE, no DELETE | none needed; a wrong decision is corrected by a new decision | function `apply_kyc_decision` only | trivial; blocks the TRUNCATE path too | append-only trigger (copy the `audit_logs` pattern) |
| `identity_audit_logs` (0) | intended identity audit trail, unused | no UPDATE, no DELETE | none | none (no writer exists) | decide whether to retire it in favour of `audit_logs` | append-only trigger or drop as redundant |
| `identity_claims` (31) | who owns which identifier | no DELETE; UPDATE only of `user_id`/`status`/`source` through the two functions | owner assignment through `resolve_identity_conflict` (`assign_held_to_claimant`); hash upgrade to a newer version (D-S3-01); erasure may need to release a claim | `claim_identity`, `resolve_identity_conflict` | any trigger must allow these two functions and the upgrade; tests in OW-69 and the claim race | trigger that refuses DELETE and refuses UPDATE unless run by the two functions or the upgrade function (use a session flag set by those functions) |
| `identity_conflict_cases` (9) | review queue and its outcomes | no DELETE; UPDATE only `status`, `outcome`, `resolved_*` once | resolution by `resolve_identity_conflict`; reopening is a new case | `claim_identity`, `resolve_identity_conflict` | the seven legacy cases stay open; do not alter them | trigger: only the open→resolved transition by the function; never DELETE |
| `kyc_profiles` (9,710) | verified tier/status record | tier and status only via the decision function (the A-7 lock); keep a history | tier/status through `apply_kyc_decision`; `approved_at` etc. maintained by it | `apply_kyc_decision`, `create_user_onboarding` | **fixtures and the sandbox test write directly (A-7 conditions)**; needs a history table (before/after) for a full trail — `kyc_actions` already records before/after | A-7 lock (column privileges) plus rely on `kyc_actions` as the history |
| `profiles` (9,710) | identity columns (`bvn_hash`, `nin_hash`, `date_of_birth`, verified name) beside many ordinary columns | protect only `bvn_hash`, `nin_hash`, `kyc_tier`, `kyc_status` (and the verified name once D-K3 decides) | decision function; hash upgrade; correction process for name/DOB through staff with before/after (D-K4); `anonymise_personal_data` for erasure | many (7 app writers incl. `routes/auth.ts`, `referrals`; functions `apply_kyc_decision`, `anonymise_personal_data`, `create_user_onboarding`, `complete_phone_change`, `finish_lost_number_completion`, `sync_profile_account_status`, `mark_account_test_origin`) | highest regression risk: ordinary profile updates (avatar, nickname, phone change) must keep working; column-level privileges, not row triggers | column-level REVOKE/GRANT on the four columns (the A-7 mechanism extended) |
| `bvn_checks` (36), `nin_checks` (0) | evidence of each provider check | no UPDATE, no DELETE | none (new check = new row) | `kycDecision.recordIdentityEvidence` (dynamic table) | the dedupe in that function uses "insert if absent": must not need UPDATE | append-only trigger |
| `identity_verification` (9,710) | per-customer verification flags and liveness score | flags may only go forward (false→true) and keep provider reference | provisioning and the liveness route set them; retry of a failed step must stay possible | `create_user_onboarding`; `routes/auth.ts` (313, 437, 880); dev-edition simulation | a strict "no UPDATE" would break the resume flow: use a trigger that refuses true→false and refuses deletion | monotone-update trigger |
| `identity_documents` (44) | submitted ID documents and their review | no DELETE; review fields set once by staff | `reviewed_at`/`status` update by the reviewer (`admin.ts:677`); customer insert (`auth.ts:1295`); erasure of `document_number` under D-S3-05 | those two sites | note `document_url` is returned raw to administrators; the bucket is private and empty | trigger allowing only the review fields and the erasure function |
| `sanctions_checks` (67) | screening evidence | no UPDATE, no DELETE | none | `lib/sanctionsScreening.ts:37` | none | append-only trigger |
| `consent_records` (336) | proof of consent and withdrawal | no DELETE; UPDATE only `withdrawn_at` once | withdrawal (`lib/compliance.ts:171`) | `lib/compliance.ts:63,171` | the withdrawal flow must remain | trigger: only `withdrawn_at` null→value |
| `aml_cases` (3) | compliance cases | no DELETE; status changes by staff | assignment and resolution (`admin.ts:2421,2460`), automatic opening (`fraud.ts:393`) | those | status workflow must keep working | no-DELETE trigger only |
| `admin_actions`, `audit_logs`, `events` | already append-only | — | — | — | keep as is | none |
| `admin_users`, `admin_roles` | who may do what | already guarded against founder/wildcard changes | staffing changes by `manage_admins` | `adminStaff.ts` | guards exist | review in D-S3-06 |
| Storage `identity-documents` bucket | the document files | no public access (already private) | upload by customer, view by staff | none yet (0 objects) | needs signed URLs, not raw paths | policy design with D-S3-06 |

**Migration risks common to all:** a trigger needs a fresh backup first; the service role bypasses RLS but not triggers, so triggers are the effective guard; `TRUNCATE` needs its own trigger (the audit tables show the pattern); seeded/test fixtures that update these tables will fail (list in D-A7); erasure and key-upgrade functions must be allow-listed explicitly; every trigger needs a rollback file and tests on a restored copy before it is proposed for the hosted database. **Needs your approval:** the final table list and which of "retire `identity_audit_logs`" and the `profiles` column lock to include.

---
## 4. D-S3-06 — administrator role and permission matrix (proposal)
**Facts:** 69 roles exist, 59 are test roles; named roles: `Superadmin` and `dev_edition_super_admin` (both wildcard `*`, one active holder each), `founder_owner` (wildcard, 0 holders), `compliance_officer`, `compliance_investigation`, `finance_reconciliation`, `operations`, `read_only_auditor`, `risk_officer`, `support_admin` (0 active holders each). The permission `view_sensitive_identity` is granted to `compliance_investigation` but **no code checks it**; the document view requires only `review_kyc`. `review_identity_conflicts` and `review_account_recovery` are enforced but granted to no named role (only wildcards reach them). A maker-checker exists only for reversals and suspense refunds (`lib/adminApprovals.ts`, threshold-based).
Legend: **R** may request/perform, **A** may approve (second person), **—** no.

| Action | support_admin | operations | compliance_officer | compliance_investigation | finance_reconciliation | risk_officer | read_only_auditor | founder_owner (emergency) | Second reviewer? |
|---|---|---|---|---|---|---|---|---|---|
| View customer KYC status | R | R | R | R | — | R | R (aggregate) | R | no |
| View identity documents / sensitive identity (`view_sensitive_identity`) | — | — | — | R (logged, fail-closed) | — | — | — | R (logged) | no, but every view audited |
| KYC approve Tier 1 | — | — | R | R | — | — | — | R | no |
| KYC approve Tier 2 | — | — | R | R | — | — | — | R | **yes (A by a different compliance person)** |
| KYC approve Tier 3 | — | — | R | R | — | — | — | R | **yes, mandatory, with reviewed evidence** (D-K7) |
| KYC reject | — | — | R | R | — | — | — | R | no (written reason) |
| Release a sanctions hold | — | — | — | R | — | — | — | R | **yes** |
| Resolve identity conflict / assign disputed identity | — | — | — | R | — | — | — | R | **yes, and the reviewer must be independent of every claimant** |
| Account recovery review | R (request) | — | — | R (decide) | — | — | — | R | **yes** (requester ≠ decider) |
| Freeze / unfreeze a user | R | — | R | — | — | R | — | R | unfreeze by a different person |
| Reverse a transaction / suspense refund | — | — | — | — | R | R | — | R | **yes** at or above the threshold (exists) |
| Release a held withdrawal | — | — | — | — | R | — | — | R | **yes** |
| Change fees, risk policies, referral policies | — | — | — | — | R (fees) | R (risk) | — | R | **yes (founder)**; effective-dated |
| Support tickets and customer context | R | R | — | — | — | — | — | R | no (context views audited) |
| Audit trail access | — | — | — | R | R | — | R (read-only) | R | no; reads of the audit are themselves logged |
| Manage administrators and roles | — | — | — | — | — | — | — | R | **yes** (a second wildcard holder or the founder plus a named delegate) |
| Emergency / break-glass | — | — | — | — | — | — | — | R | time-boxed, reason required, reviewed by the founder afterwards |
**Conflicts of interest to enforce in code:** the person who requests cannot approve; a reviewer cannot be a claimant, the account owner, or an administrator who took part in creating the case; one person must not both approve Tier 3 and release the resulting limits; the holder of `manage_admins` must not grant themself a wider role; a wildcard holder performing a sensitive action leaves the same audit trail as anyone else. **Solo-founder reality:** today only the founder-controlled Superadmin and the dev-edition role are active, so every "second reviewer" rule is currently unsatisfiable — the matrix needs at least one trusted second person (or a named external reviewer) before launch, and until then Tier 2/3 should stay off (as D-K7 already recommends). **Needs your approval:** the matrix, who is the second reviewer, the retirement of the dev-edition wildcard before launch.

---
## 5. D-S3-09 — classification of the `logAdminAction` call sites (design only; nothing changed)
Mechanics today: `logAdminAction` inserts into `admin_actions`; on error it only `console.error`s and returns, so the caller always continues. `lib/backgroundTask.ts` already offers `runInBackground(…, { critical: true })` for alerted background work. Tiers recommended:
- **Tier F — fail closed** (refuse the action if the audit row cannot be written; best done by writing the audit row **inside the same database transaction** as the action where a function exists, else write it first and abort on failure): sensitive identity and money-integrity actions.
- **Tier A — continue with an alert and a fallback** (write fails → raise an operator alert and write the record to a durable local/queued fallback, then continue): operational actions where blocking would hurt customers but the trail matters.
- **Tier S — asynchronous allowed** (queue it; loss tolerated only with an alert): read-style or high-volume informational records.

| Group (action types, ≈66 call sites) | Tier | Reason |
|---|---|---|
| `kyc_approved`, `kyc_rejected`, `identity_conflict_resolve`, `identity_document_reviewed`, `kyc_documents_viewed` (preserved Stage 3 diff), `account_recovery_*` | **F** | identity decisions and sensitive reads; the KYC decision already writes `kyc_actions` inside the function, so the admin log is secondary: make the function the fail-closed record and keep this as alert |
| `reverse_transaction`, `outward_payment_*`, `approval_requested/consumed/granted/rejected`, `resolve_chargeback`/`open_chargeback`, withdrawal release, `flag_transaction` | **F** | money movement and maker-checker evidence; approvals must not exist without their trail |
| `create_fee_rule`, `activate/deactivate_fee_rule`, `create/activate/deactivate_risk_policy`, `create/activate/deactivate_referral_reward_policy`, `platform_broadcast_sent`, `system_operation(_denied)` | **F** | policy and system control changes |
| `admin_dissolve_group`, `admin_remove_member`, `seed_group`, `migrate_group_*` (7 types), group freeze | **F** for dissolve/remove/activate; **A** for checkpoint steps | irreversible group effects versus workflow steps |
| `assign_aml_case`, `resolve_aml_case`, `submit_str_report`, `review_str_report`, `resolve_fraud_flag`, `create/resolve_risk_flag` | **F** | compliance evidence |
| `claim_audit_discrepancy`, `resolve_audit_discrepancy`, `resolve_reconciliation_mismatch`, `failure_attribution_*` (5) | **A** | operational integrity; alert on loss |
| `open_dispute`, `assign_dispute`, `resolve_dispute`, `close_dispute`, `assign_ticket`, `update_ticket_status`, `escalate_ticket`, `view_ticket_customer_context` | **A** (context view **F** if it exposes identity data) | support operations |
| `mfa_verified`, `mfa_failed`, `dev_tool_*`, `intelligence_readiness_evaluated`, AI finding records | **S** (MFA failures: **A** because they are security signals) | informational / high volume |
| Dynamic sites with a variable action type (`index.ts:942`, `lib/ai/aiFindings.ts:307`, `groupMigration.ts:534`, `adminOps.ts:401,476`) | classify by the value they receive; default **A** until each is reviewed | not a literal |
**Recommended mechanism (design only):** a second function `recordAuditOrFail(tx, …)` for Tier F that inserts inside the caller's transaction or throws; Tier A keeps `logAdminAction` but adds a durable fallback and an alert through `runInBackground(critical)`; Tier S queues. **Failure handling and evidence preservation:** the refused action returns a plain "could not be completed" (no partial effect); the failure is itself logged to the application log with the correlation id; a fallback record is written to a local append-only file or a second table so nothing is silently lost; an alert reaches the operator. **Tests to write when approved:** for each Tier F route, an injected audit failure leaves no state change and returns a safe error; for Tier A, an injected failure produces an alert and a fallback record and the action completes; for Tier S, queue loss raises an alert. **Needs your approval:** the tiering and whether Tier F should wait for the D-S3-03 triggers so the audit row and the action share a transaction.

---
## 6. D-S3-05 — data inventory and retention-decision schedule (no statutory period invented)
**Existing framework (found, installed on Chiuba-dev):** migration `20261110130000_evidence_retention` — `data_retention_policies` (18 rows, **all marked provisional, none legally confirmed**: a "five years minimum for financial and audit evidence" baseline placed there as a placeholder, 90 days for application logs, 365 for operational errors, 730 for security events), `legal_holds`, two-person `execute_erasure`, `plan_erasure`, `reapply_erasures` after a backup restore, and `anonymise_personal_data` (nulls name, date of birth, gender, address, photo URL, occupation and replaces the phone on `profiles`/`users`; it does **not** touch `bvn_hash`, claims, KYC records, consent, sanctions or documents). 0 erasures and 0 holds so far. The schedule below shows what still has no policy row.

| Data category | Where | Purpose | Retention question to answer | What deletion or anonymisation means | Legal confirmation required |
|---|---|---|---|---|---|
| BVN/NIN hash and the identity claim | `identity_claims`, `profiles`, `bvn_checks`, `nin_checks`, `identity_conflict_cases` | prevent one person holding two accounts; prove a check happened | how long after account closure must the link be kept (to stop re-registration) versus the right to erasure | deleting the claim lets the person register again with the same number; keeping it keeps a derived identifier | counsel and the regulator's guidance on KYC record keeping; no period inserted |
| Verified legal name, date of birth, address | `profiles` | account identity, payee name | after closure: keep for the KYC record period or anonymise | `anonymise_personal_data` exists; decide if it should also cover the hash columns | counsel |
| Provider evidence (flags, reference, scores) | `identity_verification` | proof the provider verified | same as KYC record period | removal loses proof of due diligence | counsel |
| KYC decisions and audit | `kyc_profiles`, `kyc_actions` | demonstrate who approved what | audit-evidence period | normally retained as evidence; not erased | counsel (audit evidence baseline currently provisional) |
| Identity documents (rows and files) | `identity_documents`, bucket `identity-documents` | higher-tier evidence | retention after approval or rejection; deletion of files vs rows | file deletion is irreversible; row keeps outcome | counsel |
| Consent records | `consent_records` | proof of consent and withdrawal | how long after the relationship ends | deletion removes the proof of lawful processing | counsel (no policy row has a period) |
| Sanctions and AML screening | `sanctions_checks`, `aml_cases`, `str_reports` | compliance evidence | statutory suspicious-report and screening periods | legal holds must block erasure | counsel / compliance officer |
| Administrator audit trail | `admin_actions`, `audit_logs`, `events` | accountability | audit-evidence period | append-only; erasure only by anonymising personal fields, never rows | counsel (provisional five-year baseline) |
| Support content and attachments | tickets, bucket `ticket-attachments` (21 objects) | resolve disputes | after resolution | file deletion irreversible | counsel |
| Backups | encrypted backups, storage archive | recovery | how long old backups are kept; erasures must be re-applied after a restore (`reapply_erasures`) | deleting a backup removes recoverability and evidence | counsel and your recovery policy |
| Selfie / biometric | not stored (processed in memory) | liveness | none to keep; **consent wording for biometric processing** | — | counsel (consent, D-S3-08) |
**Design recommendation:** add policy rows (unconfirmed, no period) for the identity categories above so the gap is visible; take the table to counsel; implement scheduled deletion only after periods are confirmed; extend `plan_erasure` so it reports identity claims and documents; keep `anonymise_personal_data` as is until you decide about the hash and the claim. **Needs your approval and outside input:** counsel's periods, the claim-versus-erasure rule, and any deletion job.

---
## 7. D-S3-07 — review of the preserved Stage 3 diff (unchanged, uncommitted, unstaged)
Diff sha256 `31ebf57b68e5d9b208c18fafd748107ac911353d01db0cb19325b78e84353483` (re-verified; file `docs/evidence/money_movement_closure/kyc_stage3/stage3_uncommitted_code_and_test.diff`); 3 files, 22 insertions, 4 deletions on top of `ebb2a78`.
| File | Change | Purpose |
|---|---|---|
| `backend/src/routes/admin.ts` | `GET /admin/kyc/:userId/documents` now records `kyc_documents_viewed` (actor, customer, document **count**, never the content) before returning; its error text is generic and the detail goes to the log | who looked at a customer's identity documents is on record; no database error text reaches an administrator client |
| `backend/src/routes/auth.ts` | the liveness-record failure and the phone-user-creation failure return plain customer messages and log only the error code | stop raw database text reaching customers |
| `backend/tests/auth/kyc-admin-decision.isolated.test.ts` | the audit function mock now records calls; one new test checks the view audit contains the target and a numeric count and no document fields | proof of the above |
**Tests:** the 19 auth test files (413 tests) and typecheck passed when written; 7 files (244 tests, 2 baseline failures) re-ran later. **Dependencies:** `logAdminAction` (shared, unchanged); no migration. **Outstanding risks:** (1) the audit is fail-open (D-S3-09); (2) only this one sensitive read is audited — the KYC detail (`admin.ts:210` returns the whole `kyc_profiles` row), the pending list and other identity reads are not; (3) `document_url` is returned raw to administrators (safe today: the bucket is empty and private; needs signed URLs before real documents exist); (4) a customer-facing 500 on the liveness path still gives no retry guidance beyond "try again"; (5) the test replaces the audit mock for the whole file. **Status: IMPLEMENTED — NOT COMMITTED — NOT APPROVED FOR INTEGRATION.** **Needs your approval:** to commit, and whether to widen the audited reads first.

---
## 8. What needs YOUR approval (separate from the recommendations above)
1. **D-S3-02:** the owner's decrypt test (an action only you can take), then deletion of the full plaintext dump **and** the 16 MB partial dump, and the decision on the worktree archive and the missing storage-object backup.
2. **D-S3-01:** the keyed-hash design, the pepper's location and two custody copies, rotation, the cut-over and the policy wording.
3. **D-S3-03:** the table list and the `profiles` column lock; retirement of `identity_audit_logs`.
4. **D-S3-06:** the role matrix, the second-reviewer arrangement and retiring the dev-edition wildcard.
5. **D-S3-09:** the three audit tiers.
6. **D-S3-05:** counsel's periods and the claim-versus-erasure rule.
7. **D-S3-07:** commit of the three preserved files.
None of these is approved by this report. **I am stopping here and waiting for your explicit approval before any implementation.**


---
# REVISION 2 (2026-11-30) — consolidated Stage 3 founder decision report
**This revision extends and, where it differs, supersedes sections 1–7 above** (notably: audit tiers are now A/B/C as you specified; the unenforced-permission list is corrected; the backup disposition is file by file). Everything is still **design and evidence only**: no code, migration, hosted write, secret, deletion, staging, commit or deployment. The three Stage 3 files are unchanged and unstaged (diff sha256 `31ebf57b68e5d9b208c18fafd748107ac911353d01db0cb19325b78e84353483`, on top of `ebb2a78`).

## R1. Current verified state (figures corrected throughout)
| Item | Verified value |
|---|---|
| BVN hashes in `profiles` | **36** (`nin_hash` 0) |
| `bvn_checks` | **36** rows (not 33; three were added by the A-9 test runs); `nin_checks` 0 |
| Identity claims | **31** (all BVN; 2 held with no owner) |
| Identity conflict cases | **9** (7 legacy open; 2 resolved synthetic) |
| `logAdminAction` | **66 executable call sites** (71 text matches include 5 comments; the earlier "72" also counted the definition) |
| Backups | BKP-2026-11-30-04 verified (195 tables, 352,214 rows, equal to live at the time); October backups described in R2 |
| Hosted migration history | 258; nothing written to Chiuba-dev in this revision |
| Statuses | every Stage 3 control below is a **design recommendation, not an implemented control**; the only implemented Stage 3 work is the uncommitted three-file diff (IMPLEMENTED — NOT COMMITTED — NOT APPROVED FOR INTEGRATION) |

## R2. D-S3-02 — backup security and plaintext data: protection and recovery plan
### What the newer backup preserves, and what it does not
Preserves: the full `public` schema (195 tables, 352,214 rows), all append-only evidence (ledger, audit logs, admin actions, events) from before and after October, functions, triggers, RLS policies. Does **not** preserve: (1) the October **values** of rows that have since changed (tier and status, claims' owner/status, profile fields): only the October dump holds them; (2) the `auth` schema (users and passwords) — in no backup; (3) **storage objects** (23); (4) roles, extensions, project settings, secrets. Quantifying (1) would need both backups restored side by side and diffed on `kyc_profiles`, `profiles`, `identity_claims` and similar; it needs the October decrypt first and your approval (local throw-away databases only), and I have not opened the plaintext dump's data to avoid exposing customer-shaped records.

### Storage objects (23): how to protect and recover
Facts (metadata only): bucket `ticket-attachments` 21 objects, 10,000,190 bytes (pdf and png, created 2026-07-21 to 2026-10-06); bucket `statements` 2 objects, 3,759 bytes; bucket `identity-documents` 0 objects (private). These are support attachments and statements, not identity documents. Plan (design): add to the routine backup an authenticated read of every object, stream it into GnuPG with the same passphrase arrangement, write an inventory (path, size, SHA-256) next to it, and record the inventory hash; restore test = decrypt to a temporary folder and compare every hash with the inventory. Until that exists, the 27 October storage archive (23 files, 10,003,949 bytes, plaintext sha256 `f64f30e6…b91a`) is the only backup, so it **must not be deleted** (and must be decrypt-tested together with the dumps).

### Worktree archive (29 files) — reviewed by metadata, no secret exposed
`chiuba-uncommitted-worktree-2026-10-07.tar.gz`: 28 files plus one `desktop.ini`; dates 2026-08-21 to 2026-10-06. **`.mcp.json` is 23 bytes, identical to the current file, and git-ignored: 23 bytes cannot hold a credential.** A pattern scan of the whole archive (streamed, nothing written to disk, counts only) found **0** secret-shaped strings. Using `git hash-object` on each archived file: 17 of 28 have the same bytes somewhere in the repository history; **10 source files exist nowhere in the repository** (`App.tsx`, `QuickActions.tsx`, `billsData.ts`, `apiClient.ts`, `session.ts`, `AppNavigator.tsx`, `types.ts`, `GetStartedScreen.tsx`, `VerifyIdentityScreen.tsx`, `VerifyNumberScreen.tsx`) — an uncommitted 6 October snapshot of app code whose current versions differ. It is therefore not a secret risk but it is the only copy of that old intermediate state.

### Git bundles
`chiuba-all-refs-2026-10-07.bundle`: 14 refs, **all 14 tip commits exist in the current repository**. `chiuba-pre-history-clean-2026-10-27.bundle`: one HEAD `7f98a427…`, **present in the repository** (122 commits reachable). Neither contains anything not recoverable from the current repository (as long as the repository's history is not rewritten); they hold source code only.

### File-by-file disposition recommendation (no deletion is requested or performed here)
| File | Contents / exposure | Recommendation | Precondition |
|---|---|---|---|
| `chiuba-dev-public-2026-10-26.dump` (24 MB, plaintext) | full `public` dump, 148 tables | **delete** | owner decrypt proof of the encrypted twin (`5adeca2f…973a`, 148 table-data entries) and your decision whether the October row values still matter (optional side-by-side diff) |
| `superseded-incomplete-dump.partial` (16 MB, plaintext) | incomplete earlier dump of the same day (data subset) | **delete with the dump above** | same |
| `.sha256`, `MANIFEST`, `table-counts` for the dump | metadata, no customer data | keep (documents the backup) | — |
| `encrypted\chiuba-dev-public-2026-10-26.dump.gpg`, `chiuba-pjvspgmc-public-2026-10-27.dump.gpg` | encrypted dumps | **keep** until a periodic encrypted archive policy replaces them | owner passphrase proven |
| `encrypted\chiuba-pjvspgmc-storage-2026-10-27.tar.gz.gpg` | only backup of the 23 storage objects | **keep; replicate off the laptop** | decrypt proof |
| the two plaintext `.bundle` files | source only, in the repository | delete after approval (keep the encrypted bundle copy if you want an extra copy) | confirm the repository is the master |
| `chiuba-uncommitted-worktree-2026-10-07.tar.gz` | 28 source files, 10 not in git, no secrets | **encrypt then delete the plaintext**, or keep if you still want that snapshot | your review of the 10 files |
| `superseded-2026-10-30\*` (13 KB) | proposed-migration copies, in the repository | delete after approval | — |
| `BKP-2026-11-27…11-30-04` folders (staging and retention root) | current encrypted backups | **keep**; make one off-laptop copy | custody plan (R3) |
### Owner-operated decrypt test (exact steps; the passphrase is typed at the prompt, never saved, never given to me)
1. `gpg -d "C:\Users\DELL\chiuba-backups\encrypted\chiuba-dev-public-2026-10-26.dump.gpg" | sha256sum` → expect `5adeca2f2c2f3e40a829504ac3922aa71a1ecfd3524cb8bb47e067d438bd973a` (`e3b0c442…` = wrong passphrase).
2. Same stream into `pg_restore -l | grep -c "TABLE DATA"` → expect `148`.
3. Same for `chiuba-pjvspgmc-public-2026-10-27.dump.gpg` → plaintext sha256 `e083e0d02f89f63c20ce5ac578f796026a28d6cbfbc24f79af9d8143efdd9d71`; and the storage archive `…storage-2026-10-27.tar.gz.gpg` → `f64f30e63ba294f7915f7c06b2c063614693608b33bb1defe9c3ef76d6e0b91a` and 23 files.
4. Optional: tell me when 1–3 pass and I will restore the stream into a throw-away local database and compare the 148 table counts with `table-counts-2026-10-27.txt`.
**Outstanding risks:** the October passphrase is a single owner-held secret not proven here; the storage archive has no second copy; October row values would be lost if both the plaintext and the encrypted copies were removed without the optional diff; plaintext identity hashes remain on disk until deletion.
**Decisions required:** (1) perform the decrypt test; (2) whether October row values matter (diff or not); (3) deletion of the dump and the partial dump; (4) disposition of the worktree archive and bundles; (5) approval to add storage objects to the routine backup; (6) who holds the backup passphrase (links to R3 custody).

## R3. D-S3-01 — keyed BVN hashing: final architecture (nothing generated or installed)
1. **Function:** `hash = HMAC-SHA-256(pepper_vN, "BVN:" + digits)` hex (64 chars; same column type). Type prefix prevents BVN/NIN cross-collision. Input normalised to digits only, exactly 11, tested on a golden set of synthetic numbers.
2. **Secret storage:** the pepper lives only in the production hosting platform's encrypted secret store (backend host to be chosen; Supabase holds data, not this key) and is read by the backend at start-up; never in the repository, a committed `.env`, logs or the database. Variable per version (for example `IDENTITY_HASH_PEPPER_V2`) plus `IDENTITY_HASH_ACTIVE_VERSION`. The server refuses to start in production if the active pepper is missing or shorter than 32 random bytes.
3. **Versioning:** `hash_version smallint` on `identity_claims`, `profiles` (for `bvn_hash`/`nin_hash`), `identity_conflict_cases`, and new `bvn_checks`/`nin_checks` rows: 1 = legacy unkeyed SHA-256, 2 = first pepper, 3+ = rotations.
4. **Custody for a solo founder:** Copy A = the secret store (operational). Copy B = a password-manager entry. Copy C = a printed, sealed copy kept somewhere physically separate (safe or bank box). Optional: split into three Shamir shares, any two recover, one held by a trusted person who cannot use it alone. The three copies fail independently (platform, account/vault, paper).
5. **Recovery verification without revealing the key:** store a **key check value** = first 16 hex characters of `HMAC(pepper, "chiuba-key-check-v2")` in the register. A recovered key is correct if it reproduces that value; nobody reads the key to verify it.
6. **Six-month recovery test:** every six months (and before launch) retrieve Copy C or B (alternate), compute the check value, compare, record date, result and who did it in the register; also confirm Copy A still matches.
7. **Rotation:** add `V(N+1)`, switch the active version, new hashes use it; presenting a number upgrades the matching row; old versions stay valid for lookup until a retirement date you set; rotate annually and on any suspicion.
8. **Compromise procedure:** treat as an incident (D-S3-12): rotate immediately, record the time, assume hashes of guessable numbers made under the old key are weak, keep the old key only long enough to match, force re-presentation on next verification, review access logs of the secret store, tell affected customers if counsel advises.
9. **Dual lookup and legacy migration:** the backend computes both the v2 HMAC and the legacy SHA-256. A new `claim_identity` signature takes both: it looks for v2, then v1; a v1 hit **by the same account** upgrades, in one transaction, that claim, the owner's `profiles.bvn_hash`/`hash_version` and any open case for that identifier to v2; a v1 hit by another account runs the existing conflict logic unchanged; the two hash forms can never collide so the unique constraint `(identifier_type, identifier_hash)` keeps preventing double ownership. **How each existing record is preserved:** 31 claims and 36 profile hashes stay at v1 and remain matchable until their owners re-present the number; the 9 conflict cases keep their v1 hash and are upgraded with their claim when resolved or re-presented; the 36 `bvn_checks` are historical evidence and stay unchanged (consistent with D-S3-03), new checks record v2. No existing claim or case loses matching.
10. **Production:** no legacy rows exist there, so every claim starts at v2 (this is the earlier decision D-K2).
11. **Privacy-policy wording (draft for counsel):** replace "never recoverable" with: "We never store your BVN or NIN. We store a one-way, secret-keyed fingerprint of it, used only to make sure one identity is not registered twice. The key is held separately from our database."
12. **Rollback limitations:** rows already upgraded to v2 cannot be turned back (the number is needed), so rollback means "stop upgrading and keep dual lookup"; the legacy path must stay as long as any v1 row exists; losing all copies of the pepper makes every v2 claim unmatchable (customers must re-verify; the number is not stored) but exposes nothing; a normalisation bug can make a returning customer look new — hence the golden-set tests; backups taken before cut-over hold only v1 hashes.
**Founder decisions required before implementation:** (a) the three custody copies and who holds each; (b) the production secret store and backend host; (c) rotation period and retirement rule; (d) approval of lazy upgrade (no mass rewrite possible); (e) the privacy-policy sentence and counsel's review; (f) the cut-over date and that legacy rows on Chiuba-dev remain v1; (g) whether `bvn_checks` stay untouched.

## R4. D-S3-03 — immutable and restricted records: the 13 tables (12 rows: `bvn_checks` and `nin_checks` share row 7)
Already append-only and therefore not in the list: `events`, `admin_actions`, `audit_logs`; `admin_users` and `admin_roles` are already guarded against founder and wildcard changes. Common design: protection by **database triggers and column privileges** (the service role bypasses RLS but not triggers); corrections are new rows or run through named audited functions that set a transaction-local flag the trigger honours; every protected change keeps its audit evidence (`kyc_actions`, `audit_logs`, `admin_actions`); each migration gets a rollback file, a fresh backup first and a test on a restored copy.
| # | Table (rows) | Why protect | Protect | Writers / functions / triggers today | Direct-write paths | Permitted corrections | Audit evidence | Migration and rollback risk |
|---|---|---|---|---|---|---|---|---|
| 1 | `kyc_actions` (33) | the record of every KYC decision | UPDATE, DELETE, TRUNCATE | `apply_kyc_decision`; no trigger | service role | none: correct by a new decision | itself | low; trigger copy of `audit_logs` pattern |
| 2 | `identity_audit_logs` (0) | intended identity trail | UPDATE, DELETE | none; 2 policies, 1 FK out | service role | none | itself | see retirement analysis below |
| 3 | `identity_claims` (31) | who owns which identifier | DELETE; UPDATE except by `claim_identity`, `resolve_identity_conflict`, the future hash-upgrade function, erasure function | those two functions; no trigger | service role | owner assignment on resolution; hash upgrade; release on erasure | `audit_logs` rows written by the functions | medium: allow-list must include every legitimate function; OW-69 and race tests must be re-run |
| 4 | `identity_conflict_cases` (9) | review queue and outcomes | DELETE; UPDATE only open→resolved with outcome, reviewer, reason | same two functions | service role | reopening = a new case | `audit_logs` (`identity_conflict_resolved`) | low; seven legacy cases must stay untouched |
| 5 | `kyc_profiles` (9,710) | verified tier and status | `kyc_tier`, `kyc_status` writable only via the decision function (the A-7 lock); INSERT/DELETE only by provisioning | `apply_kyc_decision`, `create_user_onboarding`; no trigger | service role; fixtures and `vfd-sandbox-e2e` | all through the function | `kyc_actions` carries before/after | medium: fixtures (D-A7 list) must be on the function first |
| 6 | `profiles` (9,710; columns only) | `bvn_hash`, `nin_hash`, `kyc_tier`, `kyc_status` | those four columns (column-level REVOKE/GRANT) | 7 application writer sites and functions `apply_kyc_decision`, `anonymise_personal_data`, `create_user_onboarding`, `complete_phone_change`, `finish_lost_number_completion`, `sync_profile_account_status`, `mark_account_test_origin` | service role | tier/status via the function; hash via claim/upgrade functions; name/DOB correction by a staff-reviewed function with before/after (D-K4); erasure function | `kyc_actions`, `audit_logs` | **highest regression risk**: ordinary profile updates (avatar, nickname, phone) must keep working; a column added later is not auto-granted (the A-7 trap) |
| 7 | `bvn_checks` (36) / `nin_checks` (0) | proof of provider checks | UPDATE, DELETE | `recordIdentityEvidence` (insert-if-absent) | service role | none | itself | low; the dedupe path must not need UPDATE |
| 8 | `identity_verification` (9,710) | flags and provider reference | no DELETE; flags may only go false→true; reference not changeable | `create_user_onboarding`; `auth.ts` 313, 437, 880; dev simulation | service role | step retries set flags forward | `audit_logs` | medium: a strict "no update" breaks resume; use a monotone trigger |
| 9 | `identity_documents` (44) | document evidence | DELETE; only review fields (`status`, `reviewed_at`) change, once; `document_number` only by erasure | `auth.ts` 1294 (insert), `admin.ts` 666–681 (review) | service role | review decision; erasure of number | `identity_document_reviewed` admin action | low |
| 10 | `sanctions_checks` (67) | screening evidence | UPDATE, DELETE | `lib/sanctionsScreening.ts:37` | service role | none | itself | low |
| 11 | `consent_records` (336) | proof of consent | DELETE; UPDATE only `withdrawn_at` null→value | `lib/compliance.ts` 63, 171 | service role | withdrawal | itself | low; withdrawal flow must keep working |
| 12 | `aml_cases` (3) | compliance cases | DELETE; status through workflow | `fraud.ts:393`, `admin.ts` 2421, 2460 | service role | assignment, resolution | `admin_actions` | low |
### The `profiles` column lock and its relationship to A-7
A-7 (`20261118100500`, sha `7232f055…2b49`) is the same mechanism: revoke table-wide UPDATE on `profiles` and re-grant every column except the protected ones, and revoke write on `kyc_profiles`. The Stage 3 column lock **extends A-7 to include `bvn_hash` and `nin_hash`**, so A-7 should be re-issued (new version, new hash) as part of D-S3-03 rather than installed on its own; its Stage 2 deferral conditions remain: no application bypass and the five live fixtures plus the sandbox test moved to the decision function (done for the five and the script; the sandbox test remains).
### Should `identity_audit_logs` be retired?
Dependencies found: 0 functions, 0 views, 0 inbound foreign keys; 2 RLS policies; 1 outbound foreign key; a comment in `lib/ai/securityIntelligence.ts`; the schema baselines (`supabase/baseline/*.sql`, fingerprints), `supabase/schema.ts` and several documents. No writer exists and it has 0 rows. **Recommendation: do not drop it now.** Add the same append-only protection (zero cost, no data), mark it deprecated in the register, and drop it in a later cleanup that regenerates `schema.ts` and the baselines; dropping a table changes generated artefacts and the AI security-intelligence description. Retirement alone buys no security. Decision for you: keep-and-protect (recommended) or drop later.

## R5. D-S3-06 — administrator access and authority
**Verified:** two active administrators, both wildcard (`*`): `Superadmin` and `dev_edition_super_admin` (internal rehearsal tooling). Named roles with no active holder: `founder_owner` (wildcard), `compliance_officer`, `compliance_investigation`, `finance_reconciliation`, `operations`, `read_only_auditor`, `risk_officer`, `support_admin`. Of 69 roles, 59 are test roles.
**Permissions granted to a named role but enforced nowhere in the code (verified by exact search):** `view_sensitive_identity` (identity documents need only `review_kyc`) and `investigate_signals`. (`view_retention` IS enforced.)
**Permissions enforced in the code but granted to no named role (reachable today only through a wildcard):** `review_identity_conflicts`, `review_account_recovery`, `manage_admins`, `manage_fees`, `manage_referral_policies`, `manage_system_state`, `manage_broadcasts`, `manage_provider_reconciliation`, `view_money_integrity`, `view_decisions`, `review_ai_findings`, `correct_failure_attribution`, `migrate_group`, `seed_group`, `dissolve_group`, `remove_member`, `log_actions`, `dev_tools`. (Derived from code patterns; the three claims above were each confirmed by exact search.) **Consequence:** removing the wildcards before these are assigned to named roles would disable those functions; the role design must come first.
**Matrix:** the role-by-action matrix in section 4 above stands (identity decisions, financial operations, audit access, support, emergency access, founder authority) with these additions: `view_sensitive_identity` must be enforced on every identity-document and recovery read; `review_identity_conflicts` and `review_account_recovery` must be granted to `compliance_investigation` (decision) rather than wildcard-only; `manage_admins` stays with the founder role only; `dev_tools` must not exist outside development.
**Conflicts of interest to enforce in code:** requester ≠ approver; a conflict reviewer cannot be a claimant, the account owner, or anyone who created or investigated the case; the holder of `manage_admins` cannot widen their own role; one person must not approve Tier 3 and release the limits; audit reads are themselves logged; the generic admin log endpoint (`index.ts:942`, permission `log_actions`) lets a caller supply the action type — it can forge audit entries and needs review.
**Second reviewer — realistic position:** today one person (the founder, through the Superadmin account) holds all authority, so every "two different people" rule is unsatisfiable. I have not invented or assigned a second reviewer. **Consequence of having none:** Tier 2 and Tier 3 stay **disabled** (today this is policy only: no real customer has Tier 2/3, but the admin approve route still accepts tiers 1 to 3 and was used that way on synthetic accounts; a code-level switch is part of the role groundwork); sanctions-hold release, identity-conflict resolution and account-recovery review can only be single-person decisions, which must be explicitly marked as such in the audit and are acceptable only for synthetic data; for real customers they need a second person or an independent external reviewer before launch. **Plan to retire development wildcards before launch:** (1) assign every enforced permission to a named role; (2) enforce `view_sensitive_identity`; (3) deactivate `dev_edition_super_admin` and set `dev_tools` to development-only; (4) keep one break-glass wildcard (`founder_owner`) with reason and time box, reviewed afterwards; (5) convert the active `Superadmin` to named roles; (6) verify by running every admin route with each role and recording the 200/403 matrix; (7) re-run the founder/wildcard guard tests. **Decisions required:** the matrix, the named holders (yours to assign), the second reviewer or external reviewer, the dev-wildcard retirement date.

## R6. D-S3-09 — audit reliability: classification of the 66 executable call sites (design only)
Counts: **Tier A 36, Tier B 27, Tier C 3** (the two dynamic sites, `index.ts:942` and `lib/ai/aiFindings.ts:307`, are placed in B until each is reviewed). Mechanics today: `logAdminAction` inserts into `admin_actions`, logs and swallows a failure, and the caller proceeds. Nothing is changed.
| Tier | Which actions (call sites) | Failure behaviour | Transaction boundary | Evidence preservation | Alerting and reconciliation | Retry | Tests required |
|---|---|---|---|---|---|---|---|
| **A — fail closed** (36) | KYC approve/reject, identity-document review and **view** (`kyc_documents_viewed`), identity-conflict resolution, account-recovery decisions; reverse transaction, outward-payment resolution/evidence, approvals (request/consume/grant), chargebacks, transaction flags; fee, risk and referral policy create/activate/deactivate; platform broadcast; system operations (and their denials); group dissolve/remove/seed/activation/leader resolution; AML case assign/resolve, STR submit/review, fraud and risk-flag resolution | the action is **refused** with a plain "could not be completed"; no partial effect | the audit row is written **inside the same database transaction** as the action wherever the action is a database function (`apply_kyc_decision` already writes `kyc_actions` this way); where it is not, write the audit row first and abort on failure, or move the action into a function | the refused attempt is itself recorded in the application log with the correlation id and in a `failed_audit_attempts` record | immediate operator alert; a daily reconciliation compares action rows to audit rows | the customer or admin retries the whole action (idempotent keys already exist for the money paths) | for every A route: injected audit failure → no state change and a safe error; success → exactly one audit row; concurrency → no duplicate rows |
| **B — alert and controlled fallback** (27) | audit/reconciliation discrepancy claim/resolve, reconciliation mismatch, failure-attribution events (5), disputes (open/assign/resolve/close), support ticket assign/update/escalate and customer-context views, group-migration workflow steps (6), MFA failure (a security signal), dynamic sites | the action **completes**; the audit failure is never silent | separate statement; acceptable | on failure write a durable fallback record (append-only table or local file) and keep the payload | operator alert through `runInBackground(…, { critical: true })`; a reconciliation job replays fallback records into `admin_actions` and alerts if any are older than a set age | automatic replay with backoff; a record is never dropped | injected failure → action completes, alert fired, fallback row exists; replay inserts exactly once |
| **C — asynchronous** (3) | `mfa_verified`, `dev_tool_*`, `intelligence_readiness_evaluated` | non-blocking queue | none needed | queue with a bounded retry; loss raises an alert | alert on queue loss | retry then alert | injected failure → request unaffected, alert fired |
A context view that exposes identity data (the support customer-context view) is promoted to Tier A when D-S3-07 defines the sensitive-read list. **Sequencing note:** Tier A "audit inside the transaction" is only clean after the D-S3-03 protections exist and the action is a database function; otherwise use "audit first, abort on failure". The shared `logAdminAction` is not changed; Tier A and B would use new, separate functions.

## R7. D-S3-05 — retention and privacy (no statutory period invented)
**Existing 18 provisional policies** (all `provisional`, all `legal_review_status = unconfirmed`): `ledger_entries`, `transactions`, `str_reports`, `aml_cases` (financial record, 1826 days placeholder); `admin_actions`, `audit_logs`, `events`, `audit_discrepancies`, `provider_interactions` (audit evidence, 1826 days placeholder); `security_events` (730), `operational_errors` (365), `application_logs` (90); `profiles` and `users` (personal data, no period); `consent_records`, `identity_documents`, `notification_deliveries`, `device_tokens` (no class, no period). **Missing:** `identity_claims`, `identity_conflict_cases`, `kyc_profiles`, `kyc_actions`, `identity_verification`, `bvn_checks`/`nin_checks`, `sanctions_checks`, the `identity-documents` bucket and the other storage buckets, support attachments, backups.
**The existing `anonymise_personal_data`:** sets to NULL `profiles.full_name`, `date_of_birth`, `gender`, `address`, `profile_image_url`, `occupation`, replaces the phone with `deleted-<id>`, clears `users.email`; it deliberately does **not** touch `bvn_hash`, `nin_hash`, identity claims, KYC records, consent, sanctions, documents, ledger or audit rows. So after erasure the claim and hash remain and keep blocking re-registration of that number.
| Data | Treatment class | Question for counsel | Notes |
|---|---|---|---|
| Ledger, transactions, STR, AML, admin and audit records, events | **Retain** (evidence after the relationship ends); anonymise personal fields only | the statutory period | never delete rows |
| `kyc_actions`, `kyc_profiles` decision history, `sanctions_checks` | **Retain** as due-diligence evidence | period; whether the verified name inside may be anonymised after the period | |
| `identity_claims` and the hash on `profiles` | **Different treatment from personal data:** retain while it must prevent duplicate registration; otherwise delete or release | does the duplicate-registration purpose justify keeping a derived identifier after closure, and for how long; right-to-erasure interaction | a released claim lets the same number register again |
| `identity_conflict_cases` | retain until resolved, then as audit evidence | period | seven legacy cases open |
| `bvn_checks`/`nin_checks`, `identity_verification` | retain as proof of the check | same period as KYC record | |
| Name, date of birth, address, photo | **Anonymise** on lawful request when no hold or open obligation (`plan_erasure` checks) | period after closure | existing function |
| Identity documents (rows, files) | **Delete files** after the review period; keep the decision row; `document_number` anonymised | period | irreversible; legal hold overrides |
| Consent records | retain as proof of consent (and withdrawal) | period | |
| Support attachments (21 objects) | delete after resolution + period | period | may contain personal data |
| Backups | retain by recovery policy; re-apply erasures after a restore (`reapply_erasures` exists) | how long old backups may hold erased data | |
| Selfie/biometric | **not retained** | consent wording for biometric processing | |
**Needs counsel (nothing here states a legal period):** every period above, the claim-versus-erasure rule, biometric consent, backup retention. **Design recommendation:** add unconfirmed policy rows for the missing categories so the gap is visible; extend `plan_erasure` to report claims and documents; decide whether `anonymise_personal_data` should ever release a claim (a separate, approved step); implement no deletion until counsel confirms.

## R8. D-S3-07 — the preserved three-file diff and the end-to-end document-access path
**The diff (unchanged, uncommitted):** audits one administrator read (`GET /admin/kyc/:userId/documents`: actor, customer, document count, never content) and replaces two raw database error texts shown to customers; one test. **Limitations confirmed:** fail-open audit; only one sensitive read audited; `document_url` (the storage path) returned raw to administrators; bucket empty today.
### Complete sensitive-read access inventory (identity data readable through the backend)
| Reader (file:line) | Data | Who can call it | Audited today |
|---|---|---|---|
| `routes/admin.ts:210` | full `kyc_profiles` row in the user detail view | any active admin (route guard) | **No** |
| `routes/admin.ts:456` | pending KYC list | `review_kyc` | **No** |
| `routes/admin.ts:484, 569` | `kyc_profiles` before an approve/reject | `review_kyc` | decision audited, read not |
| `routes/admin.ts:630` | identity documents list incl. `document_url` and `document_number` | `review_kyc` | **only with the Stage 3 diff** |
| `routes/adminRecovery.ts:121–148` | conflict cases, claims, verification for recovery review | `review_account_recovery` / `review_identity_conflicts` | decisions yes, reads no |
| `routes/adminOps.ts:118–450` | profile identity columns, `kyc_profiles` summary (270) | active admin | **No** |
| `routes/support.ts:730` | customer context in tickets | `manage_support` | yes (`view_ticket_customer_context`) |
| `routes/lostNumber.ts:43` | identity claims during lost-number recovery | customer flow | n/a |
| `lib/*` (rules, fraud, sanctions, financial identity, group migration) | KYC tier/status and flags | system | n/a (internal) |
| `routes/auth.ts:1294/1323` | the customer's own document list/upload | the customer | n/a |
### Recommended end-to-end protection of document access (design; nothing built)
1. **Who may request:** only holders of `view_sensitive_identity` (to be enforced and granted to `compliance_investigation`), for a case they are assigned, with a **written reason** required in the request.
2. **How access is granted:** the backend writes the audit row **first** (Tier A, fail closed), then creates a server-side **signed read URL valid for 60 seconds**; the browser never receives a path or a standing URL; the document list never returns `document_url` or the document number (a masked suffix at most).
3. **How the credential is protected:** signed URLs are generated per request, single purpose, never stored or logged (log only the object id and the audit id); the bucket stays private with no public policy; downloads go through short-lived URLs only.
4. **Audit of every sensitive read:** every inventory row above that exposes identity data gets a Tier A read audit (actor, customer, fields class, reason), including the user detail and the pending list; counts, never content.
5. **Revocation:** URLs expire in 60 seconds; removing the permission or deactivating the administrator takes effect on the next request; an "access review" report lists reads per administrator per week.
6. **Failed audit writes:** no URL is issued and the request fails with a plain message; the failure is alerted.
7. **Do not assume the bucket stays empty:** the design applies from the first real document; customer uploads already use signed upload URLs (`auth.ts` upload route); add object-size and type limits, virus scanning if documents become real, and encryption of the object at rest by the platform.
**Recommendation on the three files:** **do not commit them yet.** Fold them into the D-S3-06/D-S3-09 implementation: they audit one read only, are fail-open, and keep the raw path. Revise to (a) enforce `view_sensitive_identity`, (b) audit every inventory row above, (c) move to fail-closed Tier A and the signed-URL path, (d) keep the two error-masking fixes (they are independent and safe) — those two could be committed separately if you want them earlier. **Decisions required:** the reader list and reasons policy, the signed-URL lifetime, whether to split the error-masking fixes into their own commit.

## R9. Cross-workstream consistency, dependencies and implementation order
**Principles that tie the seven together:** the pepper (D-S3-01) protects identity data only if backups (D-S3-02) and custody are sound; immutable tables (D-S3-03) make the audit trustworthy only if administrators cannot bypass them (D-S3-06) and audit failure matches sensitivity (D-S3-09); retention (D-S3-05) must never destroy evidence the immutable tables and backups exist to keep; document access (D-S3-07) needs roles (D-S3-06), fail-closed audit (D-S3-09) and a storage backup (D-S3-02).
**Conflicts to resolve by design:** immutability versus erasure and hash upgrade → named allow-listed functions that set a transaction flag; retention versus uniqueness → claims treated separately from personal data; fail-closed audit versus availability → tiers; hash upgrade versus immutable `bvn_checks` → checks stay v1 and new checks v2.
**Implementation order (each step needs your approval first; one stream at a time):**
1. **Decisions and external inputs** (counsel brief; second-reviewer arrangement; custody; owner decrypt test) — no code.
2. **D-S3-02 backup cleanup and storage-object backup** — lowest risk, independent, removes plaintext exposure; needs the decrypt test.
3. **D-S3-06 role model groundwork** — enforce `view_sensitive_identity`, assign enforced permissions to named roles (prerequisite for removing wildcards and for D-S3-07).
4. **D-S3-03 protections (with the A-7 re-issue)** — fresh backup; triggers and column locks; the allow-listed functions.
5. **D-S3-09 audit tiers** — uses step 4 to put Tier A audits inside transactions.
6. **D-S3-07 document-access path** — depends on 3 and 5; then commit the revised files.
7. **D-S3-01 keyed hashing** — after custody is ready and step 4 allows the upgrade function; production cut-over before any real customer.
8. **D-S3-05 retention** — last, after counsel and after steps 1, 4 and 7 define what erasure may touch.
No parallel streams touch the same tables at once (3, 4 and 7 all touch identity tables: sequence them).

## R10. Decisions, blockers and the Stage 3 completion checklist
**Decisions requiring your explicit approval (nothing is approved):** D-S3-02 (decrypt test, deletions, archive, storage backup, passphrase holders) · D-S3-01 (a–g in R3) · D-S3-03 (13-table list, `profiles` column lock with A-7 re-issue, `identity_audit_logs` keep-and-protect) · D-S3-06 (matrix, named holders, second or external reviewer, dev wildcard retirement) · D-S3-09 (tiers A/B/C) · D-S3-05 (counsel brief, claim-versus-erasure rule) · D-S3-07 (hold the three files; whether to split the error-masking fix).
**External input needed:** counsel (retention periods, erasure versus duplicate-prevention, biometric consent, privacy wording, backup retention); an independent reviewer or second administrator; the production host and secret store (not yet chosen); the owner's October passphrase test.
**Launch blockers (must be done before real customers):** D-S3-01 (production starts keyed), D-S3-06 (no wildcard accounts; `view_sensitive_identity` enforced; a second reviewer for any Tier 2/3), D-S3-03 for `kyc_actions`, `identity_claims`, `kyc_profiles` tier columns and the `profiles` lock, D-S3-09 Tier A for KYC and money actions, D-S3-07 document path before any real document is accepted, D-S3-10 backup custody and a restore test with the copy, D-S3-12 incident runbook, D-S3-05 counsel's periods before data is collected at scale. **Non-blocking (can follow launch with a dated plan):** retirement of `identity_audit_logs`, Tier B/C refinements, field encryption (D-S3-04) if platform encryption is accepted, D-S3-08 consent wording beyond the minimum (counsel may make it blocking), cosmetic items. **Blocked:** D-S3-11 third-party exposure (BLOCKED — PRODUCTION API REQUIRED).
**Stage 3 completion checklist (statuses today):**
| # | Item | Status |
|---|---|---|
| 1 | Baseline and risk register | CLOSED |
| 2 | Design report and decision packet | CLOSED (this revision) |
| 3 | Founder decisions on D-S3-01…12 | OPEN |
| 4 | Backups: decrypt test, deletions, storage backup, custody | OPEN |
| 5 | Keyed hashing implemented and verified | OPEN (design only) |
| 6 | Immutable-record protections installed and verified | OPEN (design only) |
| 7 | Role model: wildcards retired, permissions enforced | OPEN (design only) |
| 8 | Audit tiers implemented and tested | OPEN (design only) |
| 9 | Document-access path and sensitive-read audits | PARTIAL (one read audited in uncommitted code; IMPLEMENTED — NOT COMMITTED) |
| 10 | Retention policies confirmed by counsel and implemented | OPEN / needs counsel |
| 11 | Incident runbook | OPEN |
| 12 | Third-party exposure review | BLOCKED — PRODUCTION API REQUIRED |
| 13 | Evidence package and register updated; Stage 3 report | OPEN until 3–12 |
Stage 3 is **not complete**. **I am stopping and waiting for your explicit founder decisions before any implementation.**


---
# REVISION 3 (2026-11-30) — founder dispositions recorded; final specifications for review
**Status of this revision:** design and evidence only. **Nothing in this revision is implemented.** No code, migration, hosted write, secret, key, deletion, anonymisation, staging, commit or deployment was made. The three Stage 3 files are unchanged and unstaged (diff sha256 `31ebf57b68e5d9b208c18fafd748107ac911353d01db0cb19325b78e84353483`, on `ebb2a78`); Chiuba-dev history is 258; Stage 2 stays CLOSED and accepted. Each item below shows status, evidence, risk and rollback or recovery. Approvals in principle are **not** permission to implement.

## S1. Founder dispositions recorded (2026-11-30) and the work they authorise
| Decision | Founder disposition | Work authorised now | NOT authorised |
|---|---|---|---|
| D-S3-02 | APPROVED — OWNER DECRYPT TEST AND RECOVERY VALIDATION; **DELETION NOT APPROVED** | prepare and hand over the owner decrypt test; independent assessment of the incomplete dump; storage-inclusive routine-backup design; file-by-file disposition | any deletion, any use of the October passphrase by me |
| D-S3-01 | APPROVED IN PRINCIPLE — HMAC-SHA-256; **IMPLEMENTATION DEFERRED** | design, collision/migration/recovery review, counsel wording, final custody and migration decision sheet | generating, installing or rotating any secret; rewriting any hash; any database change |
| D-S3-03 | APPROVED IN PRINCIPLE — record-integrity protection; `identity_audit_logs` is KEPT; A-7 re-issued here | exact specification for review | installing any trigger or lock; altering records |
| D-S3-06 | APPROVED IN PRINCIPLE — least-privilege roles; **assignments and wildcard retirement deferred** | final role matrix, seven-step retirement plan and verification criteria | assigning anyone, inventing a second reviewer, removing any wildcard |
| D-S3-09 | APPROVED IN PRINCIPLE — three-tier audit architecture | transaction and failure design, call-site classification, test plan | changing `logAdminAction` or any call site |
| D-S3-05 | APPROVED — PREPARE COUNSEL BRIEF; periods and deletion rules deferred | the counsel brief (`CHIUBA_KYC_STAGE3_COUNSEL_BRIEF.md`) | any retention change, deletion or anonymisation |
| D-S3-07 | the three files stay uncommitted; revise the design first | complete document-access design; the separable error-masking change presented as a diff and test plan | staging or committing any of the three files |
Order (as directed): 1 decisions and external dependencies → 2 backup recovery and protection → 3 administrator role groundwork → 4 immutable identity-record protections → 5 audit reliability → 6 sensitive document access → 7 keyed BVN hashing → 8 retention and privacy controls. Counsel work may run alongside; no deletion or anonymisation before policy approval.

## S2. D-S3-02 — backup recovery and protection (status: OPEN — awaiting the owner's decrypt test)
**Owner-operated test:** handed over as `CHIUBA_KYC_STAGE3_OWNER_DECRYPT_TEST_RUNBOOK.md` (exact commands, expected hashes, what to send back). I do not have, request or guess the October passphrase. Until it passes, the October backups are **unproven**.
### Independent assessment of the 16 MB incomplete plaintext dump (done; hashes and counts only, no data displayed)
Method: for each of the 148 tables, `pg_restore -a -t <table>` of both dumps piped into SHA-256 or row counters. Results (evidence in `docs/evidence/money_movement_closure/kyc_stage3/partial_vs_full_dump_*.txt`):
- The incomplete dump (taken 2026-10-26 19:51, 44 minutes before the full dump) holds **198,489 rows against 331,724** in the full dump: **49 tables are truncated**, 99 tables have the same row count.
- **99 of 99** equal-count tables are identical as sets of rows.
- Of the 49 truncated tables, **48 contain only rows that also exist byte-identically in the full dump**; one table (`notifications`, 227 of its rows) has **one row** whose stored value differs from the full dump's version of the same notification id (an earlier state of one notification, not identity data).
- It holds **no row that the full dump lacks** and no identity-record value that differs. **Conclusion:** it contains no unique business or identity data beyond one older notification row; it is not proven redundant for that row, so it is **retained** (founder instruction) and still sits in plaintext until deletion is separately approved.
### The 27 October storage archive (23 objects) — protected as the only storage backup
Retain; make a second copy (encrypted) off the laptop once the decrypt test passes; verify with its inventory hashes (`f64f30e6…b91a`, 23 files, 10,003,949 bytes). It must not be deleted or moved until the routine storage backup exists and has passed a restore test.
### Routine backup design that includes storage objects (not implemented)
(1) Nightly or per-release job: list every object in the private buckets (`identity-documents`, `ticket-attachments`, `statements`; currently 0, 21, 2 objects) through the authenticated storage API with the service key held only in the job environment. (2) Stream each object into GnuPG (AES-256, passphrase from the custody arrangement), never writing plaintext objects to disk. (3) Write an inventory (bucket, path, size, SHA-256, timestamps) and sign its hash into the backup manifest next to the database backup, so the backup set is "database + storage + inventory". (4) Restore test each quarter: decrypt to a temporary folder, recompute every SHA-256, compare with the inventory, then discard the folder. (5) Alert when the object count in storage differs from the inventory by more than newly created objects. (6) Keep the same two-copy rule as the database backups (laptop plus an off-laptop copy). Risks: the job holds a powerful key; objects uploaded during the run are picked up by the next run; large objects need bounded memory. Rollback: the job is additive; disabling it returns to today's state.
### File-by-file disposition (nothing is deleted; "may eventually be deleted" requires your separate approval after the checks)
| File | Contents / exposure | Disposition now | Eventual fate | Conditions before any deletion request |
|---|---|---|---|---|
| `chiuba-dev-public-2026-10-26.dump` (24 MB plaintext) | full `public` dump, 148 tables, 331,724 rows | **RETAIN** (plaintext exposure continues) | may be deleted | owner decrypt proof + comparison of the October values in the decrypted copy with this file (hash equality of the stream, then per-table hash comparison) + your approval |
| `…dump.sha256`, `MANIFEST`, `table-counts` | metadata | **RETAIN** | keep | — |
| `superseded-incomplete-dump.partial` (16 MB plaintext) | truncated earlier snapshot; one older notification row | **RETAIN** | may be deleted | same as above; plus your decision on the one older row |
| `encrypted\chiuba-dev-public-2026-10-26.dump.gpg` and `chiuba-pjvspgmc-public-2026-10-27.dump.gpg` | encrypted October dumps | **RETAIN** and prove by the decrypt test | keep until a periodic encrypted-archive policy replaces them | decrypt proof |
| `encrypted\chiuba-pjvspgmc-storage-2026-10-27.tar.gz.gpg` | the only backup of the 23 storage objects | **RETAIN and BACK UP** (second copy off the laptop) | keep | decrypt proof and restore test |
| `chiuba-all-refs-2026-10-07.bundle` and `chiuba-pre-history-clean-2026-10-27.bundle` | source only; all 14 plus 1 tip commits exist in the current repository (122 reachable) | **RETAIN** while their redundancy is documented here | may be deleted | founder approval; confirmation the repository is master and not rewritten; the encrypted bundle copy stays |
| `chiuba-uncommitted-worktree-2026-10-07.tar.gz` | 28 files + one `desktop.ini`; **10 source files exist nowhere in git**; `.mcp.json` is 23 bytes (cannot hold a credential), 0 secret patterns found | **TREAT AS SENSITIVE; ENCRYPT** (new encrypted copy) before any deletion; **PRESERVE the 10 files** | plaintext copy may be deleted after the encrypted copy is verified | your approval to create the encrypted copy and then separate approval to delete the plaintext |
| `superseded-2026-10-30\*` (13 KB) | proposed-migration copies, present in the repository | **RETAIN** | may be deleted | approval |
| BKP-2026-11-27, -28, -29 (retention root) and BKP-2026-11-30-01…-04 (staging) | current encrypted backups (public schema) | **RETAIN**; make an off-laptop copy of the newest | rotate by the three-folder rule | custody arrangement (S3) |
**Verifying that historical values are preserved (after the owner test):** (1) decrypt-stream sha256 equals `5adeca2f…973a`; (2) `pg_restore -l` shows 148 table-data entries; (3) per-table hash comparison between the decrypted stream and the plaintext file is identical; (4) restore the stream into a throw-away local database and compare 148 table counts with `table-counts-2026-10-27.txt`. Any difference stops the process. **Risk if skipped:** deleting the plaintext first could destroy the only readable October values (the newer backups do not hold them). **Recovery plan:** none is needed because nothing is deleted.

## S3. D-S3-01 — keyed BVN hashing: final key-custody and migration decision sheet (implementation DEFERRED)
**Fixed by the founder:** HMAC-SHA-256; versioned keys; managed production secret store; independent recovery custody; key check value; six-month recovery tests; documented rotation and compromise procedures; legacy matching preserved; lazy upgrade when owners next verify; production keyed from the start; `bvn_checks` untouched; privacy wording to counsel; no secret generated or installed; the production host and secret store are **not assumed**.
### Custody sheet (three copies made practical)
| Copy | What it is | Holder | Practical rule | Failure it protects against |
|---|---|---|---|---|
| 1 Operational | the hosting platform's secret store (platform to be chosen: **decision needed**) | the backend only; you administer | never exported except for copy 2/3; access list of one person | server loss or redeploy |
| 2 Recovery A | an entry in your password manager (secure note, not a file) | you | entry titled with the key version and check value; manager protected by your master secret and its own recovery method | loss of the platform account |
| 3 Recovery B | a printed, sealed, dated copy in a separate physical location (home safe or bank box); optional Shamir split into 3 shares (any 2) with one share held by a trusted person who cannot use it alone | you (and optionally one trusted person) | opened only for a recovery test or a real recovery; reseal and re-date after every test | loss of both accounts; your unavailability |
**Key check value (KCV):** first 16 hex characters of HMAC(key, "chiuba-key-check-v<N>"); recorded in the central register next to the version; a recovered key is accepted only if it reproduces the KCV; nobody reads the key to verify it. **Six-month recovery test:** alternate copy 2 and copy 3: retrieve, compute the KCV, compare, confirm copy 1 still matches, record date, who, result; a failed test is an incident. **Start-up guard:** production refuses to start if the active key is missing, shorter than 32 random bytes, or its KCV does not match the register value (prevents a wrong key silently orphaning every claim).
### Rotation and compromise
**Rotation (annual, or when staff with access change):** generate version N+1 in the secret store; add it to copies 2 and 3 and the register with its KCV; deploy; new hashes use N+1; presenting a number upgrades a matching row to N+1; old versions stay valid for lookup until the retirement date you set; retire only when a report shows no row at that version or you accept re-verification for the rest. **Compromise:** treat as an incident (D-S3-12): record the time; rotate immediately; assume hashes made under the old key for guessable numbers are weak; keep the old key only for matching; force re-presentation as owners next verify; review secret-store access logs; counsel decides whether affected customers are told.
### Matching, collision, migration and recovery review
- **Collision:** v1 (unkeyed SHA-256) and v2 (HMAC-SHA-256 with a secret key) are 256-bit values from unrelated functions; an accidental equality is cryptographically negligible, so one column can hold both and the existing unique constraint on (`identifier_type`, `identifier_hash`) remains valid.
- **Concurrency gap found and closed in the design:** a v1 claim being upgraded in one transaction while another account presents the same number could insert a fresh v2 claim, giving **two claims for one number**, because the two hashes differ until the upgrade commits. Design: `claim_identity` takes a **transaction-level advisory lock keyed on the legacy hash** (always computable from the number) before any lookup or write, serialising every presenter of the same number regardless of version; once no v1 rows remain the lock can be dropped. The earlier same-account race (KYC-28) must be re-tested under the new function.
- **Per-record plan:** 31 identity claims — looked up by v2 then v1; a v1 hit by the same account is upgraded (claim, owner's profile hash, version) in one transaction; a v1 hit by another account runs today's conflict logic; the 2 held (ownerless) claims stay v1 and are matched as held legacy duplicates. 36 profile hashes — upgraded with their claim. 9 conflict cases — upgraded with their claim, or left at v1 until resolved. 36 `bvn_checks` — unchanged; new checks write v2; matching never reads `bvn_checks`.
- **Recovery scenarios:** key lost → every v2 claim becomes unmatchable (re-verify; nothing exposed); wrong key deployed → start-up guard refuses; crash mid-upgrade → single transaction, nothing half-done; database restored to before an upgrade → rows return to v1 and match again by legacy lookup; restore after a rotation → both key versions must exist.
- **Production:** no legacy rows; every claim v2 from the first customer; no advisory lock needed.
### Privacy wording for counsel (NOT to be published until counsel confirms)
Do not publish "never recoverable". Draft for review: "We do not store your BVN or NIN. We keep a one-way, secret-keyed fingerprint of it, used only to check that one identity is not registered twice. The secret key is stored separately from our database." Counsel must confirm accuracy (a keyed fingerprint can be matched by anyone who holds the key and a candidate number), the lawful basis and the retention of the fingerprint (see the counsel brief).
### Founder decisions required before implementation
1. Production host and secret store. 2. Who holds copy 3 (and whether a third person holds a Shamir share). 3. Rotation period and the retirement rule. 4. Confirmation of the advisory-lock design and the lazy upgrade. 5. That legacy Chiuba-dev rows stay v1 (test data). 6. Counsel's acceptance of the privacy sentence. 7. Cut-over date and approval of the migration batch (scope, risks, rollback presented first).

## S4. D-S3-03 — record-integrity protection: final specification for review (nothing installed)
**Decisions folded in:** `identity_audit_logs` is **kept** and protected; the deferred A-7 lock is **re-issued** here (new migration version, new hash, extended to the two hash columns). Reusable mechanisms already in the database: `audit_block_mutation()` (blocks UPDATE, DELETE and TRUNCATE; used by `audit_logs` and `admin_actions`) and `guard_reserved_*` insert guards. Corrections use controlled functions that set a transaction-local flag (`SET LOCAL chiuba.integrity_bypass = '<function name>'`) which the trigger checks; a plain service-role statement never carries it.
| # | Table | Exact protection | Columns / operations protected | Allowed through | Writers today | Direct paths | Correction / reversal | Rollback |
|---|---|---|---|---|---|---|---|---|
| 1 | `kyc_actions` | `audit_block_mutation` (BEFORE UPDATE/DELETE row, BEFORE TRUNCATE statement) | all columns, UPDATE, DELETE, TRUNCATE | INSERT by `apply_kyc_decision` | that function | service role | a wrong decision is corrected by a new decision row | drop triggers |
| 2 | `identity_audit_logs` | same; **kept**; documented as unused | all | INSERT | none | service role | none | drop triggers |
| 3 | `identity_claims` | trigger: refuse DELETE and TRUNCATE; refuse UPDATE unless flag ∈ {`claim_identity`, `resolve_identity_conflict`, `upgrade_identity_hash`, `execute_erasure_claim`} | all columns; DELETE | those four functions | `claim_identity`, `resolve_identity_conflict` | service role | assignment on resolution; version upgrade; release on erasure (separate approved function) | drop trigger |
| 4 | `identity_conflict_cases` | refuse DELETE/TRUNCATE; UPDATE only open→resolved setting outcome, reviewer, reason, `resolved_at` once; flag ∈ {`resolve_identity_conflict`, `upgrade_identity_hash`} | all columns after resolution | those functions | `claim_identity`, `resolve_identity_conflict` | service role | reopening = a new case | drop trigger |
| 5 | `kyc_profiles` | column privileges: no UPDATE/INSERT/DELETE on `kyc_tier`, `kyc_status` for the service role (A-7 mechanism); `SECURITY DEFINER` functions unaffected | tier, status; DELETE | `apply_kyc_decision`, `create_user_onboarding` | those | service role; the remaining sandbox test | decision function | restore grants (rollback file) |
| 6 | `profiles` (columns only) | column privileges: REVOKE table-wide UPDATE, GRANT UPDATE on every other column (re-computed at install time); protected: `kyc_tier`, `kyc_status`, **`bvn_hash`, `nin_hash`** | those four columns | `apply_kyc_decision`, `claim_identity`/`upgrade_identity_hash`, `anonymise_personal_data` (does not touch them), `create_user_onboarding` | 7 application sites and 7 functions (listed in R4 above) | service role | tier/status by decision; hashes by claim/upgrade functions; name/date-of-birth corrections by a staff-reviewed function with before/after (D-K4, later) | restore grants |
| 7 | `bvn_checks`, `nin_checks` | `audit_block_mutation` | all | INSERT by `recordIdentityEvidence` | that function | service role | none: a new check is a new row | drop triggers |
| 8 | `identity_verification` | trigger: refuse DELETE/TRUNCATE; refuse changing a verified flag true→false and changing `provider_reference` once set | flags, reference | forward updates by onboarding and liveness routes | `create_user_onboarding`, `auth.ts` 313/437/880, dev simulation | service role | retries set flags forward | drop trigger |
| 9 | `identity_documents` | trigger: refuse DELETE/TRUNCATE; UPDATE only `status`, `reviewed_at` from pending once, and `document_number` clearing by the erasure function | all except those | reviewer route (`admin.ts` 666–681), erasure function | `auth.ts` 1294 insert; reviewer | service role | re-review = a new review row (design) | drop trigger |
| 10 | `sanctions_checks` | `audit_block_mutation` | all | INSERT | `sanctionsScreening.ts:37` | service role | none | drop triggers |
| 11 | `consent_records` | refuse DELETE/TRUNCATE; UPDATE only `withdrawn_at` NULL→value | all except `withdrawn_at` | withdrawal (`compliance.ts` 171) | `compliance.ts` 63/171 | service role | none | drop trigger |
| 12 | `aml_cases` | refuse DELETE/TRUNCATE | rows | workflow updates | `fraud.ts:393`, `admin.ts` 2421/2460 | service role | status workflow | drop trigger |
(12 rows cover 13 tables: row 7 holds two.) **Relationship to existing objects:** `audit_logs`, `admin_actions` and `events` keep their triggers; `trg_profile_test_origin` on `profiles` is unaffected (not a protected column); the founder/wildcard guards on `admin_users`/`admin_roles` are unchanged.
**A-7 re-issue:** the old file (`20261118100500`, sha `7232f055…2b49`) is superseded by one migration that (a) applies the column privileges for rows 5 and 6 including the hash columns, (b) installs the triggers above, (c) ships a rollback that restores the previous grants and drops the triggers. Preconditions (unchanged from Stage 2): the decision function is the only application writer; fixtures moved (done) and the `vfd-sandbox-e2e` direct write moved to the function; the function allow-list updated for the hash-upgrade design.
**Operational dead-end checks (must pass before approval):** an erasure, a hash upgrade, a conflict resolution, a verification retry, a consent withdrawal, a document review, a phone change and a profile avatar change are each exercised on a restored copy with the triggers installed; each must succeed; each forbidden statement (direct tier update, delete of a claim, update of a check) must fail. **Migration risks:** fixtures and tools that write directly will fail (by design); a column added to `profiles` later is not granted automatically (recompute the grant list in the migration and add a test that fails when a new column is not granted); the service role's TRUNCATE is covered; restoring a backup into a database with the triggers requires `session_replication_role = replica` for the restore only. **Recovery:** rollback file plus the fresh backup taken first; no existing record is altered by installing the protections.

## S5. D-S3-06 — final role and permission matrix for founder review (assignments and wildcard retirement DEFERRED)
**Facts:** two active administrators, both wildcard: `Superadmin` and `dev_edition_super_admin`; `founder_owner` (wildcard, 0 holders); eight named roles with 0 active holders. **Granted but unenforced:** `view_sensitive_identity`, `investigate_signals`. **Enforced but held only by wildcards (18):** see the table. I have assigned nobody and invented no second reviewer.
### Permission inventory and proposed home (route evidence from static analysis)
| Permission | Enforced at (examples) | Proposed named role(s) (least privilege) | Sensitivity |
|---|---|---|---|
| `review_kyc` | `admin.ts` KYC approve/reject/documents list/document review | `compliance_officer`, `compliance_investigation` | identity |
| `view_sensitive_identity` | **none today** (to be enforced on every identity-document and recovery read) | `compliance_investigation` only | identity-critical |
| `investigate_signals` | **none today** | decide: enforce on the security-signal views or remove | security |
| `review_identity_conflicts` | `adminRecovery.ts:15` | `compliance_investigation` | identity ownership; needs an independent reviewer |
| `review_account_recovery` | `adminRecovery.ts:14` | `compliance_investigation` (decider), `support_admin` (request only) | identity; two people |
| `manage_admins` | `adminStaff.ts:20`, `admin.ts:3326` | `founder_owner` only | authority |
| `manage_fees`, `manage_referral_policies` | `admin.ts` 2016/2057, 2286/2321 | `finance_reconciliation` (fees), `risk_officer` (referral policy) with founder approval | financial policy |
| `manage_system_state`, `manage_system` | maintenance transitions, system routes | `founder_owner`, `risk_officer` (system) | operational authority |
| `manage_broadcasts` | `admin.ts:3442` | `operations` | customer communication |
| `manage_provider_reconciliation` | `adminProviderReconciliation.ts` | `finance_reconciliation` | financial integrity |
| `view_money_integrity` | money-integrity and operating-funds views | `finance_reconciliation`, `read_only_auditor` | financial read |
| `view_decisions`, `review_ai_findings`, `correct_failure_attribution` | decision explanations, AI findings, attribution corrections | `risk_officer` (decisions, attribution), `read_only_auditor` (view) | analysis |
| `migrate_group`, `seed_group`, `dissolve_group`, `remove_member` | group admin routes | `operations` (migrate, seed); `risk_officer` + second approval (dissolve, remove) | irreversible group effects |
| `log_actions` | `index.ts:898–936` incl. **POST /security/admin-actions** (caller-supplied action type) | `read_only_auditor` for the GETs; the POST should be removed or restricted (it can forge audit entries) | audit integrity |
| `dev_tools` | `devEdition.ts:26` | development only; absent in production | development |
Other enforced keys already on named roles stay as they are (`freeze_user`, `reverse_transactions`, `release_withdrawal`, `manage_support`, `manage_aml_cases`, …).
### Minimum independent authority per sensitive action
| Action | Minimum | Without an independent second person |
|---|---|---|
| KYC approve Tier 1, reject | one authorised reviewer, reason required | allowed (single person, audited) |
| **KYC approve Tier 2 and Tier 3** | **two different authorised people** (maker and checker) with reviewed evidence | **tiers stay DISABLED** |
| Identity-conflict resolution, assigning a disputed identity | a reviewer independent of every claimant and of the original claims, plus the founder | decisions limited to `keep_existing` on synthetic data with a recorded statement; none for real customers |
| Sanctions-hold release | two people | not performed; the hold stands |
| Account-recovery decision | requester ≠ decider | not performed for real customers |
| Sensitive document access | one holder of `view_sensitive_identity`, assigned case, written reason, audit first | refused if the audit write fails |
| Reverse a transaction ≥ threshold, suspense refund | two people (exists) | not performed above the threshold |
| Fee, risk-policy, referral-policy change | one proposer + founder approval | founder approves; flagged single-person |
| Manage administrators and roles | founder plus a recorded second confirmation | founder alone is acceptable only before launch |
| Emergency (break-glass) | founder, reason, time box, reviewed afterwards | the reviewer is the founder; recorded as such |
**Conflicts of interest (to be enforced in code):** requester ≠ approver; reviewer not a claimant, account owner or case participant; `manage_admins` holder cannot raise their own role; nobody approves Tier 3 and releases the resulting limits; every audit read is itself logged; the forging path `POST /security/admin-actions` is closed.
### Seven-step wildcard retirement plan (all deferred; each step needs approval)
1. **Define** named roles and map every enforced permission to a role (table above), reviewed by you. *Verify:* a script lists every enforced permission and fails if one has no named-role home.
2. **Implement enforcement gaps:** enforce `view_sensitive_identity` (and decide `investigate_signals`); close the `log_actions` POST. *Verify:* tests prove 403 without the permission and 200 with it; route-by-route matrix.
3. **Create or confirm** the named roles in a test environment and record a 200/403 matrix for every admin route per role. *Verify:* the matrix equals the approved table; no role gains an unlisted route.
4. **Define break-glass:** the single `founder_owner` wildcard with reason and time box, alerting on use. *Verify:* every use produces an alert and an audit row.
5. **Move the active administrators** to named roles (you assign holders; I do not). *Verify:* each person performs their normal duties with no 403 on legitimate routes.
6. **Deactivate** `dev_edition_super_admin` and set `dev_tools` to development-only. *Verify:* production configuration test fails if a wildcard other than `founder_owner` is active.
7. **Convert `Superadmin`** to named roles; keep only break-glass. *Verify:* founder/wildcard guard tests pass; a production boot check refuses to start with more than one active wildcard.
**Consequence of having no second reviewer (summary):** Tier 2 and Tier 3 stay disabled; sanctions release, identity-ownership decisions and account recovery for real customers are not performed; sensitive reads still work with one authorised holder because they are audited, not dual-controlled.

## S6. D-S3-09 — three-tier audit architecture: transaction and failure design (implementation not authorised)
Counts are fixed by the founder: **Tier A 36, Tier B 27, Tier C 3** (66 actual call sites). Annex S6-A lists every site. `logAdminAction` and its call sites are **not** changed. Existing facts: `admin_actions` and `audit_logs` are append-only; neither has an idempotency key; `audit_logs` has `correlation_id`, `request_id`, `transaction_id`.
### Tier A — fail closed (sensitive identity, financial integrity, administrator permission, material policy)
- **Rule:** success is never reported unless the audit evidence is persisted.
- **Transaction boundary:** where the action is a database function, the audit insert is **inside the same function and transaction** (as `apply_kyc_decision` already does with `kyc_actions`); the HTTP layer returns success only after the function returns. Where the action is application code, the audit row is written **first** with an `intent` record, the action runs, and a `completed` record follows; if the first write fails the action does not start; if the action fails, the intent row stays as evidence of the attempt.
- **Duplicates:** a new nullable `idempotency_key` column with a unique partial index on `admin_actions` (and `audit_logs`), key = action + target + request id; a retry returns the stored result and writes nothing new.
- **Partial failures:** intent without completion is found by a reconciliation query (intent rows older than N minutes with no completion) and alerted.
- **Evidence preservation:** the attempt is also logged to the application log with the correlation id; a refused action never leaves a silent gap.
- **Alerting/reconciliation:** immediate operator alert on any Tier A audit failure; a daily job compares actions to audit rows.
- **Retry:** the caller repeats the same request (same idempotency key); no automatic retry of the business action.
- **Tests:** per Tier A route: injected audit failure → no state change, safe error, alert fired; success → exactly one audit row; duplicate request → one row; concurrency → one row; crash between steps → reconciliation finds the intent.
### Tier B — alert and controlled fallback (operational actions)
- **Failure behaviour:** the action completes; the audit failure is never silent.
- **Fallback:** a durable, append-only `audit_fallback` table (or a local append-only file when the database is the failure) holding the full payload; an alert through `runInBackground(…, { critical: true })`.
- **Transaction boundary:** separate statement after the action; acceptable because a replay can reconstruct it.
- **Duplicates/retry/reconciliation:** the replay job inserts into `admin_actions` with the idempotency key and marks the fallback row replayed; fallback rows older than a set age raise an alert.
- **Tests:** injected failure → action completes, alert fired, fallback row exists; replay inserts exactly once; replay failure keeps the row.
### Tier C — asynchronous (informational: MFA verified, dev tools, readiness evaluations)
- **Delivery:** in-memory queue with bounded retry and backoff; on exhaustion write to the same fallback table; alert on any loss; monitoring of queue length.
- **Tests:** injected failure → the request is unaffected, retries happen, exhaustion writes the fallback and alerts.
### Cross-cutting
Promotion rule: any site that exposes identity data becomes Tier A (for example the support customer-context view and the user detail view). The shared function is untouched; Tier A and B use new, separate functions so existing behaviour does not change by accident. Dependency: Tier A "inside the transaction" is clean only after the action is a database function; for the rest "audit first" applies until then.
### Annex S6-A — all 66 call sites by tier
| Tier | Call site | Action type |
|---|---|---|
| A | `lib/adminApprovals.ts:95` | approval_requested |
| A | `lib/adminApprovals.ts:104` | approval_consumed |
| A | `lib/groupMigration.ts:310` | migrate_group_leader_resolved |
| A | `lib/groupMigration.ts:830` | migrate_group_activated |
| A | `middleware/requireManageSystem.ts:13` | system_operation_denied |
| A | `middleware/requireManageSystem.ts:22` | system_operation |
| A | `routes/admin.ts:503` | kyc_approved |
| A | `routes/admin.ts:585` | kyc_rejected |
| A | `routes/admin.ts:636` | kyc_documents_viewed |
| A | `routes/admin.ts:681` | identity_document_reviewed |
| A | `routes/admin.ts:786` | flag_transaction |
| A | `routes/admin.ts:1035` | reverse_transaction |
| A | `routes/admin.ts:1261` | seed_group |
| A | `routes/admin.ts:1411` | admin_dissolve_group |
| A | `routes/admin.ts:1483` | admin_remove_member |
| A | `routes/admin.ts:2044` | create_fee_rule |
| A | `routes/admin.ts:2073` | isActive |
| A | `routes/admin.ts:2222` | create_risk_policy |
| A | `routes/admin.ts:2251` | isActive |
| A | `routes/admin.ts:2308` | create_referral_reward_policy |
| A | `routes/admin.ts:2337` | isActive |
| A | `routes/admin.ts:2427` | assign_aml_case |
| A | `routes/admin.ts:2478` | resolve_aml_case |
| A | `routes/admin.ts:2646` | review_str_report |
| A | `routes/admin.ts:2699` | submit_str_report |
| A | `routes/admin.ts:2912` | resolve_fraud_flag |
| A | `routes/admin.ts:3236` | create_risk_flag |
| A | `routes/admin.ts:3290` | resolve_risk_flag |
| A | `routes/admin.ts:3458` | platform_broadcast_sent |
| A | `routes/adminOps.ts:688` | outward_payment_resolve |
| A | `routes/adminOps.ts:717` | outward_payment_evidence_attach |
| A | `routes/adminOps.ts:735` | outward_payment_resolve_with_evidence |
| A | `routes/adminRecovery.ts:75` | account_recovery_${decision} |
| A | `routes/adminRecovery.ts:111` | account_recovery_open_lost_number |
| A | `routes/adminRecovery.ts:186` | identity_conflict_resolve |
| A | `routes/support.ts:1180` | open_chargeback |
| B | `index.ts:377` | resolve_reconciliation_mismatch |
| B | `lib/attributionAuthority.ts:42` | failure_attribution_recorded |
| B | `lib/attributionAuthority.ts:64` | failure_attribution_confirmed |
| B | `lib/attributionAuthority.ts:97` | failure_attribution_resolution_lost_race |
| B | `lib/attributionAuthority.ts:102` | failure_attribution_conflict_resolved |
| B | `lib/attributionCorrections.ts:100` | failure_attribution_corrected |
| B | `lib/groupMigration.ts:115` | migrate_group_checkpoint_created |
| B | `lib/groupMigration.ts:177` | migrate_group_member_claim_added |
| B | `lib/groupMigration.ts:212` | migrate_group_submitted_for_confirmation |
| B | `lib/groupMigration.ts:282` | migrate_group_leader_restore_failed |
| B | `lib/groupMigration.ts:404` | migrate_group_member_linked |
| B | `lib/groupMigration.ts:534` | action |
| B | `routes/admin.ts:3033` | open_dispute |
| B | `routes/admin.ts:3071` | assign_dispute |
| B | `routes/admin.ts:3108` | resolve_dispute |
| B | `routes/admin.ts:3160` | close_dispute |
| B | `routes/adminAuditOps.ts:64` | claim_audit_discrepancy |
| B | `routes/adminAuditOps.ts:84` | resolve_audit_discrepancy |
| B | `routes/adminMfa.ts:65` | mfa_failed |
| B | `routes/adminOps.ts:401` | action |
| B | `routes/adminOps.ts:476` | decision |
| B | `routes/support.ts:739` | view_ticket_customer_context |
| B | `routes/support.ts:841` | update_ticket_status |
| B | `routes/support.ts:912` | assign_ticket |
| B | `routes/support.ts:1050` | escalate_ticket |
| B | `index.ts:942` | ? |
| B | `lib/ai/aiFindings.ts:307` | ? |
| C | `routes/admin.ts:3562` | intelligence_readiness_evaluated |
| C | `routes/adminMfa.ts:62` | mfa_verified |
| C | `routes/devEdition.ts:32` | dev_tool_${action} |

## S7. D-S3-05 — retention and privacy: counsel brief prepared (periods and deletion rules DEFERRED)
The legal and policy brief is `CHIUBA_KYC_STAGE3_COUNSEL_BRIEF.md`: the data categories, the distinction between keeping an identity claim and keeping personal information, the existing 18 provisional policies and the missing ones, a step-by-step account of what the existing erasure does to hashes, claims and identity records, and the specific questions for counsel. **No statutory period is stated anywhere; nothing is implemented; no deletion or anonymisation may occur before counsel's advice and your policy approval.**

## S8. D-S3-07 — sensitive document access: complete design (the three files stay uncommitted)
**Why the current diff is insufficient:** it audits one list endpoint, fails open, still returns the raw storage path and the document number to administrators, and has no reason, permission or expiry. **Do not rely on the bucket staying empty.**
### End-to-end access path (design; nothing built)
1. **Authorisation:** the caller must hold `view_sensitive_identity` (enforced, not merely granted), be assigned to the customer's open review or recovery case, and supply a **written reason** (minimum length) and the case reference.
2. **Audit before access (Tier A):** the backend writes an access record (actor, customer, document id, reason, case, requested purpose, expiry time) **and receives confirmation it persisted** before any credential is created. If the write fails the response is a plain refusal, **no URL is created**, and the failure is alerted.
3. **Credential:** the backend asks the storage service for a **signed URL valid for 60 seconds**, one document per URL, created per request and never stored. The API response carries only the URL, its expiry and the audit id; the document list never carries `document_url` or `document_number` (at most a masked suffix).
4. **Leakage protection:** the URL is returned in a JSON body only (never a redirect with the URL in a query string that logs would record); responses carry `Cache-Control: no-store`; the admin client opens the file in a new window with `rel="noreferrer noopener"` and the response of the storage host is served with `Referrer-Policy: no-referrer` where configurable; request logging redacts query strings on that route and on the storage host; the URL is never written to logs, error reports, analytics or the audit row (only the object id and audit id); the 60-second life limits reuse and sharing; one access creates one record, a second view needs a new request and a new reason.
5. **Revocation and expiry:** URLs expire by themselves; deactivating the administrator or removing the permission stops new requests on the next call; a "kill switch" setting can disable all document access without a deployment; an access report lists every access per administrator per week for review.
6. **Failed audit persistence:** refuse; no partial grant; alert; the attempt is logged with the correlation id.
7. **Customer side:** uploads continue to use signed upload URLs (existing); add size and type limits and, if documents become real, malware scanning and a deletion path tied to the retention policy (counsel).
### Complete sensitive-read inventory — each row to become a Tier A read audit (counts and classes only, never content)
`admin.ts:210` (user detail, whole `kyc_profiles` row) · `admin.ts:456` (pending list) · `admin.ts:484, 569` (KYC record before a decision) · `admin.ts:630` (document list; audited only in the uncommitted diff) · `adminRecovery.ts:121–148` (conflict cases, claims, verification for recovery review) · `adminOps.ts:118–450` (profile identity columns) and `:270` (`kyc_profiles` summary) · `support.ts:730` (customer context; already audited, to be promoted) · `lostNumber.ts:43` (claims during recovery: customer flow, system-audited). Internal system reads (rules, fraud, sanctions, financial identity, group migration) are not human reads and need no per-read audit.
### The two error-masking changes: can they be split?
**Yes.** They are the two hunks in `backend/src/routes/auth.ts` (liveness-record failure and phone-user-creation failure) and are independent of the audit change. The exact diff is saved as `docs/evidence/money_movement_closure/kyc_stage3/proposed_split_error_masking_auth_ts.diff` (sha256 `19b0a6e2cc9bf3815b0e4d3d48f9b328978200193401e941cb745e7430777569`, 24 lines; it is the `auth.ts` part of the preserved diff, produced without changing the worktree). **Honest gap:** the preserved diff carries a test only for the document-view audit; **the error masking has no test yet.** Tests needed before any commit: (1) liveness route: the database upsert returns an error with a database message → response 500 with the plain message, body contains no database text, the log line contains only the code; (2) verify-otp route: user creation returns an error with a database message → response 500 with the plain message and no database text; (3) existing behaviour unchanged when no error occurs. I have **not** written, staged or run them (the harness for these routes needs its own fake); a draft would be added only after you approve the split. **Recommendation:** keep all three files uncommitted; when you approve, (a) commit the error-masking change separately with its two tests, and (b) revise the document-audit change into the full access path above before it is integrated.

## S9. Implementation plan (batches; each needs exact scope, risks, dependencies and rollback presented and approved BEFORE execution)
| Batch | Scope (summary) | Depends on | Main risk | Rollback / recovery | Founder approval needed |
|---|---|---|---|---|---|
| 0 | decisions; counsel engaged; second-reviewer arrangement; hosting and secret-store choice; owner decrypt test | — | delay | none needed | the items in S10 |
| 1 | **Backup recovery and protection:** after the decrypt test, encrypted copy of the worktree archive, off-laptop copies, storage-object backup job design to build; deletion only by separate approval | batch 0 (decrypt test) | passphrase proof fails | nothing deleted | encrypted-copy creation; later any deletion |
| 2 | **Role groundwork:** enforce `view_sensitive_identity`, close the audit-forging POST, define named roles in a test environment | named-role table approved | legitimate 403s | revert code; no data change | roles, enforcement list |
| 3 | **Integrity protections + A-7 re-issue:** triggers and column locks | batch 2; fresh backup; sandbox test moved | blocks a legitimate writer | rollback file + backup | the exact table list and migration |
| 4 | **Audit reliability:** idempotency keys, intent/completion, fallback table, Tier A/B/C functions; call-site migration in small steps | batch 3 | audit outage refusing actions | revert call sites; fallback table is additive | the tiering and each call-site group |
| 5 | **Document access path:** signed-URL service, reason and permission, read audits, kill switch; then the revised three files | batches 2 and 4 | URL leakage mistakes | feature switch off | the path design and diff |
| 6 | **Keyed hashing:** versioned columns, dual-lookup `claim_identity`, advisory lock, key check at start-up, upgrade-on-verify; production keyed | custody ready; batch 3 allows the upgrade function | normalisation errors; key loss | stop upgrading; legacy path stays | custody sheet, host, cut-over |
| 7 | **Retention and privacy controls:** unconfirmed policy rows, `plan_erasure` extension; deletion jobs only after counsel and policy approval | counsel; batches 3 and 6 | irreversible deletion | none for deletion — hence approval-gated | counsel advice + policy |
No two batches change the same tables at the same time; batches 3, 4 and 6 all touch identity tables and are strictly sequential.

## S10. Remaining decisions, external dependencies, launch blockers, verification and completion criteria
**Decisions still needing your explicit approval:** (1) the owner decrypt test (a founder action) and, after it, any deletion; (2) encrypted copy of the worktree archive; (3) production host and secret store; custody holders; rotation and retirement; (4) the final 12-row protection specification and the A-7 re-issue; (5) the named-role table, holders, and any second reviewer; (6) the tier assignments for the 66 sites; (7) counsel's advice and then the retention policy; (8) the document-access path and the split of the error-masking change; (9) every implementation batch.
**External dependencies:** counsel (retention periods, erasure versus duplicate prevention, biometric consent, privacy wording, backup retention); an independent second reviewer or external reviewer; the production host and secret store; the owner's October passphrase test; the real provider for D-S3-11 (BLOCKED — PRODUCTION API REQUIRED).
**Launch blockers:** keyed hashing live in production (S3); named roles with no stray wildcards and `view_sensitive_identity` enforced; record-integrity protections on `kyc_actions`, `identity_claims`, `kyc_profiles` tier columns and the `profiles` lock; Tier A audit for KYC and money actions; the document-access path before any real document is accepted; backup custody with a verified restore using the recovery copy; the incident runbook; counsel's confirmation of retention and the privacy wording; Tier 2 and Tier 3 disabled unless two independent reviewers operate. **Non-blocking:** field encryption beyond platform encryption (D-S3-04) if accepted; Tier B/C refinement; deleting the plaintext October files (important, but not a launch gate once access to this laptop is controlled); consent wording beyond the minimum unless counsel says otherwise.
**Verification and completion criteria (Stage 3 may be CLOSED only when every row is evidenced):**
| # | Criterion | Evidence required | Status today |
|---|---|---|---|
| 1 | Identity data protected by the approved hashing architecture | production uses v2 only; KCV matches; recovery test recorded | OPEN (design approved in principle) |
| 2 | Legacy matching reliable | tests: v1 hit, v2 hit, cross-account conflict, concurrency with the advisory lock, held claims, upgrade rollback of a crash | OPEN |
| 3 | Core identity records protected | triggers and locks installed on a restored copy first, then hosted; forbidden writes fail, permitted corrections succeed | OPEN |
| 4 | Administrator permissions least-privilege and enforced | 200/403 matrix; no unlisted wildcard; boot check | OPEN |
| 5 | Independent-review controls work, or restricted tiers disabled | a code-level switch refuses Tier 2/3 approvals until two independent reviewers operate, with a test proving refusal | **PARTIAL — disabled by policy only: no real customer has Tier 2/3, but `POST /admin/kyc/:id/approve` still accepts tiers 1 to 3 (it was used on synthetic accounts in the A-9 tests); the technical switch does not exist yet** |
| 6 | Sensitive actions have reliable audit evidence | Tier A tests: no success without persisted audit | OPEN |
| 7 | Sensitive document access controlled end to end | access-path tests, URL expiry, leakage checks, audit-before-access | PARTIAL (one read audited, uncommitted) |
| 8 | Backups and recovery verified | owner decrypt proof, storage backup restore test, off-laptop copy, custody test | OPEN |
| 9 | Retention and privacy have legal confirmation | counsel's written advice and your policy approval | OPEN |
| 10 | Tests, regression and runbooks complete | regression suites, incident runbook, key-rotation and compromise runbooks | OPEN |
| 11 | Production-provider limits documented | D-S3-11 stays BLOCKED — PRODUCTION API REQUIRED | BLOCKED — PRODUCTION API REQUIRED |
**Statuses today:** D-S3-02 OPEN (awaiting the owner); D-S3-01 DEFERRED (implementation) / design APPROVED IN PRINCIPLE; D-S3-03 OPEN (specification for review); D-S3-06 OPEN (matrix for review; assignments DEFERRED); D-S3-09 OPEN (design for review); D-S3-05 OPEN (counsel brief delivered; periods DEFERRED); D-S3-07 PARTIAL — IMPLEMENTED, NOT COMMITTED, NOT APPROVED FOR INTEGRATION; Stage 3 overall OPEN. **I am waiting for your explicit decisions before any implementation batch.**
