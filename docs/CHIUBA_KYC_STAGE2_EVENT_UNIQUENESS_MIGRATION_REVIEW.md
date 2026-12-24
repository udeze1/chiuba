# KYC Stage 2 gap 3 — identity-event uniqueness migration review (2026-11-30; NOT INSTALLED)

File: `supabase/proposed/20261202100000_identity_event_once.sql` (main tree, untracked), SHA-256 `d65a75e71c5a4e506730137eec4926003a6413d9ad12504a1cfd838f93b8d9fc` (re-verified today). Rollback: `.down.sql`, SHA-256 `b8d2e9f3f517d62f4c8b5ec6c3c591a31f11a9068eb834874517319a24d171c7`.

## 1. Review
| Question | Finding |
|---|---|
| What it does | one partial unique index `events_identity_once_per_user` on `public.events (aggregate_id, event_type) WHERE event_type IN ('kyc_submitted','identity_verification_completed')`; nothing else (no column, trigger, function, grant, row) |
| Duplicate detection before install | a `DO` block raises an exception if any customer already has two of these events; Chiuba-dev today: 8 and 8 events, 0 duplicates (read-only, 2026-11-30). On a dirty disposable copy the migration refused and changed nothing |
| Behaviour when a duplicate is attempted | the second INSERT fails with a unique violation. The application (`emitEventOnce`) treats a duplicate-key failure as "another request already recorded it": returns false quietly (no alert, no reward); a unit test covers it (the route still answers 201 and no second event or reward is created) |
| Unrelated event types | unrestricted: tested that a second `account_created` row and two `kyc_approved` rows insert normally; the index predicate lists only the two types |
| Who emits these two types | only `routes/auth.ts` through `emitEventOnce` (searched `backend/src`; no other emitter, no script); an admin flow can never legitimately emit a second one |
| Interaction with the events table's protection | `trg_events_protect` (append-only, only status and processed_at updatable) is untouched; the index does not conflict with it; hash-chain columns unaffected |
| Rollback safety | `DROP INDEX IF EXISTS`; no data change; tested (the index disappears) |
| Concurrency | the experiment: two simultaneous look-then-insert sequences created 2 rows without the index; with the index the second insert is refused. A non-concurrent build takes a brief lock on a small append-only table (about 21,000 rows) |
| Lock-in risk | a customer legitimately needing a second completed event (for example after a future re-verification feature) would need the rule changed; today there is no such flow. Recorded |
| Test harness note | the success-path script's BEGIN/COMMIT stripping failed, so its outer transaction committed early on the DISPOSABLE copy (it deleted the deliberate test duplicates there); the assertions that matter (index built, duplicate refused, other types free, rollback removes the index) are in `kyc_stage2/event_migration_draft_test.txt`; nothing touched Chiuba-dev |

## 2. Dependency and order
The index is independent of the function in SQL. It depends on the atomic migration only for ordering and meaning: the application stops emitting the identity event outside a recorded decision once `apply_kyc_decision` is installed, and the refusal handling is in the same code. Recommended order: A-1 (function) and its checks first, then A-10 (index), then A-9 verification covers both. It must be listed in the consolidated inventory (done: `CHIUBA_KYC_STAGE2_MIGRATION_AND_INSTALLATION_INVENTORY.md`). The migration needs a fresh backup immediately before (BKP-2026-11-30-02 covers the same state if the history is still 255 rows with no function).

## 3. Conclusion
The safeguard is sound and minimal. It closes the only remaining duplicate path (crash-gap repair and any future caller using the lookup). Not installed; separate approval A-10; FI-026 stays IMPLEMENTED — NOT VERIFIED until installed and exercised through the real routes.
