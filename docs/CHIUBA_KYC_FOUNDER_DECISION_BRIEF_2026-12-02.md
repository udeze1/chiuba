# CHIUBA KYC: founder decision brief and release-line assessment (2026-12-02)

**Authority:** decisions are recorded only in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` after you decide. **Nothing below is decided or approved.** Every "recommendation" is the engineer's. Evidence for each item: `CHIUBA_KYC_POST_STAGE8_STABILISATION_REPORT.md`. Each decision lists what it would and would not change, so you can answer with "approve / amend / reject" and a date.

---

## 0. Preservation status that bears on every decision
- Existing archive `C:\Users\DELL\chiuba-preservation\2026-12-02_post-stage8\` (5,016 files, manifest re-hashed OK) is unchanged.
- **Post-archive changes, exactly (re-derived by hash against the manifest):** in `chiuba\docs`: `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`, `CHIUBA_KYC_STAGE1_FINDINGS_REGISTER.md`, `CHIUBA_KYC_STAGE7_OPERATIONS_REVIEW_AND_SUPPORT.md`, `CHIUBA_KYC_STAGE8_INTEGRATED_TESTING_AND_WORKSTREAM_CLOSURE.md`, `RECOMMENDATIONS.md` (changed) and `CHIUBA_KYC_POST_STAGE8_STABILISATION_REPORT.md` (new); in `chiuba-integration\backend\tests`: `auth\onboarding-state.isolated.test.ts`, `groupSavings\payout-hold-restricted-recipient.isolated.test.ts`, `isolation-manifest.json`. **That is nine files, not six** (an earlier report said six). Later changes (this programme) are listed in the closure report and in the second delta.
- **Delta 1** `C:\Users\DELL\chiuba-preservation\2026-12-02_post-stage8_delta1\` holds those nine files with their own manifest (verified). A second delta covers later changes.
- **Encrypted staged copy** `C:\Users\DELL\chiuba-backups-staging\2026-12-02_post-stage8-kyc-work\`: archive plus delta in one AES-256 GnuPG file, encrypted with the **existing laptop-only passphrase file** (the established method; passphrase never printed); decrypts to a byte-identical stream (verified). **It is not off-device, it shares the single-copy passphrase, and it is on the same drive (6 GB free, 90% used).**
- **No secure off-device destination or founder-controlled key arrangement is available to me:** the machine has one drive (C:); the only cloud location is a personal OneDrive folder (`ChiubaBackups`, last used 2026-11-28), which I will not write to without your decision; the passphrase has one copy. **BLOCKED — FOUNDER DECISION REQUIRED:** choose the destination(s) and the passphrase custody (see D-S3-10). Safest next action: copy the one encrypted file plus its `.sha256` to two separate places you control, and put the passphrase in a password manager.
- **Excluded from every copy, with the protection each needs:** 14 credential-like files in `chiuba-tools` (names in `tools_EXCLUDED_credential_like_names.txt`): keep only in the password manager or re-create (rotate if they were ever real credentials); `chiuba-tools` binaries and database directories (`pgsql`, `postgrest`: reinstallable, never deleted; `backups`, `backup_rehearsal`, `reg`, `pw`, `s1live`, `rehearsal-data-*`, `runs`: disposable or already covered by the encrypted dumps, back up only if you want the rehearsal evidence); the passphrase file (single copy). **Preservation remains separate from Git; nothing is committed.**

---

## 1. Release line and treasury rollback (recommendation only; no file replaced, no history changed)

### 1.1 Baseline
| | Main `chiuba` | Integration `chiuba-integration` |
|---|---|---|
| Tip | `57d113f` (website, legal documents, group-savings screens/route; 5 commits since `396f25e`) | `ebb2a78` (16 commits since `396f25e`: money-integrity, treasury, KYC Stage 2) |
| Both sides changed | only `isolation-manifest.json` and `AddMoneyGroupScreen.tsx` | |
| Uncommitted | 98 modified, 1,192 untracked (the founder register, 76 KYC documents, Stage 3 to 6 migrations) | 49 modified, 33 untracked (Stage 3 to 8 code and tests) |
| Main's modified backend files | of 39 modified `backend/src` and `backend/scripts` files, **30 are identical to integration's versions** and **9 differ** (`integration-test.ts`, `verify_group1_financial_identity_chain.ts`, `verify_launch_readiness_replay_fixes.ts`, `verify_operational_intelligence.ts`, `audit.ts`, `payoutEngine.ts`, `treasury.ts`, `admin.ts`, `auth.ts`) | |
**Recommendation (NOT APPROVED):** treat the integration lineage as the **backend, migration and KYC baseline** (it holds the only Stage 2 to 8 code, the treasury/OW-90 work and the newer admin-document contract), and bring main's five commits (frontend, website, legal) into it, not the reverse. Before any merge, the 9 differing backend files need a reviewed three-way comparison (their origin is unknown: older main edits or independent work). The two-file overlap makes a later merge structurally small, but I did not merge, copy or test one. **Implications of the work being uncommitted:** a clean checkout of either branch reproduces neither the Stage 3 to 8 behaviour nor the Stage 3 to 6 migrations; the encrypted copy and the archive are the only copies; the Stage 3 to 6 migration files are not even in the tree that holds the code.

### 1.2 `20261118110000_treasury_event_model.down.sql`
**Forward migration** (identical in both trees after line-ending normalisation; installed on Chiuba-dev 2026-11-29, Session A): creates `liquidity_events_once_per_reference` (unique on `(event_type, reference_id)` for recent rows) among four unique indexes. **The same index is also created, with `IF NOT EXISTS`, by two later migrations that are in `supabase/migrations/`:** `20261119100000_treasury_event_durability` and `20261129100000_treasury_outbox_atomicity` (OW-90). It is therefore a shared safeguard with three creators.
| | Main version | Integration version |
|---|---|---|
| Rolls back `20261118110000` | drops all five indexes including `liquidity_events_once_per_reference` | drops four; **keeps** `liquidity_events_once_per_reference`, with a comment that OW-90 owns it |
| If this rollback is run while OW-90 migrations stay installed | removes the duplicate-reference protection OW-90's outbox relies on; later `IF NOT EXISTS` creators would not recreate it | leaves OW-90's protection in place |
| If the later OW-90 rollback (`20261129100000…down.sql`, present only in the integration tree) is run first, then this one | no difference (index already gone) | no difference: the OW-90 rollback drops the index, as its owner |
| Leftover after rolling back only the earliest migration | none | one index on columns that still exist; harmless to the pre-event-model schema |
**Effect on history:** none. Rollback files are not recorded in migration history and nothing is applied by choosing one. **Future rollback safety:** only an out-of-order or partial rollback differs.
**Recommendation (NOT APPROVED): the integration version**, because the index has multiple owners and removing it in the earliest rollback silently disables a later migration's safeguard. This is based on the dependency analysis, not on which tree is newer. Caveat: the OW-90 rollback exists only in the integration tree; if the main tree remained a release source, its OW-90 rollback would be missing.
**Companion difference:** `20261031130000_transaction_status_guard.sql` in `proposed/`: the file is applied (a copy is in `migrations/` in both trees). Main's header says "SUPERSEDED COPY … APPLIED", integration's says "PROPOSAL (NOT APPLIED)". Main's header is accurate; integration's is stale. Comment-only; no SQL differs. Recommendation (NOT APPROVED): keep main's header.
**What I did not do:** replace either file; alter history; apply anything.
**BLOCKED — FOUNDER DECISION REQUIRED:** approve the release line, the rollback choice and the header choice.

---

## 2. Decisions

### 2.1 S7-L1: account deletion and legal holds
**Today (code read; not run against a database):** `DELETE /auth/account` (`backend/src/routes/auth.ts`, the only caller of `delete_user_account`) → `checkFinancialObligations` (`backend/src/lib/accountDeletionGuard.ts`: balance, in-flight transactions, Suspense, active group membership, Emergency Fund debt, open chargeback) → ban login → `delete_user_account` (scrubs profile name, date of birth, address, occupation, image, both fingerprints; tombstones phone; closes accounts; removes no row) → audit. Gaps: no legal-hold, open-AML-case or STR check although the governed path has them (`erasure_blockers(uuid)` / `plan_erasure`, scope `user`, `transaction`, `all_evidence`; none handle scope `group`); **a failed scrub still returns `200 "Account deleted"`** after the ban.
**Proposed behaviour (recommendation):**
1. After the financial checks, evaluate the same blockers as the governed path (reuse `erasure_blockers`: legal hold, open AML case, STR on file). If any applies: refuse with a **neutral** message ("Your account can't be closed right now. Please contact support."), **no reason given** (no tipping-off), record an audit entry, change nothing.
2. Scrub **first**; if it fails, answer an error, leave the account usable and the ban unapplied. Only after the scrub succeeds, ban the login. If the ban then fails, answer an error and let the customer retry (the scrub is repeatable).
3. Write `account_deleted` only after both steps succeed; record a failed attempt otherwise.
4. Decide separately what a **group-scoped** hold means for a member closing an account (today it blocks nothing on either path).
**Affected:** `routes/auth.ts` (order and responses), `lib/accountDeletionGuard.ts` (add blockers), tests; no migration needed unless `erasure_blockers` cannot be called by the backend role (not checked). **Consequences:** a customer under a hold or open AML case cannot self-close (support path); no data is removed in either path; claims still block re-registration. **Cannot change without approval:** this is frozen deletion/retention logic; a written impact analysis precedes code.
**Decision needed:** approve / amend / reject 1 to 4; counsel on the two-paths fingerprint difference (already in the brief). **BLOCKED — FOUNDER DECISION REQUIRED.**

### 2.2 S7-O1 / D-S3-04: identity-document number
**Stored today:** `POST /auth/identity-documents` inserts `document_number: documentNumber ?? null` into `identity_documents.document_number` **in plaintext** (and the storage path in `document_url`). Integration admin reads show only a masked number and no URL. Stage 1 evidence: 44 rows, 0 numbers (**not re-verified; no hosted access**).
**Callers:** none found in `src/`, `App.tsx`, `ops-dashboard`, scripts or tests of either tree (one backend test only mirrors the route's event). **This does not establish that no caller exists:** the route is reachable by any authenticated client.
**Options (existing):** A accept platform encryption plus access control, verify the host's encryption in writing, revisit after launch (no code); B application-level encryption of `document_number` and date of birth (keys, backfill, search and erasure changes); C encrypt everything including name. Note: **the documented recommendation is A, which is not field encryption**; if you want the number encrypted in the application, that is B.
**Proposed (recommendation):** A for launch **plus** stop retaining the full number: the route ignores (or rejects with 400) a supplied `documentNumber`; if matching is ever needed, keep a masked last-four and a keyed fingerprint only. Revisit B only if the business must keep full numbers.
**What it would protect:** future submissions of a full number. **Retention/migration:** existing rows cannot be scrubbed by an UPDATE (the `identity_documents_review_only` trigger permits only `status` and `reviewed_at`, error `AU002`) and cannot be deleted (hard-delete refusal), so removing any stored number would need a founder-approved migration with a documented exception, a fresh verified backup, and a read-only count first. No retention period is approved or invented. **Cannot change without approval:** the route, the trigger, any stored value, any encryption design.
**BLOCKED — FOUNDER DECISION REQUIRED** (choice of A/B/C, ignore vs reject, revisit date).

### 2.3 D-S3-08: biometric and per-purpose consent
**Today:** consents are recorded at onboarding (`lib/compliance.ts`); `routes/auth.ts` line 267 still defaults the policy version to `1.0.0` when the app omits it, with an audit flag `version_defaulted_by_server`; 469 historical rows, seven bundled per customer, version `1.0.0`, 0 withdrawals; no liveness-specific consent. The withdrawal route (`routes/consentRights.ts`) is **built but inert**: it answers 503 `CONSENT_WITHDRAWAL_NOT_AVAILABLE` unless `CONSENT_WITHDRAWAL_ENABLED=true` **and** the type is listed in `CONSENT_WITHDRAWABLE_TYPES` (both unset).
**Recommendation (NOT APPROVED):** the documented per-purpose model (terms, privacy, liveness/biometric, marketing; server chooses the version from published text; explicit prompt before the camera; withdrawal stops future processing and never deletes protected records; server refuses a missing version). Do not rewrite the 469 rows; enable withdrawal only after counsel states which purposes are withdrawable (GAID Art 18(1)(b) against NDPA s.30; counsel Q7, Q17, Q19, Q25 to Q27). **Nothing activated or altered.**

### 2.4 D-S3-10: backup custody (launch gate)
**Required arrangement (recommendation, NOT APPROVED):** two named custodians, each holding an encrypted copy of the newest dump (and the Git bundle and the preservation set) on separate media, **neither holding the passphrase**; the passphrase in an approved password manager plus one sealed copy with a named person and a written recovery rule; the October decrypt test by you; a disposable-database restore drill with you present (procedure in the stabilisation report 4.4), repeated quarterly; hosted point-in-time recovery for production (D-S1-01).
**Current state (verified today):** BKP-07 to BKP-12 and the repository bundle: encrypted hashes equal the recorded values (**INTEGRITY-VERIFIED**); **no off-device copy newer than 2026-11-28; no custodian named; restore not authorised; no restore performed (RESTORE-NOT-VERIFIED).** Custody is **not** complete. **BLOCKED — FOUNDER DECISION REQUIRED.**

### 2.5 D-S3-12: revocation and recovery (launch gate)
**Today (code read; `tests/auth/session-revocation.test.ts` exists, not run in this programme):** a customer can remove a device (`DELETE /auth/devices/:deviceId`); for a bound device this ends its sessions (`sessions.is_active=false`) and unbinds it; `middleware/auth.ts` rejects a token whose correlated session is revoked and **fails open** when no session row exists.
**Missing:** an **operator-initiated** revocation (one customer or all); a rehearsed key-rotation procedure (service and hash keys); an exercised runbook (`CHIUBA_KYC_STAGE6_BREACH_RUNBOOK.md` is proposed, not exercised); alert delivery to a person.
**Recommendation (NOT APPROVED):** an administrator-only, audited "revoke all sessions for this user" (two-person for bulk); decide whether fail-open becomes fail-closed in production; one tabletop exercise; notification contacts with counsel. **BLOCKED — FOUNDER DECISION REQUIRED.**

### 2.4b D-K9 and provider history
**Configuration that exists (defaults are recommendations, not policy):** `KYC_PROVIDER_TIMEOUT_MS` default 15,000 (1,000 to 60,000); `KYC_PROVIDER_MAX_ATTEMPTS` default 1 (1 to 3); backoff 300 ms base, 2,000 ms max; pending window 120,000 ms; sanctions-outage page window 15 minutes (`SANCTIONS_PAGE_WINDOW_MS`); per-IP limiter only; `LIVENESS_MIN_SCORE` and `IMAGE_MATCH_MIN_SCORE` **unset, so live mode fails closed**; provider cost per attempt unknown (₦230 package).
**Provider history:** `kyc_provider_interactions` is installed on Chiuba-dev; live mode refuses to boot unless `KYC_PROVIDER_HISTORY=durable` and probes the table read-only; **no hosted write has been verified**; durable history is enabled nowhere.
**Needed from you:** approve or set the numbers (none invented here); authorise **one** controlled, reversible hosted write on Chiuba-dev with a synthetic subject, after a fresh backup; decide per environment when to enable durable history. **Nothing enabled, no threshold invented.**

### 2.6 Other decisions (unchanged; see the stabilisation report 5.G)
Release line and the two migration-file choices (section 1); second reviewer and second erasure approver; data-protection role; alert recipients and channel; production host, secret store and three key custodians; retention periods and clock start, access-request deadline, Chiuba-side correction authority (counsel); S56-06 and S56-07 (deferred); the seven legacy conflict cases; scheduling the deferred consolidated Chiuba-dev migration audit.


---

# Second pass (2026-12-02, founder closure and release control)
Everything below supplements the sections above; where a number differs, this section is the later evidence. **Nothing here is approved.** Labels: VERIFIED (observed), RECOMMENDED (engineer), FOUNDER APPROVAL REQUIRED, FOUNDER ACTION REQUIRED, NOT PERFORMED, NOT PRODUCTION-READY.

## 3. Preservation: current state and what you must do (supplements section 0)
**VERIFIED today:** the original archive (5,016 files), delta 1 (10 files plus manifest) and delta 2 (12 plus manifest) re-hash with 0 failures; both encrypted packages re-hash to the values recorded beside them; the package `...-v2.tar.gpg` is byte-for-byte the archive plus delta 1 plus delta 2 (a regenerated tar stream hashes identically to the stream hashed at creation, so no decryption was needed to confirm the contents). Free space is 6.1 GB on C: (90% used); a package is 33 MB, so copying it is safe, and **I make exactly one more local package (v3, section 3.1) and then stop local duplication.**
**Included:** `main\` (3,628 files: every modified and untracked non-ignored file of `C:\Users\DELL\chiuba`, including all KYC documents, the founder register, the Stage 3 to 6 migrations in `supabase\proposed` and `docs\evidence`); `integration\` (82 files: all uncommitted Stage 3 to 8 code and tests of `C:\Users\DELL\chiuba-integration`); `tools\` (1,298 files of `chiuba-tools`); `git\` (a verified bundle of all refs, HEAD ids, status snapshots, `git diff HEAD` patches); manifests; the delta folders.
**Excluded, deliberately:** 14 credential-like files of `chiuba-tools` (names in `tools_EXCLUDED_credential_like_names.txt`; **FOUNDER ACTION REQUIRED**: keep them only in your password manager or re-create them); `chiuba-tools` binaries `pgsql` and `postgrest` (reinstallable, never deleted); `chiuba-tools` database and rehearsal directories `backups`, `backup_rehearsal`, `reg`, `pw`, `s1live`, `rehearsal-data-*`, `runs` (disposable or covered by the encrypted dumps; copy them yourself if you want the rehearsal evidence); `node_modules`, `dist` and other ignored files (reinstallable); the passphrase file. Tracked, unmodified files are in Git (the bundle), not in the folders.
**Not claimed:** secure off-device backup, custody, or restore capability. The package, its checksum and the passphrase file are all still on this one drive. **NOT PERFORMED:** any copy off the drive. **NOT PRODUCTION-READY.**

### 3.1 Package to copy
After this programme's last edit I create `chiuba-kyc-work-preservation-20261202-v3.tar.gpg` (plus `.sha256`) in `C:\Users\DELL\chiuba-backups-staging\2026-12-02_post-stage8-kyc-work\`. It contains the archive and deltas 1, 2 and 3. **Copy only v3 and its `.sha256`**; v1 and v2 are older subsets, kept (not deleted); you may remove them after v3 is safely copied and you decide so. The exact v3 hash is in the final report and in `BACKUP_REGISTER.md`.

### 3.2 Founder action: copy the package to two places you control (FOUNDER ACTION REQUIRED)
1. **Choose two destinations on different devices or accounts**, for example an external USB disk and a second computer or a cloud account that is yours. Not this drive, and not the same account twice. (I have not chosen or written to any destination, including OneDrive.)
2. **Copy both files** (`...-v3.tar.gpg` and `...-v3.tar.gpg.sha256`) to each. In PowerShell: `Copy-Item "C:\Users\DELL\chiuba-backups-staging\2026-12-02_post-stage8-kyc-work\chiuba-kyc-work-preservation-20261202-v3.tar.gpg*" "<destination folder>\"`.
3. **Verify each copy on its destination:** `Get-FileHash "<destination folder>\chiuba-kyc-work-preservation-20261202-v3.tar.gpg" -Algorithm SHA256`; the value must equal the first field of the `.sha256` file. A mismatch means recopy.
4. **Do not put the passphrase file, a note of the passphrase, or the custody notes beside the package.**
5. **Record it** (date, the two places described in words, hash verified yes or no) in `docs\BACKUP_REGISTER.md` or tell me; only then can the register say "off-device copy: two locations". Until you do, the status stays NOT PERFORMED.
6. When the two copies exist, decide whether the staging copies of v1 and v2 may be removed (FOUNDER APPROVAL REQUIRED; I will not delete them).

