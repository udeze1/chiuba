# CHIUBA KYC Stage 5 — Batch A3: dedicated KYC provider-history table (REVISED PROPOSAL, Option C, 2026-12-01)
**Status: PROPOSED FOR REVIEW. The founder approved Option C (a separate `kyc_provider_interactions` table) as the preferred architecture for further design only. This is NOT approval to write or install a migration.** No SQL has been written, no migration, no code change, no data change. Hosted history 266. Decisions live in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This revision supersedes the earlier version, which recommended reusing `provider_interactions` (Option B); Option B's analysis is kept in section 12 as a rejected alternative. Evidence files: section 1.

## 0. Plain summary
- A new table records **one row per provider call attempt** for identity lookup, liveness, image match and sanctions screening.
- It has **no free-text column, no JSON column, no hash of any identity number or image**. Every column is typed and constrained, so a raw payload has nowhere to go.
- It is **append-only** and gives the application role **only INSERT and SELECT**.
- It leaves the payment evidence table `provider_interactions` **untouched**.
- Retention is **provisional**: the five-year minimum is not yet verified against all primary sources, and no maximum or expiry mechanism exists. The interim is "delete nothing".
- Staff read it only through an **audited, reason-gated route** (specified here, not built).

## 1. Database evidence (read-only; nothing was changed)
Scripts and verbatim output are saved: `chiuba-tools/a3_inspect.sh`, `a3_inspect2.sh`, `a3_inspect3.sh` and results `a3_inspection_result.txt`, `a3_inspection_result_part2.txt`, `a3_inspection_result_part3.txt`; copies in `docs/evidence/money_movement_closure/kyc_stage3/`. Project `pjvspgmciblnmmulkena` (Chiuba-dev), 2026-12-01 ~17:08 UTC. Only SELECT statements were issued, and the helper connects as the role `supabase_read_only_user` (verified with `select current_user`), so it cannot write. The key results, quoted from those files:

| # | Result (verbatim or exact) |
|---|---|
| 5 | table `provider_interactions`: `rls_enabled=true`, `rls_forced=false`, **owner `postgres`**, relkind `r` |
| 6 | RLS policies on the table: **0** |
| 7 | `has_table_privilege` for **anon**, **authenticated**: **false for all seven privileges** (SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER). For **service_role** the raw ACL below shows every privilege granted |
| 9 | raw ACL: `{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}` (a=INSERT, r=SELECT, w=UPDATE, d=DELETE, D=TRUNCATE, x=REFERENCES, t=TRIGGER, m=MAINTAIN). **service_role holds full privileges on this table; the append-only protection there rests on the trigger alone** |
| 8 | `postgres`: not superuser, **rolbypassrls true**; `service_role`: not superuser, **rolbypassrls true**; `supabase_admin`: **superuser**; `anon` and `authenticated`: no bypass, cannot log in |
| 4 | triggers on the table: `trg_provider_interactions_append_only` (BEFORE DELETE OR UPDATE, per row) and `trg_provider_interactions_no_truncate` (BEFORE TRUNCATE), both `tgenabled='O'` (enabled), both executing `audit_block_mutation()` |
| 10 | `audit_block_mutation()`: owner `postgres`, **not** security definer, `SET search_path TO 'pg_catalog','public'`, body raises exception `audit_append_only: % of %.% is not permitted (add a new record instead)` with ERRCODE `AU001` |
| 21 | `stage4_append_only()`: owner `postgres`, body raises `% is append-only`, ERRCODE `AU001` (used by the Stage 4 identity tables) |
| 27 | pattern comparison: `identity_liveness_evidence` ACL is `{postgres=arwdDxtm/postgres,service_role=ar/postgres}`: **service_role has INSERT and SELECT only** |
| 20 | **no foreign keys** on `identity_liveness_evidence`, `profile_corrections` or `provider_interactions` |
| 14 | the only foreign key to `users` among the identity tables checked is `sanctions_checks_user_id_fkey ... ON DELETE CASCADE` |
| 2, 3 | constraints: primary key, `mode in (mock, live)`, `outcome in (confirmed_success, confirmed_failure, unknown)`. Indexes: primary key; `correlation_id` (partial); `(request_reference, operation)` (partial); `transaction_id` (partial) |
| 11 | 89 rows, all `provider=vfd`, all `mode=mock` (60 createVirtualAccount, 12 + 2 transfer, 10 nameEnquiry, 3 deposit, 1 checkStatus, plus one transfer with outcome `unknown`) |
| 12, 31 | evidence top-level keys in use: operation, success, providerReference, amount, message, status, reference, destinationAccountNumber, destinationBankCode. **All 15 destinationAccountNumber values are masked (contain `*`, length 10)** |
| 13, 22 | functions referring to `provider_interactions`: `financial_trace`, `plan_erasure`, `guard_transaction_reference`; `plan_erasure` lists it as "append-only evidence; holds no credentials and only masked identifiers" |
| 26 | tables protected by `audit_block_mutation`: identity_audit_logs, **bvn_checks, nin_checks, sanctions_checks**, events (truncate only), audit_logs, admin_actions, kyc_actions, provider_interactions, erasure_operations, provider_statement_batches and others |
| 28 | **`bvn_checks` (52 rows: user_id, provider, bvn_hash, match_score, status, checked_at) and `nin_checks` (3 rows: user_id, provider, nin_hash, match_score, status, checked_at) already exist**; they are written by the function `record_identity_evidence` |
| 29 | `identity_audit_logs`: **0 rows**, ACL `service_role=arwdDxtm` |
| 17, 24 | `data_retention_policies`: includes `provider_interactions` (minimum 1826 days, action `retain_until_reviewed`, class audit_evidence), `consent_records` (retain_forever), `identity_documents` (1825 days, anonymize), `audit_logs` (2555 days); all `provisional`, `legal_review_status` `unconfirmed` where shown |
| 16 | `legal_holds`: scope_type in (user, transaction, group, all_evidence); `all_evidence` has null scope_id; status active/released; reason at least 10 characters. `erasure_operations`: completion needs an approver different from the requester |
| 33 | `pg_default_acl` (saved in part 4): objects that **`postgres`** creates in schema `public` get default table privileges `{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}` (**full privileges to service_role, none to anon or authenticated**); objects created by `supabase_admin` in public default to full privileges for **anon and authenticated** too. This explains the ACL in row 9, and shows that **a new table created by the migration would by default give service_role every privilege**, so the migration must reduce it explicitly |
| 19 | migration history: 266 rows, latest 20261203170000 |

