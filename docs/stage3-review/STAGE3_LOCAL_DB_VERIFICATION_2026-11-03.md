# Stage 3 — Controlled Local Database Verification (2026-11-03)

*Verification level reached: **3 — local database engine** (PostgreSQL 17.6) against a disposable cluster created for this purpose. Not level 4 (Chiuba-dev) and not level 5 (production). Chiuba-dev, production, shared databases, provider calls and secrets were not touched. No consumer, ranking, removal, promotion, early-payout, Trust or eligibility behaviour was changed.*

## 1. Environment and identity

| Item | Value |
|---|---|
| Free memory before start | 997 and 1,025 MB on two consecutive readings (a first attempt was refused at 712 MB); PostgreSQL then used about 69 MB |
| Cluster | **New**, created for this verification: `C:\Users\DELL\chiuba-tools\s3verify\data`, PostgreSQL 17.6, `127.0.0.1:54350`, trust auth on loopback only, `fsync=off`, 20 connections, 24 MB shared buffers |
| Database | `s3_verify` (the only user database; `postgres`, `template0`, `template1` otherwise) — **not `evid_test`** |
| Why not `evid_test` | Its cluster is one of the existing data directories (`rehearsal-data-*`). Proving it was fresh and empty required starting a server on it, which writes to that directory. You chose the new-cluster option. `s1live`, every `rehearsal-data*` directory, `s1repl`, all backups and every other cluster were not started, opened for writing, initialised over or modified. |
| Safety guard | `localdb/run.sh` and `localdb/pgShim.ts` refuse unless `current_database()@host:port` is exactly `s3_verify@127.0.0.1:54350` and `VFD_MOCK_MODE=true` (set explicitly and verified). The repository's test-target guard (hosted/shared projects refused) was not weakened; the localdb suite lives outside `tests/`, so the manifest and guard tests are unaffected. |
| Pre-existing process | A `node proxy.js` on port 54341 from 31 Oct was left running; it is not PostgreSQL and was not touched. |

## 2. Schema baseline and migrations

* **Baseline schema:** the repository's tracked migrations do not reproduce the full application schema (the known "untracked baseline"). The baseline was therefore loaded from the **schema-only** dump of the local test stack (`~/chiuba-tools/s1repl/evid_schema.sql`, read-only, 156 public tables, **0 rows**, restored with **0 errors**). The dump already contains the evidence-log objects (`group_obligation_events`, `evidence_block_mutation()` — body identical to `supabase/migrations/20261030160000_group_obligation_evidence.sql`, both immutable triggers present). Roles `anon`, `authenticated`, `authenticator`, `service_role` (BYPASSRLS), `supabase_admin` were created without logins or passwords.
* **Dependency order (read from the SQL, not assumed):** (1) evidence-log migration — supplies `evidence_block_mutation()`; **not re-applied** because it needs the whole application schema and is already in the baseline; (2) `20261102100000_group_obligation_exemptions.sql` — depends only on (1); (3) `20261103100000_failure_attributions.sql` — depends only on (1). Both applied with `ON_ERROR_STOP`, **exit 0** each; both re-applied (idempotency) with exit 0; the database was dropped and rebuilt from scratch four times, each time applying cleanly.
* **A defect was found and fixed by this verification** (see 4.2): the exemptions table had no database-level duplicate protection.

## 3. Results