### 3.3 Founder action: passphrase custody, kept apart from the package (FOUNDER ACTION REQUIRED)
The package and every dated backup are encrypted with **one** passphrase, held today only in `C:\Users\DELL\chiuba-backup-secrets\ow90_2026-11-27.pass` (49 bytes). I have never displayed it, and you should not paste it into any chat.
1. **Read it yourself** from that file and put it in an approved password manager as an entry named for what it unlocks ("Chiuba encrypted backups 2026-10 to 2026-12; passphrase file ow90_2026-11-27.pass"). The password-manager account must not be the same account that holds a package copy.
2. **A second, sealed copy** (printed or handwritten) held by a person or place different from both package locations (for example a safe or a trusted person), with a written recovery rule: who may open it, when, and who must be told.
3. **Name the holders** of the sealed copy and of the package copies in your decision on D-S3-10. I do not name them for you.
4. **Prove it works from a different place, once:** on a machine that has GnuPG and one package copy, run `gpg --decrypt chiuba-kyc-work-preservation-20261202-v3.tar.gpg | sha256sum` and type the passphrase from the password manager when asked. The output must equal the "plain stream" hash recorded in `BACKUP_REGISTER.md`. This is the October decrypt test in miniature and restores nothing.
5. **Never** store the passphrase in the same folder, email, chat, cloud folder or repository as any package. If you ever suspect exposure, tell me; changing the passphrase means re-encrypting every backup (a separate, approved task).
6. Only after steps 1 to 4 can custody be called "in place". Even then a database restore must still be run and recorded (D-S3-10) before backups can be called restorable.