**What the evidence does and does not prove.** Verified: privileges of anon, authenticated, service_role (by `has_table_privilege` and the raw ACL); table and function owners; trigger definitions and enabled state. **Not tested:** that the triggers actually block a mutation (no write was attempted, by instruction); that a superuser or the table owner **cannot** disable them (they can: owner `postgres` and superuser `supabase_admin` exist; a trigger is not an absolute guarantee); whether `session_replication_role` can bypass the triggers for any role here. So the earlier claim "blocks UPDATE, DELETE and TRUNCATE for every role" was **too strong** and is withdrawn: the correct statement is "blocked for ordinary roles by an enabled trigger; the owner and superuser can alter the table". Scratch-database tests (section 10) must test the actual blocking before any such claim is made.

## 2. Design principles
1. A raw payload must have nowhere to go: **no jsonb, no free-text columns.**
2. Least privilege beyond the trigger: the application role gets INSERT and SELECT only, as `identity_liveness_evidence` already does.
3. Same record type as the existing history tables: no foreign key to users (so account deletion and anonymisation never collide with append-only), as with `identity_liveness_evidence` and `profile_corrections`.
4. No duplication of the existing domain records: this table logs **calls**; decisions stay where they are (section 7).
5. No claim of protection that has not been tested.

## 3. Table design: `kyc_provider_interactions` (design, not SQL)
Every column is `NOT NULL` unless stated.
| Column | Type | Constraint | Purpose |
|---|---|---|---|
| `id` | uuid | primary key, default random uuid | row id |
| `contract_version` | text | only `kyc.v1` | A2 contract version |
| `operation` | text | in (`identity_lookup`, `liveness`, `image_match`, `sanctions_screen`) | which operation |
| `id_type` | text, null | in (`bvn`, `nin`); required exactly when operation is `identity_lookup`, null otherwise | kind of identifier checked (the **kind**, never the number) |
| `subject_user_id` | uuid | no foreign key (see principle 3) | whose verification |
| `provider` | text | lowercase letters, digits and underscore, length 2 to 40 | provider label (for example `vfd`) |
| `mode` | text | in (`mock`, `live`) | a mock row never counts as production |
| `correlation_id` | uuid | | ties attempts and related operations |
| `idempotency_key` | text | must match `kyc1:<operation>:<uuid>` exactly, and the operation in the key must equal the `operation` column | one logical request; the pattern makes it impossible to store a number or free text here |
| `attempt_number` | integer | at least 1 (the upper bound is a D-K9 decision, deferred; none invented) | which attempt |
| `requested_at` | timestamptz | | when Chiuba sent it |
| `responded_at` | timestamptz, null | not before `requested_at` | when the provider answered |
| `latency_ms` | integer, null | at least 0 | timing |
| `timed_out` | boolean | default false | timeout fact |
| `kyc_outcome` | text | in the five approved values: `completed`, `pending`, `unavailable`, `rejected_input`, `ambiguous` | A2 outcome |
| `failure_class` | text, null | in the A2 classes (`timeout`, `network`, `provider_error`, `provider_refused`, `invalid_response`, `auth_or_config`, `rate_limited`, `duplicate_request`, `internal`); **null when outcome is `completed`; required when outcome is `unavailable`, `ambiguous` or `rejected_input`** | classified failure |
| `decision` | text | in (`positive`, `negative`, `review`, `none`); **`none` exactly when outcome is not `completed`** (so only a completed result can carry a decision, per founder amendment 3) | Chiuba-derived operation-specific result: positive = verified, passed or cleared; negative = definitively not; review = potential match needing a person |
| `match_strength` | text, null | in (`potential`, `confirmed`); only when operation is `sanctions_screen` | sanctions grading |
| `score` | numeric, null | only for `liveness` and `image_match`; when present the three scale columns must be present and the score must lie within them | the necessary score only |
| `score_scale_min`, `score_scale_max` | numeric, null | min below max; present only with a score | scale from a **confirmed** specification (none exists today) |
| `score_direction` | text, null | in (`higher_is_better`, `lower_is_better`); present only with a score | direction |
| `provider_reference` | text, null | characters limited to letters, digits, `-`, `_`, `.`, `:`; length 1 to 128; **may not be an entire string of 10 to 12 digits** (the shape of a BVN or NIN) | provider's reference |
| `provider_status_code` | text, null | same character set, length 1 to 32, **no run of 9 or more digits** | provider's short status code |
| `lists_screened_version` | text, null | same character set, length 1 to 64; only for `sanctions_screen` | which lists were used (needed for audit) |
| `error_code` | text, null | same character set, length 1 to 48, **no run of 9 or more digits** | coded failure detail, **replaces free-text error messages** |
| `created_at` | timestamptz | default now | database time |

**Not stored, by design:** names, dates of birth, identity numbers, images, templates, document numbers, raw request or response bodies, provider messages, and **any hash of an identity number or image** (section 6).
**Limits of the guards, stated plainly:** a pattern cannot prove that a short code contains no identity number, and a provider reference might legitimately be a long number. The protection is therefore structural (no place to put a payload) plus pattern guards plus tests plus a periodic scan (section 4), not a guarantee. If a real provider's references or codes are legitimately numeric, the digit-run guards need review against the confirmed specification.