### 3.1 Attribution and exemption constraints, triggers, grants (`localdb/sql/attribution_engine_checks.sql`) — **72 / 72 pass**
| Area | Checks | What was proven on the engine |
|---|---|---|
| structure | 4 | RLS on; immutable-row and no-truncate triggers enabled **ALWAYS**; guard trigger enabled; partial unique index defined |
| constraints | 13 | member record without evidence, or with one of two keys, rejected; actor required for confirmed causes; confirm-link, resolve-reason, blank basis, unknown cause/action/subject type all rejected |
| guard (maker-checker) | 15 | recorder cannot confirm own record (also with no actor); confirmation of a missing record, a different subject, a different subject type, a non-member record, or with a non-member cause refused; a valid second-person confirmation accepted; **a second confirmation of the same record refused by the partial unique index**; a confirm row cannot be confirmed; recorder and confirmer cannot resolve a conflict **to member**, an independent reviewer can; the superuser session is refused exactly like anyone else |
| append-only | 7 | UPDATE, DELETE, TRUNCATE all blocked (`EV002`) for the superuser; still blocked under `session_replication_role = replica`; the original row unchanged afterwards; an API role cannot disable the trigger |
| grants / roles | 4 + 10 | `service_role` SELECT + INSERT only (UPDATE/DELETE/TRUNCATE denied `42501`); `anon` and `authenticated` have no privilege; the guard applies to every role |
| idempotency | 3 | the same idempotency key twice → unique violation `23505`; exactly one row remains |
| rollback | 3 + 1 | a failed block leaves no row; a refused write inside a sub-block does not undo an earlier valid write; explicit `BEGIN … ROLLBACK` leaves the table unchanged; the documented migration rollback (`DROP TABLE`/`DROP FUNCTION`) removes the objects, leaves the evidence dependency intact, and re-applying restores a working empty table (72/72 again) |
| exemptions | 12 | valid insert; bad cause, blank note, missing actor rejected; UPDATE/DELETE/TRUNCATE blocked; grants as above; **duplicate (obligation, cause) refused `23505`**; a different cause for the same obligation allowed |

*Note:* `DROP TABLE` by the owner succeeds (DDL is not row mutation); append-only protects rows, and the migration rollback is the sanctioned DDL path.

### 3.2 Mutation checks on the database objects — **6 / 6 detected**
Dropping the guard trigger (15 checks fail), dropping the partial unique index, disabling the append-only trigger (7 fail), dropping the member-evidence CHECK, granting UPDATE/DELETE to `service_role` (the grant check fails; the append-only trigger still blocks the write — defence in depth), dropping the exemption unique index. The database was rebuilt after each.