## 4. Release-line review: results (all VERIFIED by reading Git and files; nothing merged, copied, committed or changed)

### 4.1 Both lineages, today
| | Main `C:\Users\DELL\chiuba` | Integration `C:\Users\DELL\chiuba-integration` |
|---|---|---|
| Branch / head | `expo-sdk-57-upgrade` `57d113f` | `integration/release-candidate-1` `ebb2a78` |
| Worktree | 98 modified, 1,192 untracked | 49 modified, 33 untracked, nothing staged |
| Nature | frontend, website, legal, group-savings app and one new read-only backend route | backend money-integrity (OW-58 to OW-92), treasury, Pillars 3 to 6, KYC Stage 2 committed; Stage 3 to 8 uncommitted |
| `ebb2a78` on a remote | no | no |
**Important:** the KYC baseline is **not a commit**: Stages 3 to 8 exist only as uncommitted files, so "the integration lineage as baseline" means `ebb2a78` **plus** the uncommitted work, and a baseline can exist only after a commit (a founder decision; I committed nothing).

### 4.2 The five main-line commits (all after the merge-base `396f25e`)
| Commit | What | Files | Touches KYC or identity? | Integration risk |
|---|---|---|---|---|
| `6ad0eba` (11-24) | website homepage imagery | 8 under `website/` | no | none; isolated folder |
| `9ba311a` (11-30) | all six legal documents aligned with the MVP state (`docs/legal/*`, `src/content/legal/*`) | 11 | **yes, by content** (privacy policy, consent language) | no code conflict; **content review needed** (4.5) |
| `05be9a6` (11-30) | Group Savings Terms: owed contributions persist after leaving or removal; leave refund rule; privacy wording on PIN and contacts | 4 | marginal | content review; same legal files as `9ba311a` |
| `e081888` (12-02) | group-savings screens: contribute to the opened group, honest load errors, "Show more" members | 3 (`AddMoneyGroupScreen.tsx`, `GroupDashboardScreen.tsx`, `navigation/types.ts`) | no | **overlaps** integration's FI-040 on `AddMoneyGroupScreen.tsx` (4.4) |
| `57d113f` (12-02) | read-only `GET /groups/:groupId/my-cycle-status` (`memberCycleStatus.ts`, `groupCycleStatus.ts`, `index.ts` +2, a new test, `isolation-manifest.json` +1) | 5 | no | additive; the manifest overlaps (4.4) |
A dry merge of the two **committed** tips (`git merge-tree`) reported **no conflict**. It does not cover either side's uncommitted work and does not prove behaviour is correct. (Disclosure: that command wrote one unreferenced tree object into the repository's object store; no ref, index or file changed.)

