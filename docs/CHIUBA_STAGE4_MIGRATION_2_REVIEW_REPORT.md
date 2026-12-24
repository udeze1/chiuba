# Migration 2 review: `20261118110000_treasury_event_model.sql` (2026-11-29)

**Review only. NOT approved, NOT executed.** No hosted write, rollback, probe or financial change occurred. Hosted access was read-only SELECTs; all behavioural tests ran on a disposable local clone. After the review the hosted state was re-captured and equals the baseline except for the three known Migration 1 changes (privileges, trigger list, history 250): no unexpected differences. Migrations 3, 4, 5, Session B and the 36-payout SQL were not run.

## 1. Hash verification
`bf17f2ce9222e6b198bb286eed20374c75b933e235735c8093af5111008ef92e`: matches. Rollback file `81db385c4373c97a53080366cebf777304243a7e34ff92cb00f7b622988a8dae`: matches. Migration 1 file `d13eaa3d…32aa4`: matches (used on the clone only).

## 2. Intended changes versus the actual hosted state (read today)
| Item | Hosted today |
|---|---|
| History | 250 rows (Migration 1 recorded); 20261118110000 not recorded |
| `liquidity_events` columns | 8 columns only (id, treasury_account_id, event_type, amount, reference_id, reference_type, status, created_at): **none of the 8 new columns exist** |
| Constraints | only primary key and the account foreign key |
| Indexes | primary key and `liquidity_events_once_per_reference` (OW-90, cutoff 2026-11-27 19:57:24, on (event_type, reference_id)) |
| Triggers | only `trg_liquidity_events_no_truncate` (Migration 1) |
| The four functions | none exist (`liquidity_event_sign`, `guard_liquidity_event_rows`, `treasury_float_derived`, `record_treasury_event`) |
| Data | 1,313 events, status all `recorded`; types: payout_disbursed 1,125, withdrawal_processed 109, utility_payment_processed 45, deposit_received 27, reversal_credit 7; 544 kB table |
| Dependencies present | `assert_whole_naira(numeric, text DEFAULT 'amount', boolean DEFAULT false)` exists, so the 2-argument call inside `record_treasury_event` is valid |

## 3. The nine review points
1. **Eight columns:** `currency text NOT NULL DEFAULT 'NGN'`, `provider text`, `provider_reference text`, `effective_at timestamptz`, `reverses_event_id uuid` (foreign key to the same table), `authorised_by uuid`, `evidence_reference text`, `idempotency_key text`; all nullable except `currency`. In PostgreSQL 17 a constant default is metadata-only (no table rewrite); existing rows read as 'NGN'. Confirmed on the clone.
2. **Four NOT VALID checks:** amount > 0; currency = 'NGN'; event type in a 15-value list; evidence (authorised_by, evidence_reference of at least 3 characters, and provider reference for provider charges) for opening balances, manual adjustments and provider charges. NOT VALID means they are enforced on every NEW or CHANGED row but never checked against existing rows and never validated. Existing data satisfies them anyway (all amounts positive; the five types in use are in the list; no evidence-requiring types exist). Every event type the application code can write (10 values) is inside the list.
3. **Unique indexes:** `idempotency_key` (non-null), one opening balance per account, one reversal per original event (`reverses_event_id` non-null), plus two date-cut indexes created from the install moment forward. `liquidity_events_once_per_reference` already exists, so its statement is skipped; `once_per_provider_reference` is new. No existing row can conflict: the key columns are new and NULL. The existing duplicate (a pair of `reversal_credit` events for one reference) is outside the cut-off and tolerated.
4. **Four functions:** `liquidity_event_sign` (pure mapping of event type to +1, −1 or 0; callers: none today; Migration 5 of the treasury sequence needs it); `guard_liquidity_event_rows` (trigger function, not callable by any API role); `treasury_float_derived` (read-only sum, service_role only; it equals the existing derived-float formula exactly: 263,255 = 263,255 on the clone); `record_treasury_event` (service_role only; **writes an event but does NOT move the treasury counter**; callers in source: none).
5. **Append-only triggers:** UPDATE and DELETE of any event are refused (error CG031); inserts are validated (reversal must name an existing event on the same account for the full amount and of a matching type; provider-charge reversal needs a link; opening balance needs an effective time not in the future and earlier than every existing event). Legitimate operations remain possible: appending events (the running writer `apply_treasury_event`, the outbox worker, the fallback insert), corrections as new events pointing at the original, reads. No source file and no installed function updates or deletes events (re-checked), so nothing legitimate is blocked.
6. **Dependencies:** none on Migration 1 in the SQL; Migration 1 already removed service_role's UPDATE and DELETE on events, so the trigger is a second layer. Migration 2 IS a prerequisite for the later `20261118110500` (it checks for `liquidity_event_sign`). It is independent of Migrations 3, 4, 5.
7. **Application compatibility:** yes. The installed `apply_treasury_event` (body hash identical to the clone after loading the hosted definition) inserts events without the new columns, detects `reverses_event_id` dynamically, works before and after, and still moves the counter itself while no projection trigger exists. The code's only event writers are that function and the older fallback insert (all event types allowed).
8. **Rollback:** the rollback file drops both triggers, the four functions, four indexes, four constraints and, only if no event has used the new columns, the eight columns; if events used them the columns are kept (evidence is never destroyed). It deliberately leaves the existing OW-90 index. Tested: on the clone the schema after rollback is identical to the schema before Migration 2, and event data was identical throughout. **Irreversible aspects:** after rollback the append-only protection is gone, and anything written into the new columns stays; the rollback also needs its own approval.
9. **Effects on existing data:** none. The migration neither reads nor rewrites existing events, balances, ledger entries or counters: on the clone the events fingerprint, counter and derived float were identical before and after the install, after all tests, and after the rollback. It takes a brief exclusive lock on a 544 kB table under a 5-second `lock_timeout` (if the lock cannot be had the file fails cleanly and changes nothing).