### 3.3 Real application modules against the real engine (`localdb/stage3.localdb.test.ts`, via a psql-backed shim) — **19 / 19 pass**
* **Attribution flow (6):** a recorded provider cause creates **exactly one** exemption and leaves the transaction, event and obligation byte-identical (md5 before/after); retries and duplicate records create no second attribution or exemption (and a direct duplicate exemption returns "already recorded" from the engine's unique index); failed operations write nothing; a member finding stays *awaiting* until a **different** person confirms (super-admin self-confirmation refused by the application **and by the database**, tested separately), then exactly one negative signal against the **original** event and no exemption; conflicting causes charge nothing and create no exemption, only a reviewer resolves, a participant is refused by the application and by the database; history only grows.
* **FD-01 comparison (7)** on the real log with real foreign keys and the real unique recovery index: unpaid obligation (agree); recovered miss (counter blocks, evidence does not; **a second recovery of the same miss is impossible**, so recovery cannot create a second obligation/credit); provider-caused failure with an approved exemption across two consecutive cycles (counter would remove, evidence would not); two genuine consecutive misses (agree); payment in flight (not a personal default, not "safe"); an undated obligation and a member with no evidence (evidence side `null`, **never safe**); a mixed multi-cycle case with the per-group admin view. **The legacy counters read identically before and after every comparison.**
* **Trust sizing (2):** the sizing SQL (corrected to join `behavioral_metrics` on `product_context = 'combined'` — the unrun draft in the follow-up document would have double-counted users) returns exactly the expected counts for measured / insufficient (cold-start, perfect-looking ratios) / unknown capacity / no behaviour row / no capacity row; it is read-only (Trust rows md5 unchanged); and the TypeScript three-state classification of the same stored rows agrees; a stored **0** capacity is "measured", not unknown.
* **Financial-integrity regression (4):** six obligations, one ledger-backed payout, counters 4 made / 3 missed. Evidence: 6 obligations counted once (6 distinct ids, 3 `missed` events), fulfilled 4/6, original defaults 3/6, recovered 1, missed-unrecovered 2; counters agree with the evidence (4, 3) but imply **7 attempts for 6 obligations**. Post-payout: ledger-verified payout time splits **2 before / 4 after** (sum 6); a second payout with no ledger entries is reported unverified/unresolved and not used. The real Group Behaviour pipeline writes `inputs_snapshot.post_payout_performance` (version `post-payout-v1`) and `evidence`, keeps `post_payout_continuation` (legacy membership flag, `false` here) independent, upserts **one** live row on re-run, and the **real history trigger** preserves the earlier snapshot including the post-payout evidence. A fixture without a `groups` row correctly left the rotation **unresolved** (unknown stays unknown) until the group row was added.

### 3.4 History-trigger preservation (`localdb/sql/history_preservation_checks.sql`) — **11 pass, 2 findings**
Pass: INSERT writes no history; an UPDATE writes exactly one history row holding the **old `inputs_snapshot` exactly** (post-payout evidence, transaction reference, payout time, evidence block) and old score; later updates append and never alter earlier rows; the same holds for `trust_engine` (unknown-input and input-state evidence), `capacity_metrics` (classification exclusions) and `behavioral_metrics`.
**Finding F-DB-1 (not fixed, frozen area):** the "append-only" intelligence history tables (`*_history`) are append-only **by convention only**. They have **no immutability trigger and `service_role` holds UPDATE, DELETE and TRUNCATE** on them; the test (rolled back, nothing changed) shows an UPDATE and a DELETE each affect all rows. Unlike the evidence log, the exemptions and the attributions, nothing in the database stops history being rewritten. This is the schema of the local test stack; whether Chiuba-dev/production match must be checked. A hardening migration (the same `evidence_block_mutation` triggers + `REVOKE UPDATE, DELETE, TRUNCATE` from `service_role` on the five `*_history` tables) is the proposed fix; it touches the frozen Intelligence History layer, so it needs your approval and is **not written or applied**.

## 4. Defects and findings from this pass

1. **F-DB-1** history tables not DB-enforced append-only (above) — open, needs approval.
2. **F-DB-2 (fixed in the unapplied migration + module):** `group_obligation_exemptions` allowed the same (obligation, cause) twice (a retry or a race between the application's existence check and its insert). Added `UNIQUE INDEX uq_goex_obligation_cause (obligation_id, cause)`; `recordObligationExemption` treats a unique violation as "already recorded". Verified on the engine; isolated tests added.
3. **F-DB-3 (limitation, reported):** a negative signal emitted at a member-finding confirmation is append-only history. If a later conflict is resolved *away* from member, the earlier signal is **not withdrawn**. A compensation rule (a correcting signal or a withdrawal flag) is a product/founder decision.
4. **F-DB-4:** the guard trigger fires before the table CHECKs, so a confirm row without `confirms_id` is refused with the guard's message rather than the CHECK's; both defences exist.
5. **F-DB-5 (fixture note):** `behavioral_metrics.minimum_signals_reached` defaults to false; `trustInputStates` treats that as cold start (as `metrics.ts` writes it consistently). A hand-inserted row without that column reads as cold start.
6. The sizing SQL in `STAGE3_FOLLOWUP_2026-11-03.md` section 2.4 had a join defect (see 3.3); a corrected version is in `localdb/stage3.localdb.test.ts`.

## 5. Isolated suites after the code change (exemption duplicate handling)
`tests/intelligence + tests/guard` 278 → **279** passed (with the added exemption test); `tests/migration` 61, `tests/groupSavings` 505, `tests/reconciliation` 158 — all passed; TypeScript clean.

## 6. Remaining blockers and what is still NOT verified
* **Chiuba-dev (level 4) and production (level 5): not done.** Everything above is the local test stack's schema, not Chiuba-dev's. The migrations still need the migration protocol on Chiuba-dev (separate authorisation).
* The baseline is a schema dump of the local stack, not the tracked migrations (the untracked-baseline gap remains).
* **Not exercised against an engine:** the evidence-log's *own capture triggers* from real `group_cycle_contributions` changes (fixtures seeded events directly; the capture triggers belong to the Stage 1 programme); the paged capacity classification at volume; the new admin routes under HTTP with real permission roles (the permission logic is tested at module level; the Express layer was not run).
* The shim is a test transport, not the production client; PostgREST behaviour (e.g. row limits, JSON typing) was not exercised.
* Open decisions unchanged: F-DB-1 hardening, F-DB-3 compensation, the Trust formula, legacy-consumer switches, the ranking unknown band, compliance items.

## 7. How to re-run (local only)
`localdb/rebuild.sh` (drops and rebuilds **only** `s3_verify`), then `localdb/run.sh attribution_engine_checks.sql`, `localdb/run.sh history_preservation_checks.sql`, and `VFD_MOCK_MODE=true npx vitest run --config vitest.localdb.config.ts`. Start the cluster with `pg_ctl -D ~/chiuba-tools/s3verify/data -o "-p 54350 -c listen_addresses=127.0.0.1 -c max_connections=20 -c shared_buffers=24MB -c fsync=off" start`. Saved outputs: `~/chiuba-tools/s3verify/final_attribution_checks.txt`, `final_history_checks.txt`, `engine_attribution_results_after_rollback_reapply.txt`.

---

## 8. F-DB-1 applied to Chiuba-dev (2026-11-03) — verification level 4

**Founder-approved and applied to Chiuba-dev only** (linked project `pjvspgmciblnmmulkena`, PostgreSQL 17.6). The local PostgreSQL rehearsal was waived by the founder (free memory 646-915 MB, below 1 GB); the migration was instead rehearsed against the **actual Chiuba-dev schema inside a transaction that was rolled back** (83/83 checks), then applied.

| Item | Result |
|---|---|
| Migration | `supabase/migrations/20261103110000_intelligence_history_append_only.sql` (unchanged between rehearsal and application; md5 `d56511f8cd73dd97f458c758b27799fc`) |
| Pre-application checks | not recorded in history; no existing mutation triggers on the 7 tables; `evidence_block_mutation()` present; `failure_attributions` / `group_obligation_exemptions` absent; service_role held UPDATE/DELETE/TRUNCATE on all 7 (21 grants); history rows 3,427 / 12 / 1,613 / 3,830 / 2,817 / 6 / 118 |
| Application | `supabase db query --linked -f` — succeeded; then `supabase migration repair --status applied 20261103110000` for that one version only; history row verified present exactly once (name `intelligence_history_append_only`) |
| Post-application catalog | 14 triggers (a BEFORE UPDATE-OR-DELETE row trigger and a BEFORE TRUNCATE statement trigger per table), all ENABLE ALWAYS; service_role mutation privileges = 0; row counts identical to before |
| Post-application behaviour (all inside a rolled-back transaction) | **90/90**: UPDATE, DELETE, TRUNCATE rejected with EV002 for the owner and 42501 for service_role; authenticated UPDATE refused; service_role SELECT and INSERT preserved (an INSERT reached the primary-key constraint, proving the privilege); a service_role UPDATE of a live row still writes exactly one history row for all six live-to-history pairs (rule_definitions only when a tracked column changes — its pre-existing design) |
| State after the tests | triggers 14, privileges 0, history version recorded once, row counts unchanged (the test transaction rolled back) |
| Unchanged | read policies (including `history_user_read_own`), trigger functions, ownership, live tables, evidence capture; the exemptions and failure-attributions migrations were NOT applied |
| Application test script | `backend/scripts/integration-test.ts` cleanup no longer deletes `financial_identity_history`; it disables (bans) its isolated test user and retains it with its immutable history. The script itself **could not be run against Chiuba-dev**: the repository's test-target guard refuses the shared development project by design and was not bypassed. `verify_intelligence_history_trigger_hardening.ts` no longer deletes history rows either. A source-scan test (`history-immutability-callers`) now forbids any code or script from mutating the seven tables |
| Rollback | exact statements are in the migration header (drop the 14 triggers, re-grant UPDATE/DELETE/TRUNCATE); no data loss |
