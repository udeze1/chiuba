# Stage 2 decision snapshots: controlled Chiuba-dev application and hosted verification (2026-10-31)

Target: Chiuba-dev, project `pjvspgmciblnmmulkena` only (`supabase/.temp/project-ref`, `projects list`: linked project "Chiuba-dev ACTIVE_HEALTHY"). Production untouched. `ENABLE_DECISION_SNAPSHOTS` OFF (unset) throughout and never turned on to test. `VFD_MOCK_MODE=true` untouched. No other migration applied. The rollback was not run as a test. No commit, push or deploy.

## 1. Pre-checks (all passed before anything was applied)
| Check | Result |
|---|---|
| Target project | `pjvspgmciblnmmulkena` Chiuba-dev; database `postgres`; PostgreSQL 17.6 |
| Migration file | `supabase/migrations/20261101100000_decision_snapshots.sql`, sha256 `dedc0347f0cf370ebb0c028b95a3d14c32bfe9dc47c8acb01aaf2fca44506bb4` (last modified before the review's final test runs; unchanged since; the same bytes were applied) |
| Rollback / verification files | `.down.sql` sha256 `a465fa05...90af`; `stage2_snapshot_verification.sql` sha256 `8ffe70f7...d103d095` (unchanged) |
| Migration history | latest entries `20261031140000 ledger_movement_key`, `20261031130000 transaction_status_guard`; `20261101100000` absent; no pre-existing `decision_snapshot*` tables or functions |
| Expected schema | `trust_engine`, `trust_engine_history`, `group_members`, `groups`, `group_behavior_metrics`, `group_migration_members`, `group_cycles` present; `trust_engine` columns used by the trigger present; only existing `trust_engine` trigger `trg_trust_engine_history` |
| Trust job window | Trust-related jobs 01:30 (metrics), 01:45 (capacity), 01:55 (trust), 02:00 (identity) WAT. Applied at about 21:55 WAT. Last Trust write on Chiuba-dev was 2026-10-09; no active query touched `trust_engine` |
| Recovery point | **No managed backup or PITR exists on Chiuba-dev** (D-S1-01 is OPEN); a full logical dump was not possible (no database password available, which is correct under the secrets rules). The recovery point taken: (a) a pre-change 72-line fingerprint of Chiuba-dev (money, ledger hash heads, transactions, groups, members, cycles, evidence, Trust data, payouts, triggers, functions, RLS, privileges, owners, migration history), saved at `docs/stage2-review/hosted_pre_apply_fingerprint_2026-10-31.txt`; (b) the change is purely additive (new objects, one new trigger) and runs in one transaction; (c) the guarded rollback is available and, with all new tables empty, would lose nothing. This is a verification-based recovery point, not a backup of data; the missing backup remains the open launch blocker |
| Rolled-back rehearsal | The exact file with its final COMMIT replaced by a verifying RAISE: 4 tables, 8 always-on triggers, 1 Trust trigger, then rolled back (0 objects persisted) |

## 2. Applied
`supabase db query --linked -f supabase/migrations/20261101100000_decision_snapshots.sql` (single transaction), then `supabase migration repair --status applied 20261101100000` (that one version only). History now lists `20261101100000 decision_snapshots`; history count 174 to 175.

## 3. Hosted verification
- `stage2_snapshot_verification.sql`: **29 of 29 PASS.** `stage1_protection_verification.sql`: **43 of 43 PASS** (Stage 1 protections unaffected, including "no public function executable by anon/authenticated").
- Catalog: 4 tables, owner `postgres`, RLS on; constraints as designed (category/length/reason-code CHECKs, `decision_key` unique, eligible-iff-rank CHECK, snapshot foreign keys, unique rank per snapshot); 9 indexes; 8 immutability triggers all mode `A` (ALWAYS); `trg_trust_engine_decision_snapshot` on `trust_engine` mode `O`; 7 functions, owner `postgres`, fixed `search_path`, six SECURITY DEFINER, `anon=false authenticated=false` for all. Table privileges: `anon` and `authenticated` none; `service_role` SELECT only, no write. Note: `service_role` can execute all seven functions (including the two trigger functions, which cannot be called as ordinary functions) through the project's default privileges, consistent with the rest of the schema.
- Rows after install: 0 snapshots, 0 candidates, 0 links, 0 failures.

## 4. Hosted behaviour (inside ONE statement that ends in a rollback; nothing persisted; used an existing zz-test Trust row only)
| Check | Result |
|---|---|
| Trigger does no unnecessary work | hosted function contains the early exit; 400 Trust writes with unchanged band/maturity produced **0 snapshots** (107-309 ms for 400 row writes including the existing history trigger) |
| Band change | exactly 1 `promotion` snapshot (`emerging>trusted`); a maturity change added exactly 1 more |
| Capture failure does not block Trust | with the snapshot table made to reject inserts: the Trust write **succeeded**, 1 failure row recorded, detector reported 1 `capture_failure` and 1 `trust_band_without_snapshot` for the user |
| Double failure (snapshot AND failure record fail) | Trust write succeeded; the detector still found the band gap from the Trust state |
| Reconciliation | late snapshot written (labelled), gap closed, second call a no-op |
| Append-only | UPDATE, DELETE, TRUNCATE each refused (`DS403`); DELETE also refused under `session_replication_role = replica` |
| Roles | `service_role` INSERT refused (42501); `anon` SELECT refused (42501); `authenticated` calling the recorder refused (42501) |
| Persistence | after the statement: 0 snapshots, 0 failures, 0 candidates (everything rolled back) |
| Repeat-install safety | the migration text re-run **inside a rolled-back statement** (not a real replay): 4 tables, 8 always-on triggers, 1 Trust trigger, no error; history and objects unchanged afterwards |

## 5. Existing data and first-assignment impact
No first-assignment snapshots exist: existing Trust rows are not given one (first assignment is recorded only for a Trust row INSERTED after install; the table holds 0 snapshots). Before/after fingerprints (72 vs 81 lines): **every money, ledger, account, transaction, group, member, cycle, evidence, Trust-data, payout, behaviour-metric, rule-definition and user line is identical.** The only differences are the intended additions: 9 triggers, functions 83 to 90, RLS tables 157 to 161, 4 `service_role` SELECT privileges, 3 sequences, index count 517 to 526 and constraint count 508 to 529, table-owner digest (4 new tables), migration history 174 to 175. After-state saved at `docs/stage2-review/hosted_post_apply_fingerprint_2026-10-31.txt`. No balance, ledger entry, payout, member record, score, counter or policy changed.

## 6. Payout metadata change
Retained as reviewed (metadata only, inert while the switch is off); verified on local engines only (5 tests: identical money with the switch off and on; original ranking snapshot preserved; recorded position and slot-match indicator). Nothing on Chiuba-dev exercises it (no payout runs, switch off).

## 7. Unverified items
Application paths with the switch on (activation, leadership, join/create, succession, payout metadata link) on Chiuba-dev; the 02:00 Trust job behaviour with the trigger installed (the first nightly run will exercise it; unchanged bands record nothing); the real cost of the trigger under production-like Trust volume beyond the 400-row measurement; retention and explanation access (not implemented).