## 4. Evidence allowlist and protection against raw data
1. **Structural:** the table has no jsonb and no free-text column. The "allowlist" is the column list above.
2. **Pattern guards** on every text column (character set, length, no long digit runs, idempotency key shape) as table constraints, so a bad insert is refused by the database whatever the application does.
3. **Writer rule** (code, to be built later): the adapter maps a provider response to these typed fields and discards the rest; nothing is logged raw.
4. **Detection:** a scheduled read-only scan (proposed, not built) reports any row whose text columns contain an 11-digit run or a base64-like string, and alerts operations. It would be tested with seeded synthetic violations in scratch.
5. **Tests** (section 10) must prove each guard refuses its violation; until then no protection is claimed.

## 5. Indexes and idempotency
| Index or constraint | Purpose |
|---|---|
| primary key (`id`) | identity |
| **unique** (`operation`, `idempotency_key`, `attempt_number`) | the same attempt of the same logical request is stored once; a repeated insert is refused and the writer reads the existing row |
| **unique, partial** (`operation`, `idempotency_key`) **where `kyc_outcome` = `completed`** | at most **one completed result** per logical request: a duplicate completed result cannot be recorded |
| (`subject_user_id`, `requested_at` descending) | staff read and customer history |
| (`correlation_id`) | tie related calls |
| (`provider`, `provider_reference`) where reference is not null | reconcile with provider records and invoices |
Behaviour: the writer first looks up the idempotency key. If a **completed** row exists it returns that result and **makes no provider call** (no second charge; the ₦230 package is protected). If only non-completed rows exist it may make a new attempt (`attempt_number` + 1) within the bound that D-K9 will set. A concurrent duplicate of the same attempt is refused by the unique constraint; the writer treats that as "already recorded" and reads the row. The database cannot prevent a provider call; it records and rejects duplicates, and the code must check before calling (tested with a simulated provider in A4).

## 6. Are request hashes necessary? Reassessment: **no, drop `request_hash`**
- An **unkeyed hash of a BVN, NIN or image is reversible by enumeration** (11-digit numbers), and an image hash can link or match images. Such a value must never be stored. The existing `bvn_checks.bvn_hash` and `nin_checks.nin_hash` already hold the legacy identifier hashes in their own tables; this table does not repeat them.
- A hash of the **request envelope** (version, operation, correlation id, attempt, subject, time) **adds nothing**: every one of those inputs is already a stored column, so the hash proves nothing the columns do not. Its only possible value would be to prove what content was sent, which would require hashing the sensitive input, which is forbidden.
- A **keyed** hash (HMAC) of the number would be safe in principle, but the identity-hash key ring is dormant and production key custody does not exist (Stage 3 Batch 5, ED), so it cannot be relied on.
- **Conclusion:** the idempotency key, correlation id and attempt number provide duplicate and replay control; no hash of any identity number, image or image-derived value is stored. This is a **departure from the S56-02 wording** ("request hash") and needs the founder's explicit acceptance.

## 7. Provider interactions versus identity audit events: what belongs where
| System | Holds | Examples |
|---|---|---|
| **`kyc_provider_interactions` (new)** | one row per **provider call attempt**: what was asked (operation), mode, timing, outcome, derived decision, necessary score, provider reference | BVN lookup attempt that timed out; liveness call that completed with a score; sanctions screen that returned a potential match; a duplicate attempt |
| **`audit_logs` (existing, actor trail)** | **Chiuba decisions and human or system actions**, with actor, reason and before/after | tier applied or held; sanctions hold applied or released; admin KYC approval or rejection; identity correction; **each staff read of provider history**; legal hold placed or released; erasure steps; consent withdrawn |
| `identity_liveness_evidence` (existing) | the **decision-level** liveness record that the tier gate depends on (scores, thresholds applied, pass/fail) | stays authoritative for the gate |
| `sanctions_checks` (existing) | the compliance-facing screening result per check | stays; A1 records mock results as `mock_sanctions_fixture` |
| `bvn_checks`, `nin_checks` (existing; 52 and 3 rows; carry the legacy identifier hash) | the identity lookup result per customer | stay; **not replaced and not copied** |
| `kyc_actions`, `profile_corrections` (existing) | KYC staff actions and controlled corrections | unchanged |
| `consent_records` (existing) | consent given or withdrawn | unchanged |
| `identity_audit_logs` (existing, **0 rows, unused**) | nothing | leave dormant; do not use for either purpose; retire or repurpose only by a later decision (B2) |
Rule of thumb: **a call goes in the provider table; a decision or a person's action goes in audit and the domain tables.** To prevent two sources of truth, the liveness score in this table is a **log of the call**; the tier gate keeps reading `identity_liveness_evidence`. A scratch test (section 10) asserts the two agree for the same correlation id once the writer exists.
Reconciliation of record types is deliberately not built now: linking by `correlation_id` is proposed for the writer batch.

## 8. Access control, privileges and audited staff reads
**Database (to be set and tested in the migration; nothing set now):**
- row-level security **enabled**, no policies (default deny for API roles);
- **all privileges revoked** from `PUBLIC`, `anon`, `authenticated`; the migration must revoke explicitly because default privileges hand new tables to the API roles: **verified in row 33**: tables created by `postgres` get full privileges for `service_role` by default, and tables created by `supabase_admin` get full privileges for `anon` and `authenticated` as well (migration `20261106100000_revoke_api_role_table_writes` documents the earlier exposure and its fix). The migration must therefore set the exact privileges and prove them with `has_table_privilege`;
- `service_role` is granted **INSERT and SELECT only** (the `identity_liveness_evidence` pattern), **not** UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER;
- table owner `postgres`; no application connection uses the owner.
**Staff read (specified, not built):** one backend route, for example `GET /admin/kyc/:userId/provider-history`:
1. requires the permissions `review_kyc` **and** `view_sensitive_identity` (the same pair used for identity corrections);
2. requires a written reason of at least 10 characters;
3. writes a **REQUIRED, intent-first audit record** (Tier A) before returning any row: actor, subject, reason, number of rows; if the audit cannot be written the read is refused (503), as other sensitive routes do;
4. returns only the typed columns, paginated, newest first, **no export, no bulk read**, rate limited;
5. never reveals more than the table stores (it cannot, since nothing sensitive is stored), and shows `mode` so a mock row is never mistaken for production;
6. has a route test with a stub (permission denied, reason too short, audit failure refuses, rows shown).
**Customers** never read this table. **Support staff without the permission pair** cannot.