### 4.3 The nine differing backend files (and 29 other differing modified files)
Of main's 98 modified files, 60 equal integration's version and 38 differ. The nine backend source and script files, by evidence (comparison against the Git history of integration):
| File | What main's working copy is | What integration has | Risk if main's copy were released | Recommendation (NOT APPROVED) |
|---|---|---|---|---|
| `backend/src/routes/admin.ts` | integration's version at `c0fc518` (11-24) plus 3 lines: still the **old non-atomic KYC approve and reject** (direct writes to `kyc_profiles`, `profiles`, `kyc_actions`), raw document number and URL, `review_kyc` only | atomic `apply_kyc_decision`, evidence guard, Tier 2/3 refusal, sanctions-hold refusal, masked documents, intent-first access records | **High:** reintroduces FI-013, KYC-04 and KYC-13 exposure | take integration's |
| `backend/src/routes/auth.ts` | integration's version at `faac0ec` (11-29) | later Stage 2 to 6 work (atomic decision, event-once, KYC-25 and 27, consent, keyed hashing, provider reliability) | **High** for KYC | take integration's |
| `backend/src/lib/audit.ts` | unique to main's working tree: records audit-write failures through the **generic** `evidence_record_failure` function | the restricted wrapper `record_audit_write_failure` (OW-94 option B; the generic function is deliberately **not** granted to `service_role`) | failure traces would be refused where the restricted grant is applied (logged only) | take integration's |
| `backend/src/lib/treasury.ts` | integration at `c0fc518` | later "single counter writer" (`c221379`) replaces a direct `liquidity_events` insert | stale writer path in the treasury (frozen area) | take integration's |
| `backend/src/lib/payoutEngine.ts` | integration at `c0fc518`; a strict subset of integration's current file | adds the Pillar 4 re-check (FI-041) | missing the re-check | take integration's |
| `backend/scripts/integration-test.ts` | small **main-only uncommitted** edit: leave synthetic `TEST-` transactions instead of deleting them (OW-60(d): the application credential may not delete transactions) | base version | none to runtime; the script's cleanup would fail on a guarded database without the edit | review, then carry (test script) |
| `backend/scripts/verify_operational_intelligence.ts` | same OW-60(d) edit | base version | same | review, then carry |
| `backend/scripts/verify_group1_financial_identity_chain.ts` | main-only edit: create the fee and reversal rows `pending`, then mark `success` (the ledger insert guard refuses a row inserted as success) | base version | script would fail against the guard | review, then carry |
| `backend/scripts/verify_launch_readiness_replay_fixes.ts` | same edit (W5) | base version | same | review, then carry |
**Pattern:** main's backend working tree holds earlier snapshots of integration work (`c0fc518`, `faac0ec`) plus four small test-script edits that integration lacks. Main is the older and weaker backend lineage, as already recorded.
**The other 29 differing modified files** (not analysed line by line; listed so nothing is lost): `CLAUDE.md`; `backend/tests/audit/` (5 files); `backend/tests/groupSavings/money-outcome.live.test.ts`; `backend/tests/isolation-manifest.json`; 13 documents under `docs/` (including `RECOMMENDATIONS.md`, `BACKUP_AND_RECOVERY_RUNBOOK.md`, `CHiUBA_REAL_DEVICE_TESTING.md`, `FOUNDER_DECISION_REGISTER.md`); 4 files under `docs/evidence/money_movement_closure/`; `docs/launch/MONEY_MOVEMENT_OUTSTANDING_WORK_REGISTER.md`; `docs/stage1-review/R053_APPROVAL_PACKAGE.md`; `docs/archive/BACKEND_REVIEW_EMERGENCY_FUND_DEBT.md`; app files `src/components/BalanceCard.tsx`, `src/hooks/useWalletBalance.ts`, `src/screens/account/EditProfileScreen.tsx`, `src/screens/onboarding/LivenessCheckScreen.tsx` (the liveness screen carries the unverified photo-cleanup change, a KYC-relevant file that needs the device test); `supabase/proposed/20261031130000_transaction_status_guard.sql` (header only).