## 4. Test evidence (disposable only)
Clone `opfund_verify_m2_review` (from the protected template `opfund_verify_ow94b1`; 77 events, not the hosted 1,313; Migration 1's file applied first so the starting state equals hosted). Full log: `docs/evidence/money_movement_closure/stage4_session_a/m2_review_disposable_tests.txt`.
| Test | Result |
|---|---|
| Schema after install: 8 columns, 4 constraints all NOT VALID, 6 indexes, 3 triggers, 4 functions | as intended |
| Data fingerprint, counter and derived float before/after install | identical |
| Idempotent replay of `record_treasury_event` | PASS (same event, 1 row added) |
| Short key; fractional naira | refused |
| UPDATE / DELETE of an event | refused (CG031); service_role also refused by privilege (42501) |
| amount 0; unknown type; currency USD; manual adjustment without evidence | refused (23514) |
| Valid full reversal; second reversal; wrong amount; reversing a deposit | accepted / refused (23505) / refused (CG031) / refused (CG031) |
| Opening balance in the future; without evidence | refused (CG031) |
| `apply_treasury_event` with the HOSTED function body loaded: counter +500; replay does not double count; reversal with a link accepted | PASS |
| New-duplicate rules after the cut-off: same (type, reference); same (provider, provider reference, type); same idempotency key | refused (23505); the same provider reference under a different event type is accepted |
| Derived float, new function versus old formula | identical |
| Roles: anon and service_role cannot call the guard; anon cannot read the derived float | refused (42501) |
| Rollback file | schema identical to before install; data identical |
**An early test of mine (T9) used the wrong construction** (it compared a new row against rows outside the partial index) and reported a false failure; it was replaced by T9b, which tests the real rule. **Limit:** the clone's `apply_treasury_event` initially differed from the hosted one, so those two tests were re-run after loading the hosted definition (hash identical to the hosted baseline). The clone has 77 events; hosted data compatibility was established by read-only queries instead.

## 5. Risks and findings
| Ref | Finding | Severity | Handling |
|---|---|---|---|
| R-1 | `record_treasury_event` writes an event but **not the counter**; with no projection trigger installed a call would create counter drift. No source file calls it today | Medium if misused | Do not call it before the later projection migration; no caller exists. Recorded for Session B |
| R-2 | The running writers never pass a reversal link (`recordLiquidityEvent` passes `NULL`), so the one-reversal-per-event protection and the link checks do not engage for existing code; unlinked `reversal_credit` events are still accepted (tested) | Low (no regression) | Becomes effective only when a writer passes the link (Session B or later) |
| R-3 | NOT VALID checks are never validated; legacy rows are never re-checked | Low | By design |
| R-4 | The date-cut indexes do not constrain a new event whose reference matches an old pre-cutoff event; `apply_treasury_event` pre-checks that case in its own SELECT | Low | Existing behaviour |
| R-5 | Events become permanently append-only: any future correction of treasury history (including the accepted −15,500 float exception) can only be a new event | By design | Matches CLAUDE.md §14 |
| R-6 | Brief exclusive lock | Very low | 5 s timeout, clean failure |

## 6. Unresolved questions
1. The disposable clone `opfund_verify_m2_review` still exists (installed with Migration 2 plus test rows rolled back). Your rule requires explicit approval to drop it: **do you approve dropping exactly `opfund_verify_m2_review`?** Local PostgreSQL is stopped.
2. None technical. The three items R-1, R-2 and the later-migration dependency are Session B facts, not blockers here.

## 7. Technical recommendation
**APPROVE FOR FOUNDER REVIEW.** No revision is needed; no blocker found. This is a recommendation, not an approval.

A draft you may copy only if you decide to approve (nothing is authorised until you send it): "I approve executing `20261118110000_treasury_event_model.sql` with SHA-256 `bf17f2ce9222e6b198bb286eed20374c75b933e235735c8093af5111008ef92e` on Chiuba-dev project `pjvspgmciblnmmulkena` to make treasury liquidity events append-only evidence with an event-derived float; and, only after its verification passes, to record its migration-history row with `migration repair --status applied`."

## 8. Programme visibility
Pillar 1 (accurate balances): treasury evidence protection is partly installed (Migration 1); this migration would complete the event-model half; the counter projection and end-to-end proof remain Session B and a runtime. The other pillars are unchanged by this review.