## 9. Append-only, deletion, anonymisation, legal holds and expiry: how they fit together
| Situation | Behaviour |
|---|---|
| Normal operation | rows are inserted and never changed; UPDATE, DELETE and TRUNCATE are refused by trigger (AU001) and by the missing privileges |
| Account deletion or anonymisation (`delete_user_account`, the erasure framework) | the table is **retained evidence**: no foreign key, so no collision. Rows contain only the subject uuid, codes and scores, no name, number, image or contact. Once the user and profile are anonymised, a row identifies no one without other retained records. **Whether this satisfies erasure while a legal retention duty runs is a counsel question (Q19, Q23).** `plan_erasure` must list the new table in its retained-evidence list in the migration; **that is a change to an existing function and needs its own test** (the plan for a synthetic customer must differ only by the new table) |
| Legal hold | existing `legal_holds` (scope user, transaction, group, all_evidence) already blocks erasure; a future expiry job must refuse any row whose subject has an **active hold** (user scope or all_evidence) |
| Retention floor | no row may be removed before the confirmed minimum (provisional five years, section 11) has run from the end of the customer relationship; the table stores no relationship-end date, so the date is **derived from the user and account record at expiry time** |
| Eventual retention expiry | **not built and not enabled.** Because the trigger blocks DELETE for ordinary roles, expiry would need a separate, founder-approved, audited, narrowly scoped path (for example a function run by the owner role that deletes only rows that passed every check: policy row final and not provisional, confirmed legal review, minimum elapsed, no active hold, founder approval recorded), writing an audit record of counts only. It would be added by a **later, separately approved migration**; the first migration installs the strict trigger and **no deletion path** |
| Interim | **delete nothing** |
| Backups | a backup holds these rows too; the existing `reapply_erasures()` pattern applies only to erased personal data; counsel question 8 already covers backups |
| Residual weakness | the owner and superuser can disable triggers; mitigation is organisational (no application uses them) plus a proposed periodic catalog check that the triggers exist and are enabled. Not claimed as a guarantee |

## 10. Migration and rollback design (design only; no SQL written; no migration)
**Order (when and if a migration is later approved):**
1. Founder approval of this design and of every condition in section 13.
2. **Backup-first gate:** a fresh encrypted `pg_dump -Fc` streamed through GnuPG with integrity checks (encrypted sha, decrypted-stream sha, table-of-contents count) labelled INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED unless a restore test has been done.
3. **Scratch rehearsal first:** restore Chiuba-dev into the local scratch PostgreSQL and run the full test set (below) there, including payment-isolation checks.
4. Install on Chiuba-dev only through the project's standard method; repair migration history; hosted verification mirroring the scratch results.
5. Production: never touched in this task.
**The migration would contain only:** the new table with its constraints, indexes and trigger attachments; the RLS enablement and the privilege revocations and grants of section 8; the insertion of a `data_retention_policies` row for the new table (provisional, unconfirmed, minimum 1826 days, action retain-until-reviewed, like `provider_interactions`); and the one-line addition of the table to the retained list in `plan_erasure` (separately tested). **It must not touch** `provider_interactions`, its triggers, its privileges, `providerEvidence.ts` or any money-path object.
**Rollback design:** the rollback **refuses while any row exists** in the new table (rows are legal evidence once real); with zero rows it may drop the table, remove the retention-policy row and restore the previous `plan_erasure` list, and it must leave `provider_interactions` byte-identical. A rollback after real rows exist is not allowed and needs a separate founder decision.
**Protection of existing payment evidence:** the migration does not alter it. Isolation tests: before and after, a checksum of every `provider_interactions` row is identical; its triggers, privileges, indexes and constraints are identical; the payment writer inserts exactly as before; `financial_trace` and `guard_transaction_reference` give identical results for a synthetic transaction.
**Focused scratch tests (design; to be run only in the local scratch database after approval):**
| Group | Tests |
|---|---|
| Constraints | each CHECK refuses its violation: bad operation, bad outcome, failure class on a completed row, missing failure class on an unavailable row, `decision` other than `none` on a non-completed row, `decision` `none` on a completed row, score without scale, score outside scale, score on a non-liveness operation, `match_strength` on a non-sanctions row, `id_type` mismatch, bad idempotency key shape, key operation mismatch, a 10 to 12 digit string as provider reference, a 9-or-more digit run in status or error code, an oversize or illegal-character value; valid rows for all five outcomes are accepted |
| Idempotency | same operation, key and attempt twice: second refused; attempt 2 accepted; two completed rows for one key: second refused; concurrent inserts of the same attempt: exactly one row |
| Append-only | UPDATE, DELETE and TRUNCATE each refused with AU001 for an application-style role; the tests also record, as a **finding**, that the owner can disable the trigger |
| Access | as `anon` and `authenticated`: no read or write; as `service_role`: INSERT and SELECT succeed, UPDATE, DELETE, TRUNCATE fail for lack of privilege; `has_table_privilege` matrix matches the design; RLS enabled |
| Payment isolation | checksums and structure of `provider_interactions` identical before and after; payment writer unchanged; no function that reads `provider_interactions` changes behaviour |
| Erasure interplay | `plan_erasure` for a synthetic customer lists the new table as retained and is otherwise unchanged; a legal hold on the user still blocks erasure; anonymising the synthetic user leaves its rows intact |
| Rollback | refuses with a row present; succeeds with none and restores the prior state exactly |
| Scan (later) | the proposed scan finds a seeded 11-digit run in a text column |