### 4.4 The two files changed on both sides
- `src/screens/groupsavings/AddMoneyGroupScreen.tsx`: integration `1315b29` (FI-040: the contribution screen no longer reports success for a processing or failed answer; +25/-8) and main `e081888` (contribute to the opened group, honest load errors; +51/-11). Same screen, two changes to how a contribution result is handled. Git reports no textual conflict, but **a person must review that the two behaviours combine correctly** (a money-result screen).
- `backend/tests/isolation-manifest.json`: integration adds about 81 entries over 11 commits; main adds 1 (`member-cycle-status`). Purely additive; the manifest guard test must be re-run after any merge.

### 4.5 Files and changes a later reviewed integration would involve (not performed)
1. Commit the Stage 3 to 8 work on the integration lineage (founder decision) so that a baseline exists.
2. Bring the Stage 3 to 6 migrations (`supabase/proposed/20261203100000` to `...180000`, 9 files and rollbacks) and the KYC documents and register into the same tree as the code.
3. Merge main's five commits (website 8, legal 15, group-savings screens 3, cycle-status route 5) with a human review of `AddMoneyGroupScreen.tsx` and the manifest.
4. **Do not** carry main's stale backend files (`admin.ts`, `auth.ts`, `audit.ts`, `treasury.ts`, `payoutEngine.ts`); carry (after review) the four script edits.
5. Review the 29 other differing files; retire main's older admin-document contract.
6. Re-run the isolated suites and the guard test on the merged tree; keep CRLF and LF handling consistent (`core.autocrlf=true` is in force here).
7. **Legal documents versus KYC evidence (observation, not changed):** the privacy policy (commits `9ba311a`, `05be9a6`) states transaction and ledger records are kept "currently at least 5 years after your account closes under Nigerian anti-money-laundering rules". The five-year reading is **PROVISIONAL** in the register (B2-01; primary text only for CBN CDD Regulations 2023 reg 23; counsel has not confirmed it, nor whether Chiuba or VFD MFB owns the duty). The policy also says nothing about the liveness selfie or biometric consent, nor identity-document images and numbers. FOUNDER AND COUNSEL REVIEW REQUIRED before launch; I changed neither document.