## 11. Legal basis and retention: uncertainties (nothing here is settled)
| Item | Status |
|---|---|
| **Five-year minimum** | **PROVISIONAL.** Supported by primary text: **CBN Customer Due Diligence Regulations 2023, reg 23** (read from the CBN Gazette print on cbn.gov.ng): keep CDD records at least five years after the relationship ends. Also the **CBN Guidance Note for OFIs, April 2022** (cbn.gov.ng): records required by the Acts and Regulations "must, as a general rule, be kept for at least 5 years", but it is **guidance, not law**, and it cites the **2013** AML regulations. **Not yet verified against authoritative primary text:** the CBN AML/CFT/CPF Regulations **2022** (reg 35 and 36 were read only from a poor OCR copy hosted by a bank; the CBN's own PDF was not retrieved: its AML/CFT Laws page is script-rendered and gave no link) and the **Money Laundering (Prevention and Prohibition) Act 2022** s.8 (read only from a third-party reproduction, not the Gazette). The CBN's 2022 annual report gives the Regulations' gazette date as 20 May 2022 while the CBN laws page lists 20 June 2022; the discrepancy is unresolved. **No retention behaviour may depend on "five years" until a Gazette or CBN copy is read and counsel confirms which regime binds Chiuba** |
| Who owns the duty | **unknown**: Chiuba itself or VFD MFB (CDD Regs reg 20(2): ultimate responsibility stays with the relying institution): counsel Q18, Q25 |
| Retention maximum | none found; **none invented** |
| Lawful basis | legal obligation (NDPA s.25(1)(b)(ii), GAID Art 22) for records the CBN rules require, **if** the duty applies to Chiuba; the liveness **score** derives from **biometric data, which is sensitive personal data** (NDPA s.30, s.65), and the s.30 grounds read contain no plain legal-obligation limb: **whether storing a score and outcome needs consent or another ground is counsel Q19**. Until answered the interim is to store only outcome, decision, score and codes (no image, no template), and to treat that as the minimum |
| Erasure versus retention | NDPA s.34 and GAID Art 38 allow retention for a legal obligation; whether pseudonymous rows suffice = counsel |
| Localisation | the CBN circular of 15 June 2026 (effective 1 January 2027) covers payments transaction data; it does not mention identity or biometric data; whether provider-call records are in scope is counsel Q28 |
| Existing labels | the retention-policy rows are provisional and unconfirmed; no code applies any period |

## 12. Alternatives
| Option | Verdict |
|---|---|
| A: reuse `provider_interactions` unchanged | not viable: no subject, outcome, decision or idempotency |
| B: extend `provider_interactions` with KYC columns | **rejected by the founder (2026-12-01)**. Analysis kept: feasible but it alters a money-evidence table whose `service_role` has full privileges; its free-form evidence, three-value outcome check and payment-specific columns would have needed workarounds; and its retention and erasure regime would be shared with payment evidence |
| **C: separate `kyc_provider_interactions`** | **approved for further design**; this document |
Cost of C: a second provider-history store (the duplication the founder originally wanted to avoid); mitigated by clear separation of purpose (section 7) and the fact that the two stores have different subjects, access reasons and retention paths.

## 13. Conditions before any migration is written
1. Founder approves this revised design explicitly (this is **not** that approval).
2. Founder accepts the departure from the S56-02 wording: **no request hash** (section 6).
3. Legal-basis and retention positions in section 11 recorded in the central register as **interim positions with owners**.
4. Counsel Q19 answered, or the interim minimum (outcome, decision, score, codes only; no image or template) accepted in writing.
5. The five-year minimum verified against the **Gazette or CBN copy** of the 2022 AML/CFT/CPF Regulations and the **Gazette** MLPPA, **or** the founder accepts the provisional status in writing for the first migration (the migration sets no deletion path, so nothing depends on the number).
6. The staff-read route (section 8) specified and accepted.
7. The scratch test set (section 10) written and passing in the local scratch database before any hosted install.
8. A fresh verified encrypted backup (backup-first gate).
9. The adapter writer is planned so that every field maps from the A2 contract; provider-specific fields remain deferred.
10. The `plan_erasure` change is reviewed as its own item.
**None of these is met. No migration has been written.**

## 14. Open design questions for the reviewer
1. Accept dropping `request_hash`? (Recommended.)
2. Accept "no foreign key" for `subject_user_id`, matching the Stage 4 identity tables, accepting that a hard user deletion would leave an orphan uuid? (Recommended.)
3. Digit-run guards on provider reference, status and error codes: acceptable now, to be revisited against the confirmed provider specification?
4. Should `service_role` really be limited to INSERT and SELECT (so a future expiry path must be a separate owner-run function)? (Recommended.)
5. Is the proposed periodic scan and trigger-presence check wanted, and who receives its alerts (alert routing is not live)?
6. `identity_audit_logs` (empty, unused): retire later, or leave?
7. Whether `sanctions_screen` rows should include the screened name's presence flag or nothing: the design stores nothing about the name.

## 15. What this document does not decide
The retention period or any expiry mechanism; the lawful ground for storing a liveness score; the VFD response fields and score scales; the sanctions provider; the adapter refactor; any code or database change.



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



## REVISION 3 — FINAL TECHNICAL REVIEW AND DECISION PACK (2026-12-01)
**This revision supersedes any conflicting text above (sections 3, 6, 10, 13 and the earlier notes).** The migration is **PREPARED, scratch-verified and NOT APPLIED to any hosted database.** Nothing here is founder approval. The files reviewed are the **actual SQL** (`supabase/proposed/20261203180000_kyc_provider_interactions.sql` and `.down.sql`), read in full, and exercised in the local scratch database (114 checks, `p4_scratch_tests.sh` / `p4_scratch_tests_result.txt`). Hosted migration history: 266, unchanged; `kyc_provider_interactions` does not exist on Chiuba-dev.

### R3.1 Review findings that changed the design
1. **Logical request versus provider attempt was ambiguous in Revision 2.** The write-ahead "started" record and the "finished" record shared an attempt-number sequence (1,2,3,4 for two calls), and an unfinished call was recognised only by a null answer time. **Fixed:** a `phase` column (`started` | `finished`); an attempt now has one started and one finished record under the same attempt number (1s,1f,2s,2f); a started record is constrained to be a bare pending record (no answer, no timing, no timeout, no failure class); uniqueness is `(operation, idempotency_key, attempt_number, phase)`.
2. **The one-completed rule is now correctly scoped:** at most one completed row per logical request (`(operation, idempotency_key)` where outcome is completed). Retries after a definite failure are further attempts of the SAME request and are accepted; a corrected resubmission after a definitive negative is a NEW logical request with a new key.
3. **`rejected_input` is excluded** (Chiuba-side validation is not a provider interaction); the table accepts only `completed`, `pending`, `unavailable`, `ambiguous`.
4. **Timing semantics verified:** `created_at` is database time (default now); `requested_at` is Chiuba's send time; `responded_at` may be null (timeout, started, interrupted) and may not precede `requested_at`.
5. **Two limits stated plainly (not defects, not hidden):** (a) the owner `postgres` and a superuser can disable the append-only triggers (tested as a finding, check A7); (b) the database cannot stop two PROCESSES starting two provider calls for the same subject under DIFFERENT logical keys at the same moment (see R3.5).

### R3.2 Exact recommended schema (`public.kyc_provider_interactions`; every column NOT NULL unless marked)
| Column | Type | Constraint |
|---|---|---|
| id | uuid | primary key, default `gen_random_uuid()` |
| contract_version | text | `= 'kyc.v1'` |
| operation | text | in (`identity_lookup`, `liveness`, `image_match`, `sanctions_screen`) |
| id_type | text, null | in (`bvn`,`nin`); present exactly when operation is `identity_lookup` |
| subject_user_id | uuid | no foreign key |
| provider | text | `^[a-z0-9_]{2,40}$` |
| mode | text | in (`mock`,`live`) |
| correlation_id | uuid | |
| idempotency_key | text | `^kyc1:<operation>:<uuid>$` exactly, and the operation in the key equals the `operation` column; **opaque, random, derived from nothing the customer supplied** |
| attempt_number | integer | at least 1 (the upper bound is the deferred D-K9 decision) |
| phase | text | in (`started`,`finished`) |
| requested_at | timestamptz | |
| responded_at | timestamptz, null | not before `requested_at` |
| latency_ms | integer, null | at least 0 |
| timed_out | boolean | default false |
| kyc_outcome | text | in (`completed`,`pending`,`unavailable`,`ambiguous`) |
| failure_class | text, null | in (timeout, network, provider_error, provider_refused, invalid_response, auth_or_config, rate_limited, duplicate_request, internal); null when completed; required when unavailable or ambiguous |
| decision | text | in (`positive`,`negative`,`review`,`none`); `none` exactly when not completed |
| match_strength | text, null | `potential`/`confirmed`; sanctions only |
| score, score_scale_min, score_scale_max, score_direction | numeric/numeric/numeric/text, null | liveness and image match only; all four present together, min below max, score inside the scale |
| provider_reference | text, null | `^[A-Za-z0-9._:-]{1,128}$` and not an entire 10 to 12 digit string |
| provider_status_code, error_code | text, null | short coded values; no run of 9 or more digits |
| lists_screened_version | text, null | sanctions only |
| created_at | timestamptz | default now |
**Cross-column constraints:** `kpi_started_shape` (a started row is bare pending), `kpi_decision_iff_completed`, `kpi_completed_no_failure`, `kpi_failure_needs_class`, `kpi_review_only_sanctions`, `kpi_match_strength_only_sanctions`, `kpi_lists_only_sanctions`, `kpi_score_operation`, `kpi_score_scale_complete`, `kpi_responded_after_requested`, `kpi_key_operation_matches`, `kpi_id_type_for_lookup`.
**Indexes:** primary key; **unique** `(operation, idempotency_key, attempt_number, phase)`; **unique partial** `(operation, idempotency_key) where kyc_outcome='completed'`; `(subject_user_id, requested_at desc)`; `(correlation_id)`; `(provider, provider_reference) where not null`. **No jsonb, no free text, no hash, no foreign key.**

### R3.3 Privilege matrix (verified by `has_table_privilege` and the raw ACL in scratch)
| Role | SELECT | INSERT | UPDATE | DELETE | TRUNCATE | REFERENCES | TRIGGER |
|---|---|---|---|---|---|---|---|
| anon | no | no | no | no | no | no | no |
| authenticated | no | no | no | no | no | no | no |
| service_role | **yes** | **yes** | no | no | no | no | no |
| owner `postgres` | all (organisational limit: can disable triggers; tested as a finding) | | | | | | |
Raw ACL asserted exactly: `{postgres=arwdDxtm/postgres,service_role=ar/postgres}`. RLS enabled, 0 policies. `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role` then `GRANT SELECT, INSERT TO service_role`: **access does not rest on PostgreSQL defaults** (Chiuba-dev's default privileges give a new table full privileges to `service_role`: verified; the migration removes them and the test proves it). Append-only: `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers calling the existing `audit_block_mutation()` (AU001): tested for an application-style role (denied by privilege) and for the owner (refused by trigger).

### R3.4 Request-hash decision (NOT approved; recommendation only)
| Option | What it stores | Privacy | Correlation risk | Duplicate protection | Retry behaviour | Traceability | Minimisation |
|---|---|---|---|---|---|---|---|
| **H1 unkeyed hash of the identifier or image** | SHA-256 of an 11-digit number or an image | **reversible by enumeration** (11 digits); an image hash can link images | links the same input across users and time | strong | fine | high | **violates** |
| **H2 keyed HMAC of the identifier** | HMAC with a dedicated key | safe only while the key is secret; the key ring is dormant, production custody absent | links repeated inputs of one customer (and across customers if the key is global) | strong, including cross-submission repeats | fine | high | weak (a derived identifier is still stored) |
| **H3 hash of the request envelope** | hash of fields already stored | none | none beyond existing columns | **none** (adds nothing) | n/a | none | pointless |
| **N no hash, opaque logical-request id (recommended)** | random uuid per submission | none | none (random, unlinkable to the number) | see below | fully supported | high (id, subject, operation, attempt, outcome) | **best** |
**What the minimum needs to prevent a duplicate COMPLETED result:** only the logical-request key plus the unique partial index on `(operation, idempotency_key) where completed` (database-guaranteed) and the retry model above. **Demonstration without any hash:** scratch tests L9, L11, L12 and I3/I6 (the same attempt cannot start twice; a second completed result for one request is refused; a late duplicate finish is refused; concurrent identical inserts leave one row) and unit tests in `kyc-provider-reliability.isolated.test.ts` (completed result never re-called; double tap shares one call; interrupted attempt never repeated; late answer ignored).
**What a hash would add:** recognising the SAME identifier submitted again under a new logical request (for cost control on repeated identical negative lookups). That is a cost nicety, not correctness. A bounded alternative needs no stored derivative: the existing per-user and per-IP request limiters (D-K9 numbers still undecided). **Recommendation: N (no hash).** If the founder later wants H2, it is an additive nullable column and a new migration after key custody exists; **omitting it now is the reversible choice.** The omission is a departure from the S56-02 wording ("request hash") and is **not approved until the founder says so**.

### R3.5 Logical-request and retry model (as implemented in code and as constrained by the table)
| Situation | Behaviour | Where guaranteed |
|---|---|---|
| New customer submission | new random key; attempt 1 started then finished | code; table shape |
| Definite failure (network, rate limited; sanctions also provider error), retries enabled | attempt 2 under the SAME key, up to `maxAttempts` (default 1) | code (policy); table accepts it |
| Timeout, ambiguous, pending, definitive negative | **never retried by the system**; customer's retry = NEW key | code |
| Completed result | never called again; stored outcome returned; a second completed row is refused | code + **database** |
| Interrupted attempt (started, never finished) | recent: reported pending, no new call; old: closed by a finished ambiguous/internal row for the SAME attempt | code; table accepts the closing row |
| Provider answered "pending" | same key polled again as the next attempt; may complete once | code + database |
| Late answer after a timeout | audited, ignored, cannot overwrite | code |
| Double tap, same process | one call (single flight) | code |
| **Distinct logical requests for one subject at the same instant in TWO processes** | **possible duplicate paid call; never a wrong decision** | **NOT guaranteed**; mitigations: rate limiter; optional later migration adding an advisory-lock "begin" function if multi-instance deployment makes it necessary |

### R3.6 Privacy assessment
The table holds pseudonymous codes, scores and references only. It cannot hold a name, number, image, template, document, raw payload, provider message or hash by construction. Residual risks: a liveness score derives from biometric processing (sensitive data; lawful ground open: Q19); the subject uuid links rows to an account (erasure of the account anonymises the profile; the rows remain by design pending counsel Q23 and Q18); the digit-run and 10 to 12 digit guards cannot prove a short code contains no identifier (structural protection plus guards plus tests; a periodic scan is proposed, not built); provider references may legitimately be numeric (guards to be re-checked against the real specification).

### R3.7 Migration and rollback review
Install: new table, indexes, RLS, explicit privileges, two triggers, one retention **label** row with **no period** (provisional, unconfirmed). It changes **no existing object** (payment evidence rows, triggers, constraints, indexes, ACL, the three dependent functions and every other retention row are byte-identical before and after: check P1). Rollback: refuses while any row exists; with none it drops the table and the label row and restores the state exactly (B1 to B6). Erasure and legal holds: no function reads, writes or deletes the new table (P5); there is no foreign key (P3, P4); anonymising the subject leaves rows intact (P7); `plan_erasure` still runs but **does not yet list the new table in its retained-evidence statement**: a one-line change to an existing function, **deliberately not included** (needs its own reviewed migration and test). An expiry or deletion path **does not exist** and must be a separate approved migration that respects `legal_holds`.

### R3.8 Exact founder approvals still required (none given)
1. Approve, amend or reject this schema (including the `phase` model and the exclusion of `rejected_input`).
2. Approve or refuse the **omission of a request hash** (recommended: omit).
3. Approve `service_role` limited to SELECT and INSERT, and no foreign key on `subject_user_id`.
4. Accept the interim retention/legal-basis positions (label with no period; delete nothing) and counsel Q19 or the written interim minimum.
5. Accept the provisional status of the five-year reading, or obtain the CBN AML Regulations 2022 copy.
6. Decide whether the `plan_erasure` retained-list change and an advisory-lock "begin" function are wanted as separate later migrations.
7. After approval only: fresh verified backup, standard install procedure on Chiuba-dev, hosted verification. **The durable store code is not written until approval.**



## REVISION 4 — FOUNDER DISPOSITIONS AND CONTROLLED INSTALLATION ON CHIUBA-DEV (2026-12-01)
**This revision supersedes Revision 3 section R3.8 and any text above that says the migration is not applied.** The migration `20261203180000_kyc_provider_interactions` is now **INSTALLED ON CHIUBA-DEV ONLY** (project `pjvspgmciblnmmulkena`). It has not been applied to any other database and production is untouched.

### R4.1 Founder dispositions recorded (authorised for this programme, 2026-12-01)
1. A3 schema direction **approved**, subject to the final SQL and migration safety review (done: R4.2).
2. **Request hash omitted.** 3. An **opaque, randomly generated logical-request identifier** is used and treated as a **pseudonymous correlation identifier** (service-role-only table; no export; never derived from customer input). 4. `service_role` limited to **SELECT and INSERT**. 5. **No customer or identity foreign key.** 6. **Rollback refuses while rows exist.** 7. **Append-only** kept; the **owner and superuser limitation is documented** (the owner `postgres` and a superuser can disable the triggers: organisational control, tested as a finding). 8. **Advisory-lock function deferred** unless evidence shows it is needed (the known limit: two processes starting calls for the same subject under different logical requests at the same instant could make a duplicate paid call; no such evidence exists).
These approvals do not weaken any constraint, privilege, privacy control or migration safeguard, and do not approve any retention period.

### R4.2 Final SQL and safety review (the actual up and down files were read in full)
The SQL is byte-identical to the file the scratch suite ran against (sha256 `501440ef…41c7`). **Scratch suite: 114/114** (`p4_scratch_tests_result.txt`): every column, nullability, check and cross-column constraint; the phase model (started row is a bare pending record; finished rows carry outcome, class and decision); logical-request key shape and key/operation agreement; attempt numbering; unique `(operation, key, attempt, phase)` and unique-partial one-completed-per-request; a retry after a definite failure accepted; second completed refused for any attempt number; duplicate finish and duplicate start refused; an interrupted attempt closable; a corrected resubmission (new key) accepted; concurrent identical inserts leave one row; exact raw ACL and `has_table_privilege` matrix; RLS with no policies; append-only for an application-style role (privilege) and for the owner (AU001), with the owner-bypass recorded as a finding; payment evidence rows, triggers, constraints, indexes, ACL, the three dependent functions and all other retention rows byte-identical; no function and no foreign key touches the table; anonymisation leaves rows intact; rollback refuses with a row present and restores the exact prior state with none. **No identity value, raw payload, image, message, hash or free-text column exists** (28 columns, all typed and constrained).

### R4.3 Controlled installation (established procedure; no `db push`)
1. **Backup-first gate:** BKP-2026-12-01-12 (`k1_backup_stream_a3.sh`): streamed `pg_dump -Fc` into GnuPG AES-256, passphrase file never printed, no plaintext dump on disk. **INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED:** encrypted sha256 matches; decrypted-stream sha256 matches the recorded plain-stream sha256 (`ac4400c7…ddb39`); archive table of contents readable (2,915 entries, 198 table-data entries). (A first verification attempt reported a mismatch; the cause was my verification pipeline closing early, not the backup; a clean two-pass verification passed.)
2. **Install:** `supabase db query --linked -f` of the single approved file against Chiuba-dev; exit 0.
3. **Immediate hosted verification** (`a3_hosted_checks.sql`, `a3_hosted_checks_result.txt`; all inside one transaction rolled back by a final exception, so **0 rows kept**): RLS on with 0 policies; **raw ACL `{postgres=arwdDxtm/postgres,service_role=ar/postgres}`**; anon and authenticated hold no privilege; `service_role` has SELECT and INSERT only (UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER all false); both triggers enabled; owner `postgres`; 28 columns, 30 check constraints, 0 foreign keys, 6 indexes; as `service_role`: started and finished insert accepted, a second completed result refused, a duplicate start refused, a retry after a definite failure (attempt 2 after unavailable attempt 1) accepted, a free-text/identity-shaped key refused, `rejected_input` refused, an 11-digit provider reference refused, a started row with an answer time refused, UPDATE and DELETE refused by privilege; as the owner: UPDATE, DELETE and TRUNCATE refused by trigger (AU001); **payment evidence unchanged** (89 rows, same md5 inside the transaction, ACL `{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}` as before, 2 triggers); retention label row present with **no period** (provisional, unconfirmed); total labels 19.
4. **History repair:** the established `supabase migration repair --status applied 20261203180000` with the file temporarily in `supabase/migrations`, then removed (the file remains in `supabase/proposed/`). **Hosted history: 266 → 267, latest `20261203180000` (`kyc_provider_interactions`).** No other history was touched.
5. **Hosted end-to-end write through the application client was deliberately NOT performed:** it would leave permanent append-only rows (and make the rollback refuse) before the founder has confirmed the table. The durable store's row mapping was instead checked against the REAL table: the exact rows the store writes for eight representative results were inserted as `service_role` in a rolled-back transaction (`a3_store_rows_hosted_check_result.txt`: 8 inserted, all constraints satisfied, 0 kept).

### R4.4 Durable store, activation and limits
The store `SupabaseProviderCallStore` (`providerCallStoreDb.ts`) writes only coded values (no score: its scale is unknown; a provider reference shaped like an identity number is dropped; the provider label is sanitised; `id_type` only for identity lookups) and is selected **only** when `KYC_PROVIDER_HISTORY=durable` is set for an environment. **It is NOT enabled in any environment**; until it is, the in-memory store applies and cross-process duplicate protection is **not** in place. An unreadable or unwritable history makes **no provider call** (fail safe). Tests: `kyc-provider-call-store.isolated.test.ts` (13). **Status: CLOSED — IMPLEMENTATION for the table, privileges, rollback and store; OV for enabling the store per environment and for a hosted end-to-end write.**

### R4.5 Still outstanding (founder or counsel; none blocks the closure of the implementation)
Retention periods and clock start (B2-01; counsel Q18, Q23); the lawful ground for storing a liveness-derived outcome (Q19); the five-year reading's provisional status; whether a `plan_erasure` retained-list change is wanted (separate reviewed migration); a future expiry path (must respect legal holds); the advisory-lock function (deferred); decision to enable `KYC_PROVIDER_HISTORY=durable` on Chiuba-dev and later environments.