### 4.6 Release-line decision, in a form you can approve (FOUNDER APPROVAL REQUIRED for each; none approved)
| # | Proposed decision | Recommended |
|---|---|---|
| RL-1 | The integration lineage (`ebb2a78` plus the Stage 3 to 8 work, once committed) is the backend, migration and KYC release baseline | approve |
| RL-2 | Main's five commits are brought into that baseline by a later reviewed merge (not now) | approve |
| RL-3 | Main's stale backend files (5) are not carried; integration's versions govern | approve |
| RL-4 | Main's four test-script edits are reviewed and carried | approve |
| RL-5 | Treasury rollback: **keep the integration `20261118110000_treasury_event_model.down.sql`** (it preserves `liquidity_events_once_per_reference`, an index also created by the installed OW-90 migrations `20261119100000` and `20261129100000`; the main version would remove their duplicate-reference protection if run alone). Main's file is not replaced now | **ACCEPTED by the founder's instruction of 2026-12-02** ("preserve the integration version"; main's file is not replaced and no merge is authorised) |
| RL-6 | Header of `20261031130000_transaction_status_guard.sql`: the accurate text is main's "SUPERSEDED COPY (2026-11-17): this migration is APPLIED to Chiuba-dev (2026-10-31) and is in supabase/migrations/..."; the integration "PROPOSAL (NOT APPLIED)" header is stale. Future correction: update the integration proposed copy's comment in a reviewed commit; the authoritative file is the copy in `supabase/migrations/` (identical SQL in both trees). No history change, no migration | approve |
| RL-7 | Stage 3 to 6 migrations move into the integration tree; `chiuba\docs` stays the document home | approve |
| RL-8 | Commit strategy and branch names (nothing committed until you decide) | decide |

## 5. Approval sheet: decisions prepared for discussion (nothing implemented; nothing approved)
Each row: (1) current behaviour or evidence, (2) proposed decision, (3) why it matters, (4) consequences and risks, (5) what needs your explicit approval.

**S7-L1: account deletion, legal / AML / STR / group-scoped holds, scrub failure**
1. `DELETE /auth/account` checks money obligations only, bans the login, then scrubs; ignores legal holds, open AML cases and STR on file; no path handles group-scoped holds; a failed scrub still returns success.
2. Reuse the governed path's blockers with a neutral refusal; scrub first, then ban; success only after both; decide what a group hold means.
3. A held or investigated customer could remove their own identity copy, and the customer is told success while data remains.
4. Customers under a hold cannot self-close (support route); possible user-visible refusals; frozen retention logic means impact analysis and tests first; no data is removed either way.
5. Approve, amend or reject each of the four behaviours; counsel on the fingerprint difference between the two deletion paths.

**S7-O1 / D-S3-04: identity-document number**
1. Plaintext `identity_documents.document_number` if supplied; no caller found in either tree (not proof of none); admin reads masked (integration lineage only); existing rows cannot be updated or deleted by design (trigger `AU002`); stored values not re-verified.
2. Option A for launch (platform encryption, access control, written host statement) **plus** stop retaining the number (ignore or reject a supplied value). Application-level encryption of the number is option B, not A.
3. Plaintext identity numbers are sensitive and readable by database owners and backup holders.
4. Ignoring a field is reversible and needs no migration; scrubbing existing rows needs a migration exception, a fresh backup and a read-only count; B adds key custody and a backfill; no retention period is approved or invented.
5. Choose A, B or C; ignore or reject; whether existing rows are ever scrubbed; the revisit date.

**D-S3-08: biometric consent and withdrawal**
1. Consent recorded at onboarding with the server defaulting the version to `1.0.0` (audit flag); 469 rows, bundled, 0 withdrawals; no liveness-specific consent; the withdrawal route is built but inert (503 unless `CONSENT_WITHDRAWAL_ENABLED=true` and the type is in `CONSENT_WITHDRAWABLE_TYPES`; both unset); the published privacy policy is silent on the liveness selfie.
2. The documented per-purpose model; explicit liveness consent before the camera; the version always chosen from published text; activate withdrawal only for counsel-confirmed purposes.
3. Weak consent evidence and an unclear lawful basis for biometric processing (GAID Art 18(1)(b) against NDPA s.30).
4. App change plus device test; historical rows never rewritten; withdrawal consequences (what stops, what is kept) are a counsel matter.
5. Approve the model; decide whether liveness consent is mandatory; authorise enabling withdrawal only after counsel.

**D-S3-10: backup custody, passphrase, restore verification (launch gate)**
1. Encrypted dumps and packages exist and re-hash correctly; one passphrase file on this laptop; no off-device copy newer than 2026-11-28; no custodians; no restore of any Stage 3+ backup.
2. Two named custodians, two locations, the passphrase in a password manager plus a sealed copy elsewhere, one decrypt test, a disposable-database restore drill with you present, hosted point-in-time recovery for production.
3. Loss of this laptop today loses the work and every backup.
4. The cost is your time and two storage locations; the risk is treating integrity checks as recovery proof.
5. Name custodians and locations; authorise the drill (the BKP-10 sense); perform sections 3.2 and 3.3.

**D-S3-12: operator revocation, key rotation, runbook, fail-open or fail-closed (launch gate)**
1. Customers can remove their own device (ends its sessions); the middleware rejects revoked sessions but **fails open** when no session row exists; no operator-initiated revocation; no rehearsed key rotation; runbook proposed, not exercised.
2. An admin-only audited "revoke all sessions for this user" (two-person for bulk); decide production fail-closed; one tabletop; a rotation procedure written and rehearsed on a disposable database.
3. Containment of a compromised account or key is not possible today without database work.
4. Fail-closed may log out customers whose session rows are missing (older logins); a new admin power needs permission design and audit.
5. Approve the scope and the fail-open decision; appoint who runs the exercise.

**D-K9 / provider history**
1. Defaults exist as configuration, not policy: timeout 15,000 ms, one attempt (range 1 to 3), backoff 300 and 2,000 ms, pending window 120 s, sanctions page window 15 min; liveness and image-match thresholds unset so live mode fails closed; `kyc_provider_interactions` installed on Chiuba-dev; live mode refuses to boot without `KYC_PROVIDER_HISTORY=durable`; no hosted write verified; durable history enabled nowhere.
2. Approve or set the numbers once VFD evidence and prices exist; authorise one controlled, reversible Chiuba-dev write (synthetic subject, fresh backup first); enable durable history per environment afterwards.
3. Without thresholds no real verification can pass; without a verified write, history may fail at the first real call.
4. A wrong threshold or retry count can wrongly reject or double-bill customers; the hosted write creates permanent rows in Chiuba-dev.
5. Every number; the hosted write; the enabling sequence. **NOT PERFORMED; no threshold invented.**


---

# Third pass (2026-12-02, release-line review completion)
**Review and documentation only.** No application code, migration, Git state or branch changed; nothing merged, copied, committed or replaced. Labels: VERIFIED (observed in files or Git), RECOMMENDED (engineer), ACCEPTED (founder, recorded), UNRESOLVED, EXTERNAL. This section **corrects** two statements in the second pass: (a) the "29 other files" are now analysed line by line (6.1); (b) "do not carry main's files" applies **only to the five stale backend files**: main's working tree also holds **newer, unique work** that integration lacks (documents, tests and the app-side KYC changes) which must be carried (6.2).

## 6. The 29 additional differing files (complete comparison)
Every path exists in both worktrees: main `C:\Users\DELL\chiuba\<path>` and integration `C:\Users\DELL\chiuba-integration\<path>`. "Main-only"/"integ-only" count differing lines after normalising line endings. Where main's copy equals an older integration commit I say so; otherwise the origin is "an uncommitted edit in main's working tree" (date known only from its content). Integration is **not** assumed correct: for 25 of 29 files main is the newer or only version; integration is newer for 2; one is a union; one matches neither.

### 6.1.1 Application files: KYC Stage 4 app changes that exist **only in main** (4 files; integration unchanged since 2026-07-27)
| Path | Functional difference | Newer or safer | Risks and dependencies | Recommendation |
|---|---|---|---|---|
| `src/components/BalanceCard.tsx` (integ-only 1, main-only 7) | main shows "Your money is safe. It will be available to spend once your identity verification is complete." when the wallet is restricted (KYC D-K5) | **main** (KYC feature; integration has none) | needs the backend `/wallet/balance` `restricted` field (backend wallet route is identical in both trees); not device-verified | **carry main** |
| `src/hooks/useWalletBalance.ts` (1 / 6) | exposes `restricted` and `spendableBalance` from the balance response | **main** | same | **carry main** (with BalanceCard) |
| `src/screens/account/EditProfileScreen.tsx` (12 / 35) | KYC-02: once a BVN or NIN is verified the legal name and date of birth are read-only and not sent; the server also refuses (`VERIFIED_IDENTITY_LOCKED`) | **main** | client-side only half of the control; device display NOT verified (device checklist) | **carry main** |
| `src/screens/onboarding/LivenessCheckScreen.tsx` (3 / 7) | removes the prepared selfie from the app cache when leaving the screen; the CBN comment is corrected to say liveness is reported by secondary sources and **not confirmed** from the circular | **main** | best-effort only (a crash cannot run it); **NOT device-verified**; touches biometric image handling, so counsel and device test matter | **carry main**, device test first |
**New finding:** the app-side half of Stages 4 to 6 KYC exists only as uncommitted edits in the main checkout, and the archive plus the encrypted package hold them; Git holds none of them.

### 6.1.2 Tests (7 files)
| Path | Functional difference | Newer or safer | Risks and dependencies | Recommendation |
|---|---|---|---|---|
| `backend/tests/audit/admin-authority-routes.constrained.live.test.ts` (1 / 3) | main adds the "Day 58" helper that signs a bearer with a local throwaway secret and sends it to `/admin/staff` routes | **main**: those routes (identical code in both trees: `adminStaff.ts`, `forwardedUserRpc.ts`) forward the caller's own bearer to a database function that requires aal2; integration's test sends none | integration's copy is **stale against its own code** (would 401/403 on those routes); live test, needs a local database; not run here | **carry main**, then run it |
| `backend/tests/audit/admin-authority-routes.constrained.fresh.live.test.ts` (2 / 4) | same helper | **main** | same | **carry main** |
| `backend/tests/audit/admin-routes-http.live.test.ts` (19 / 29) | same bearer; wildcard role fixtures created through an owner session (`psql`) because wildcard authority is a database-owner action | **main** | integration's fixture path (service-role insert of a wildcard role) is refused by the database guard; live test | **carry main**, then run it |
| `backend/tests/audit/audit-evidence.live.test.ts` (34 / 11) | integration has the OW-94 **option B** tests (restricted wrapper `record_audit_write_failure`, exactly one immutable redacted record, fixed source/operation); main has the earlier single-secret-redaction test for the generic function | **integration** (matches integration's `audit.ts`); main's variant matches main's superseded `audit.ts` | integration's test also covers redaction (it injects pin, transactionPin, password); live test, not run | **retain integration** |
| `backend/tests/audit/audit-unit.isolated.test.ts` (5 / 8) | integration's fake data layer has no `rpc`; main's fake expects the **generic** `evidence_record_failure` | **neither**: integration's `audit.ts` calls the **restricted wrapper** `record_audit_write_failure`; integration's test fails today ("`supabase.rpc is not a function`"; this is the known baseline failure in this file), main's test matches the older variant | the audit-failure path of integration's code has no passing unit test; the live test above covers it | **manual review**: update the unit test to the wrapper in a reviewed change (UNRESOLVED; test change, not a release decision) |
| `backend/tests/groupSavings/money-outcome.live.test.ts` (5 / 4) | integration inserts a real paid transaction and references it (`paidTx`), because Pillar 3 requires a paid contribution to reference its own transaction; main's equals integration's older version at `c0fc518` | **integration** | main's version would violate the Pillar 3 guard on a database that has it | **retain integration** |
| `backend/tests/isolation-manifest.json` (44 / 5) | additive on both sides: integration has 38 entries main lacks; main has 1 (`member-cycle-status`) integration lacks; one classification differs (`outward-resolver-late-success.live`: integration also lists it under `pristine_database_required`) | both | the guard test enforces the exact list; must be regenerated after any merge | **combine** (union; keep integration's `pristine_database_required` entry), then run the guard |

### 6.1.3 Documents (17 files; main is newer or strictly larger in every case)
| Path | Difference | Newer | Risk if integration's version were kept | Recommendation |
|---|---|---|---|---|
| `CLAUDE.md` (2 / 7) | main points to the central founder register and carries the founder rules of 2026-11-28 (backup format, no standing rehearsal clusters, `pgsql`/`postgrest` handling); integration still points to the superseded register | **main** | future sessions would read the wrong authority and miss the backup rules | **carry main** (it is your instruction file: **your review of the text**) |
| `docs/BACKUP_AND_RECOVERY_RUNBOOK.md` (0 / 27) | main adds section 0, the standing "no migration without a fresh verified backup" gate | **main** | the gate would be absent from the baseline | **carry main** |
| `docs/CHiUBA_REAL_DEVICE_TESTING.md` (0 / 101) | main adds 7E (OW-84 plan) and **7F, the KYC physical-phone tests D-L1 to D-L13 and the VFD plan V-01 to V-23**; integration has no 7F | **main** | the only device-test procedure for KYC would be missing | **carry main** |
| `docs/FOUNDER_DECISION_REGISTER.md` (0 / 51) | main adds the SUPERSEDED banner and the revised D-MF-34/35 rows | **main** (the file is history; the central register is authoritative) | stale pointer | **carry main** |
| `docs/RECOMMENDATIONS.md` (1 / 78) | main carries the R-053 status correction (applied to Chiuba-dev 2026-10-31) and the KYC Stage 7/8 items | **main** | stale "awaiting approval" for an applied change | **carry main** |
| `docs/INFRASTRUCTURE_ARCHITECTURE.md` (1 / 1) | main records the founder confirmation (2026-11-22, Day 63) that the one Supabase project is Chiuba-dev and there is no production environment | **main** | stale environment statement | **carry main** |
| `docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md` (1 / 3) | main's status correction: R-053 applied | **main** | stale | **carry main** |
| `docs/stage1-review/R053_APPROVAL_PACKAGE.md` (1 / 1) | same correction | **main** | stale | **carry main** |
| `docs/evidence/money_movement_closure/chiuba_dev_application_plan_privilege_boundary_2026-11-16.md` (1 / 1) | R-053 status correction | **main** | stale | **carry main** |
| `docs/evidence/money_movement_closure/chiuba_dev_execution_report_2026-11-16.md` (1 / 1) | same | **main** | stale | **carry main** |
| `docs/evidence/money_movement_closure/financial_integrity_privilege_boundary_2026-11-16.md` (1 / 1) | same | **main** | stale | **carry main** |
| `docs/evidence/money_movement_closure/money_movement_closure_report_2026-11-16.md` (3 / 5) | status pointer to the 2026-11-17 follow-up and corrected "not run" wording | **main** | stale | **carry main** (historical record: confirm no original text is lost) |
| `docs/launch/MONEY_MOVEMENT_OUTSTANDING_WORK_REGISTER.md` (4 / 170) | main adds the 2026-11-28 OW-90 status updates and backup-gate notes; the four integration-only rows (OW-39, OW-46, OW-58, OW-60) are the older "R-053 not applied" statements it replaced | **main** | stale OW status | **carry main** |
| `docs/archive/BACKEND_REVIEW_EMERGENCY_FUND_DEBT.md` (0 / 14) | main adds the deferred Emergency Fund findings of 2026-11-18 | **main** | findings missing | **carry main** |
| `docs/CHiUBA_DASHBOARD_METRIC_INVENTORY.md` (0 / 2), `docs/GROUP_MANAGEMENT_MODEL.md` (0 / 2), `docs/PRODUCT_DECISIONS.md` (0 / 2) | main adds a pointer to the four operating principles (2026-11-30) | **main** | none material | **carry main** |
Origins of the main-only document edits are uncommitted edits in main's working tree; their authors and exact dates are **not recorded** beyond the dates written in their text (UNKNOWN beyond that).

### 6.1.4 Migration file (1 file)
`supabase/proposed/20261031130000_transaction_status_guard.sql` (1 / 2): comment header only. Main's "SUPERSEDED COPY (2026-11-17): … APPLIED to Chiuba-dev (2026-10-31) and is in supabase/migrations/…" is accurate (a copy exists in `supabase/migrations/` in both trees, identical SQL); integration's "PROPOSAL (NOT APPLIED)" is stale. Recommendation: carry main's header; no history effect; no migration.

### 6.1.5 Tally
29 files: **carry main 25** (4 app files, the 3 Day 58 live tests, 17 documents, 1 migration header); **retain integration 2** (`audit-evidence.live`, `money-outcome.live`); **combine 1** (`isolation-manifest.json`); **manual review 1** (`audit-unit.isolated`, where neither version matches integration's code). Unknown origin: authors and exact dates of the main-only edits.

## 7. Consolidated release-line recommendation (RECOMMENDED; FOUNDER APPROVAL REQUIRED)
**One recommendation:** build the release line **on the integration branch**, as a **committed baseline created in a reviewed sequence**, taking from main only what is listed. Nothing is merged now.
1. **Baseline:** `integration/release-candidate-1` (`ebb2a78`) as the backend, migration and KYC base (only it holds the atomic KYC decision, the restricted audit wrapper, the treasury single writer, Pillars 3 to 6, and the committed Stage 2 work).
2. **Commit the uncommitted Stage 3 to 8 work** on that line (code and tests from `chiuba-integration`; the nine Stage 3 to 6 migration pairs from `chiuba\supabase\proposed`; the KYC documents and the founder register from `chiuba\docs`) so that a baseline exists. **FOUNDER APPROVAL REQUIRED** for the commit, its boundaries, messages and branch; nothing committed.
3. **Bring in main's five commits** (website 8 files, legal 15, group-savings screens 3, cycle-status route 5) by a reviewed merge, with a human check of `AddMoneyGroupScreen.tsx` (the FI-040 result handling against the "contribute to the group you opened" change) and a regenerated manifest.
4. **Carry main's unique newer work:** the 4 KYC app files (6.1.1), the 3 Day 58 live tests (6.1.2), the 17 documents (6.1.3), the four test-script edits (second pass 4.3), main's transaction-status header (6.1.4).
5. **Do not carry** main's five stale backend files (`admin.ts`, `auth.ts`, `audit.ts`, `treasury.ts`, `payoutEngine.ts`); **retain** integration's `audit-evidence.live` and `money-outcome.live`.
6. **Treasury rollback:** ACCEPTED: the integration file stays; main's is not used.
7. After assembly: regenerate `isolation-manifest.json` as a union, update `audit-unit.isolated.test.ts` to the wrapper, run the isolated suites, the guard test and the typecheck, run the three Day 58 live tests on a local database, and **only then** consider a release candidate. None of this is performed now.

## 8. New findings (risks) from this review
| # | Finding | Kind | Evidence |
|---|---|---|---|
| N-1 | The KYC **app-side** changes (restricted-funds banner, verified-name read-only, selfie cache cleanup) exist only as uncommitted edits in main; integration has none and Git has none | preservation, release | 6.1.1; integration files unchanged since 2026-07-27 |
| N-2 | `docs/CHiUBA_REAL_DEVICE_TESTING.md` section 7F (the only KYC device plan) is only in main | release | 6.1.3 |
| N-3 | integration's `CLAUDE.md` points at the superseded register and lacks the founder's backup rules | process, governance | 6.1.3 |
| N-4 | integration's `BACKUP_AND_RECOVERY_RUNBOOK.md` lacks the "no migration without a fresh verified backup" standing gate | process, financial safety | 6.1.3 |
| N-5 | integration's three `/admin/staff` live tests are stale against its own code (Day 58); `audit-unit.isolated` fails against integration's own `audit.ts`; neither tree has a passing unit test for the restricted audit-failure wrapper | test quality, security evidence | 6.1.2; the unit failure observed today |
| N-6 | the isolation manifest differs on 39 entries and one classification; a naive merge breaks the guard test | release mechanics | 6.1.2 |
| N-7 | the privacy policy's "at least 5 years" statement (observed earlier) is a provisional reading while the app-side biometric handling is unverified | legal, unresolved | second pass 4.5 item 7 |
| N-8 | `20261118110000_treasury_event_model.down.sql`: integration kept (ACCEPTED). Main's version drops an index owned by installed OW-90 migrations if run alone | migration, already decided | second pass 1.2 |
No new financial-integrity defect was found in application code; N-4, N-5 and N-8 are process, test and rollback-safety risks. **Dependencies and external items unchanged:** VFD, sanctions provider, counsel, production inspection (EXTERNAL).

## 9. Founder approvals still required (release line)
- **RL-1** integration baseline; **RL-2** merge main's five commits later; **RL-3** do not carry main's five stale backend files; **RL-4** carry main's four script edits; **RL-6** transaction-status header (main's wording); **RL-7** Stage 3 to 6 migrations into the integration tree; **RL-8** commit strategy and branch.
- **RL-5 treasury rollback: ACCEPTED** (recorded; no file replaced).
- **New:** **RL-9** carry main's unique newer work (the 4 KYC app files, 3 live tests, 17 documents including your `CLAUDE.md` text); **RL-10** update `audit-unit.isolated.test.ts` to the restricted wrapper in a reviewed change; **RL-11** the manifest union rule (keep integration's `pristine_database_required` entry).
- **Unresolved technical questions (not decided):** whether the three Day 58 live tests pass on the integration code (not run; need a local database); whether main's `AddMoneyGroupScreen.tsx` and integration's FI-040 change combine correctly; who authored the main-only edits and when (not recorded).


---

# Founder approval record (2026-12-02): release-line decisions RL-1 to RL-11
**Recorded from the founder's instruction of 2026-12-02 ("Founder Approval Record and Next Workstream Handoff").** These are **approvals of decisions and intended strategy only. They do NOT authorise execution:** no commit, merge, file replacement, migration move, branch-reference change, migration application, hosted database change or production activity. The release-line integration remains a **separately controlled implementation programme** with its own scope and approval. This record supersedes the status words "RECOMMENDED, FOUNDER APPROVAL REQUIRED" for RL-1 to RL-11 in the second and third passes above; their content (what is carried, what is not, what is reviewed) is unchanged.
| # | Decision | Status | Boundary |
|---|---|---|---|
| RL-1 | Integration lineage is the proposed backend, migration and KYC baseline | **APPROVED (2026-12-02)** | baseline = `ebb2a78` plus the Stage 3 to 8 work once committed; not yet a commit |
| RL-2 | Review and merge main's five commits into the integration baseline later | **APPROVED as strategy** | later, by reviewed merge; `AddMoneyGroupScreen.tsx` human review; nothing merged |
| RL-3 | Do not carry main's five stale backend files (`admin.ts`, `auth.ts`, `audit.ts`, `treasury.ts`, `payoutEngine.ts`) | **APPROVED** | |
| RL-4 | Carry main's four reviewed script edits | **APPROVED** | later, in the controlled programme |
| RL-5 | Preserve the integration treasury rollback that keeps `liquidity_events_once_per_reference` | **APPROVED (already; reconfirmed)** | main's file not used |
| RL-6 | Main's accurate transaction-status header wording, for a future reviewed change | **APPROVED** | comment-only; no history change; no migration |
| RL-7 | Move the Stage 3 to 6 proposed migrations into the integration tree after preservation and review | **APPROVED as plan** | not moved |
| RL-8 | Integration is the intended release branch; documented staged commit strategy | **APPROVED as intent** | no commit made; the stages and boundaries still need to be written for the controlled programme |
| RL-9 | Carry main's newer app files, tests and documents, subject to the recorded file-level review | **APPROVED, subject to the file-level review in section 6** | not carried |
| RL-10 | A reviewed correction to `audit-unit.isolated.test.ts` so it matches the restricted audit-failure wrapper | **APPROVED as a reviewed change** | not made |
| RL-11 | Manifest union rule, preserving integration's `pristine_database_required` entry | **APPROVED** | manifest not regenerated |
**Still open (not approved by this record):** commit boundaries and messages; execution order and its approval; the unresolved technical questions in section 9 (the Day 58 live tests on integration code; combining the two contribution-screen changes; authorship and dates of main-only edits); the privacy policy "5 years" and biometric wording (counsel); and every KYC decision in section 5 (S7-L1, S7-O1, D-S3-08, D-S3-10, D-S3-12, D-K9).
**Next workstream selected by the founder:** Fraud and Anti-Money Laundering (AML) Architecture. Stages 7 and 8 are not reopened. See `CHIUBA_FRAUD_AML_ARCHITECTURE_DISCOVERY.md`.
