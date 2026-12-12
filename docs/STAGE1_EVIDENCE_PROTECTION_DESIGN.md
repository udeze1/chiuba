# Stage 1 — Protect the Evidence: design review (revision 2.1, 2026-10-30)

**Design only.** Nothing was implemented, migrated, written or recomputed. No database-backed tests, no live requests, no production or shared-environment changes; only read-only catalog and data queries on Chiuba-dev (`pjvspgmciblnmmulkena`). The SQL below is **a proposal, illustrative and unapplied**. Parent documents: `CHIUBA_CORE_INTELLIGENCE_ARCHITECTURE_AUDIT.md` (Stage 1 of §16), `CHIUBA_CORE_INTELLIGENCE_INTEGRITY_REVIEW.md`.

Labels: **[V]** verified in source or hosted catalog/data · **[PG]** documented PostgreSQL behaviour, **not tested in this review** · **[H]** hypothesis · **[R]** recommendation · **[U]** unknown · **[D]** founder decision. Chiuba-dev is mostly test data; data counts show how the code behaved, not how real customers behave.

## Revision log (what changed in revision 2)
1. **Timestamps (§3, new):** five clocks defined and separated (`due_at`, `grace_ends_at`, `payment_at_ledger` = authoritative payment time from the ledger, `recorded_at` = Chiuba's application-reported time, `occurred_at` = database event time); linkage and validation rules; measured disagreement between the application's `paid_at` and the ledger.
2. **Timeliness (§4, new):** exact derivation of early / on time / late / late-after-grace / missed / recovered / missed-while-payment-in-flight / unknown from preserved evidence; ambiguities found.
3. **Schedule history (§6):** old/new due and grace dates, `payout_collected_at`, rotation number, payout transaction reference added; renewal reset, swap, undo and reversal semantics specified.
4. **Emergency Fund evidence (§7, new):** the real obligation → claim → disbursement → debt → repayment chain, its weak points, and the minimal added events (debt and repayment triggers, references only).
5. **Concurrency and recovery (§8):** recovery-link rule corrected (links the latest *unlinked* miss anchor; composite foreign key keeps the link inside one obligation); explicit table of what PostgreSQL guarantees versus what still needs testing; one race found in existing code that the log will *record* (a miss written while a payment claim is in flight).
6. **`openCycle` upsert (§9, new):** call paths and reachability investigated; recommendation given.
7. **Corrections to earlier statements:** the original scheduled recipient of a promotion is stored in the `payout_requested` / `payout_completed` **events** (payload), **not** in payout transaction metadata as earlier documents said (the transaction metadata has neither that nor the cycle number). The "0 promotions recorded" check used the wrong location; the corrected check (events with the reassignment payload) is also 0. Earlier documents were annotated.
8. **Revision 2.1 (second-pass review, same day):** (a) one event per row change with a `changes` object and explicit ordering rules, replacing several events per statement (§5.1); (b) exact trigger conditions, because `UPDATE OF` fires on unchanged values (§5.2); (c) fail-closed analysis of every journey, a distinct `EV001` code, and a per-path failure policy (§8.6); (d) security specification verified against the catalog: `service_role` bypasses RLS, open EXECUTE, `pg_temp`, trigger modes (§10.1); (e) baselines as snapshots with `provenance` and an installation lock for a consistent cut (§5.3, §10.2); (f) missing constraints added (§5, §5.4, §13.3); (g) exact proving tests for every assumption (§11.1); (h) review record and verdict (§13).
9. **Revision 2.1, third pass (same day):** (a) trigger modes split: **capture triggers stay ORIGIN, protection triggers ALWAYS**, with restore/replication analysis (§10.3); (b) installation re-specified: lock, isolation, execution-path evidence and unproven points, tables read by the baseline, blocked writers, procedures P-A/P-B (§10.2); (c) failure-ledger semantics, divergence check and reconciliation events (§8.7), with schema additions `after`, `reconciled`, `divergence_noted`; (d) added tests I1-I7, R1-R7, F1-F10 (§11.2); (e) resolution record and answers on the four decisions (§13.5).
10. **Implementation (2026-10-30):** revision 2.1 implemented, tested and installed on Chiuba-dev only; see §14.
11. **Closure (2026-10-31):** monitoring, restore and replication verification, per-function fail-closed verification (M4), full contribution route tests and business-state error handling; see §15 (continuity ledger at §15.6). Stage 1 is not declared closed.
12. **Final closure phase (2026-10-31):** ambiguous money movements (the ledger decides; reconciliation job), R-052 closed, monitoring defect fixed (M5), R-053 database-function security found and a tested proposal prepared (not applied), backup / PITR status, real-PostgreSQL integration verification; see §16 and the continuity ledger in §17.
13. **Review phase (2026-10-31, read-only):** R-053 approval package, record-level reconciliation of the 55 pending movements, counter preview, ten-minute-rule review, backup blocker and accountability requirements; see §18.

---

## 1. Current-state findings

### 1.1 `group_cycle_contributions` (the obligation row) [V]
- Columns: `id, group_id, cycle_number, member_id, user_id, status, paid_at, transaction_id, created_at, updated_at, ef_coverage_claimed_at`. Unique `(group_id, cycle_number, member_id)`. Status check: `pending, paid_early, paid_on_time, paid_late, missed, recovered` (in use on Chiuba-dev: missed 3,111; paid_on_time 3,542; paid_early 103; pending 1,543; recovered 4; `paid_late` never). `updated_at` default `now()` but written by the application. Foreign keys to `groups`, `group_members`, `transactions`, `auth.users`.
- RLS enabled with **no policies**; owner `postgres`; default privileges grant **ALL including TRUNCATE to `anon`, `authenticated`, `service_role`** to every new `public` table. **No triggers.** One SQL function references it (`ops_group_summary`, a reader). Every writer is TypeScript through the service role.

### 1.2 Every writer and transition [V]
| Writer (file:line) | Operation | Transition / effect |
|---|---|---|
| `groupCycles.ts:170` `writeCycleRows`, reached by `openCycle` (`payoutEngine.ts:620`) and `openCycleOrThrow` (`routes/groups.ts:1173`, `groupMigration.ts:801`) | `upsert(rows, {onConflict: "group_id,cycle_number,member_id"})` | INSERT `pending`; **on conflict, supabase-js defaults to merge-duplicates: `DO UPDATE SET status='pending', user_id, group_id…` on the existing row** (§9) |
| `groupCycles.ts:188` `rollbackFailedActivation` | `DELETE … transaction_id IS NULL` | unpaid rows removed on a failed activation (refuses if any paid) |
| `groupCycles.ts:314` detection | `UPDATE status='missed' WHERE id AND status='pending'` | `pending → missed` (atomic claim). **It does not test `transaction_id IS NULL`** (§8.4 race) |
| `groupCycles.ts:294` detection repair | `UPDATE status=<timing>, paid_at=<claimTx.updated_at>` | `pending(with a success transaction) → paid_*` |
| `groupCycles.ts:302` detection | `UPDATE transaction_id=NULL WHERE transaction_id=<old>` | releases a stale claim |
| `routes/groups.ts:538` contribute | `UPDATE transaction_id=<new> WHERE transaction_id IS NULL AND status IN (pending, missed)` | claim (duplicate-payment referee) |
| `routes/groups.ts:438,580` contribute | `UPDATE transaction_id=NULL` | release after a failed attempt |
| `routes/groups.ts:614` contribute | `UPDATE status=<paid_early\|paid_on_time\|paid_late\|recovered>, paid_at=<app now>, transaction_id` by id only | `pending → paid_*`; `missed → recovered` (the miss is overwritten) |
| `payoutEngine.ts:297 / 369` | `UPDATE ef_coverage_claimed_at=<ts>` / `=NULL` | Emergency Fund coverage claim (WHERE `status='missed'` and unclaimed) and its release |
| `devEdition/simulation.ts:223` | `UPDATE status, paid_at, transaction_id` | Developer Edition only |

Legitimate transitions implied: `∅ → pending`; `pending → missed`; `pending → paid_*`; `missed → recovered`; claim/release of `transaction_id`; set/clear of `ef_coverage_claimed_at`; delete of unpaid rows on rollback.

### 1.3 Missed-contribution detection and recovery [V]
`runMissedContributionDetection` (`groupCycles.ts` 248-390), daily, before the payout engine: for each active group's **current** cycle past `grace_ends_at`, each `pending` row: a claimed success transaction → repair as paid; in flight → skip; failed or gone → release the claim, then atomically `status='missed'`, member counters (read-then-write), event `contribution_missed` (payload `{groupId, groupName, cycle}`, `aggregate_id = user`, no obligation id), health and behaviour triggers; removal after two consecutive misses. Recovery is `routes/groups.ts:614` writing `recovered` over `missed`.

### 1.4 What is preserved elsewhere [V]
| Fact | Preserved by | Link quality |
|---|---|---|
| A cycle was missed | `events` `contribution_missed` (393 vs 3,111 `missed` rows on Chiuba-dev; test data bypasses); lifetime counter | event ↔ obligation only by (user, group, cycle) in payload |
| Payment amount, time, ledger | `transactions` (mutable state) + `ledger_entries` (immutable) | strong via `transaction_id`; contribution transaction metadata carries `group_id`, `cycle`, `member_id` |
| Claim and release attempts | `transactions` rows (`failed`) | indirect |
| Emergency Fund coverage | `emergency_fund_disbursement` transaction + `group_emergency_fund_debts` + `…_repayments` | strong only through the debt row (§7) |
| **Original scheduled recipient before a promotion** | **events** `payout_requested` and `payout_completed` payload (`originalScheduledUserId`, `recipientReassignedReason`), only when a payout then runs; `group_members.payout_position` is deliberately not rewritten by the swap, so it still shows the original position until renewal clears it. **Not in transaction metadata.** None exist on Chiuba-dev | partial |
| Membership status changes | `group_member_status_history` (forward-only since Phase 2) | strong from install |
| Payout fact | transaction + ledger; `payout_completed` event (`transactionId`, `previousCycle`, `newCycle`, `recipientUserId`) | payout transaction metadata has **no cycle number**; only 225 of 1,186 payout transactions carry the deterministic key `group-payout-<group>-cycle-<n>` |

### 1.5 Facts that can be overwritten today [V]
1. The **missed** state (`missed → recovered`) and its time.
2. The claim `transaction_id` (released and re-set).
3. `paid_at`, which is the application's clock, not the ledger's (§3).
4. A cycle's **payout recipient and position** (`group_cycles`, swapped in place; no event is emitted at the swap).
5. `group_cycles.status` and the due/grace dates.
6. Member payout fields (`payout_collected`, `payout_collected_at`, `payout_amount`, `payout_position`) are **cleared at renewal** (`groupRenewal.ts` ~L153) and on activation rollback.
7. `ef_coverage_claimed_at` (set, cleared on a failed top-up); **the debt row's disbursement link, `original_amount` and note are overwritten by each reconcile pass** (§7).
8. Unpaid rows are deleted on failed activation; `group_cycles` rows too.
9. An existing row's status can be reset to `pending` by the upsert (§9).

### 1.6 Reference mechanisms [V]
- **Ledger:** `trg_prevent_ledger_mutation` BEFORE UPDATE OR DELETE, `prevent_ledger_mutation()` raises unconditionally, no role exception. Gap: **no TRUNCATE guard**; `service_role`, `authenticated`, `anon` hold TRUNCATE.
- **`group_member_status_history`** (Phase 2): AFTER INSERT OR UPDATE OF status trigger → SECURITY DEFINER `record_group_member_status()` (search_path pinned) inserts one row per change, no FKs; `trg_group_member_history_immutable` BEFORE UPDATE OR DELETE raises; RLS on, no policies. Same TRUNCATE gap and default privileges.
- **Intelligence history tables:** BEFORE UPDATE copy-prior-row triggers. `group_health_snapshots`: insert-only by convention.

---

## 2. Design principles [R]
1. **Capture by database trigger.** Every writer is TypeScript through PostgREST; a trigger records every change from any caller, in the same statement and transaction, with no change to frozen application code.
2. **Events record what changed and where the authoritative evidence lives; they do not copy money.**
3. **A recovery is its own event linked to the miss it recovers.**
4. **Record anomalies, do not hide them.** Validation problems are flagged in the event; enforcement is a separate later decision.
5. **Writes to the log are reserved to the trigger** (privileges revoked from the API roles).
6. **No backfill of existing records.** One explicit `baseline` event per existing obligation and cycle [D].
7. **Reported time is never presented as proven time.** Every event keeps the application-reported time next to the authoritative one so disagreement is visible.

---

## 3. Timestamp integrity [R, with V on current behaviour]

### 3.1 The clocks and what each proves
| Field | Meaning | Source | Authority |
|---|---|---|---|
| `due_at` | when the contribution is expected | `group_cycles.due_date`, copied at the time of the event | schedule (generated once at activation; changed in place only by the Developer Edition simulation) |
| `grace_ends_at` | end of the permitted grace period | `group_cycles.grace_ends_at`, copied at the time | schedule (due date + `GRACE_PERIOD_DAYS` = 3) |
| `payment_at_ledger` | **when the money actually moved** | `min(ledger_entries.created_at)` for the row's `transaction_id`; all entries of one transaction share one `clock_timestamp()` taken inside the ledger RPC (verified: 2 entries, 1 distinct `created_at`) | **authoritative** (immutable, hash-chained) |
| `tx_created_at` | when the payment attempt began | `transactions.created_at` (database default `now()` at insert) | database clock, but the row is mutable |
| `row_paid_at` | `paid_at` as written on the obligation row | the application: in the contribute route `new Date()` taken **before** the ledger call; in the detection repair `claimTx.updated_at` | **reported, not verified** |
| `recorded_at` | when Chiuba's application recorded the change | the row's `updated_at` as written by the application | **reported** (no trigger maintains it) |
| `occurred_at` | when the database wrote this evidence | `clock_timestamp()` inside the trigger | database time of *recording*, **not** the time of payment |
| `seq`, `db_txid` | ordering and grouping | identity sequence, `txid_current()` | ordering only (§8) |

**Rule: `occurred_at` is never used as the payment time.** The payment time is `payment_at_ledger`; `row_paid_at` and `recorded_at` are kept only so disagreement can be seen and reasoned about.

### 3.2 Measured disagreement [V, test data]
Across 2,363 paid obligations that have a ledger-backed transaction on Chiuba-dev, `paid_at − ledger time` has mean +2.5 s, minimum **−5.0 s** (application clock earlier than the ledger posting, as expected when the clock is read before the call) and maximum **+29.5 s**. So `paid_at` differs from the ledger by seconds, in both directions; it is adequate for display and wrong as proof. Also: **1,287 paid-status rows have no `transaction_id`** (test/simulated data), so their payment time cannot be verified at all; 0 paid rows point at a non-successful transaction; 0 have a transaction whose `group_id`/`cycle` metadata disagrees with the row.

### 3.3 How the timestamps are linked and validated (at `paid` / `recovered` events) [R]
The trigger resolves the evidence by reference and records the result, never rejecting the change (flags only; blocking is a separate decision [D]):
1. `transaction_id` present → `transactions` row found (`transaction_type='contribution'`, `status='success'`, `initiated_by = user_id`, `metadata.group_id`, `metadata.cycle`, `metadata.member_id` equal the obligation). Each failed check sets a flag in `detail.validation` (`tx_missing`, `tx_not_success`, `tx_wrong_type`, `tx_wrong_user`, `tx_mismatch`).
2. Ledger entries for the transaction (indexed on `transaction_id`) → `payment_at_ledger = min(created_at)`; none → `ledger_missing`.
3. Consistency: `payment_at_ledger ≤ occurred_at` (a payment cannot be recorded before it happened) and `payment_at_ledger ≥` the obligation's live `opened` event time (cannot pre-date the obligation; reported `n/a` for baseline-origin obligations, which have no opening event); skew `row_paid_at − payment_at_ledger` stored in `detail.skew_ms` and flagged beyond a threshold [D; Chiuba-dev shows −5 s to +29 s, so the threshold must be chosen from data, not guessed].
4. For `payment_claimed` events: `tx_created_at` is recorded so the start of the attempt is distinct from the posting.
5. Obligations with no `transaction_id` (legacy / simulated) produce `paid` events flagged `no_transaction`; Stage 2 must treat their timing as **unverified**.

Cost: one primary-key lookup and one indexed ledger lookup per payment event; payment events are one or two per member per cycle.

---

## 4. Contribution timeliness: how the evidence distinguishes each case [R]

### 4.1 What the application does today [V]
`classifyContributionTiming` (`groupCalendar.ts` L101): no due date → `paid_on_time` ("never invent a due date"); row already `missed` → `recovered`; `now < due` (instant comparison) → `paid_early`; same **Africa/Lagos calendar day** as the due date → `paid_on_time`; otherwise `paid_late`. Detection runs once a day after grace, so a payment made after grace but **before detection has run** is labelled `paid_late`, not `recovered`.

### 4.2 Derived classes from preserved evidence (computed by Stage 2, never trusted from the stored label)
Inputs: `due_at`, `grace_ends_at` (copied on each event), `payment_at_ledger`, the obligation's events.

| Derived class | Condition |
|---|---|
| **early** | `payment_at_ledger < due_at` |
| **on time** | `payment_at_ledger ≥ due_at` and same Africa/Lagos calendar day as `due_at` |
| **late within grace** | later Lagos day, `payment_at_ledger ≤ grace_ends_at`, no `missed` event before the payment |
| **late after grace, undetected** | `payment_at_ledger > grace_ends_at`, no `missed` event before the payment (the app calls this `paid_late`) |
| **missed (unrecovered)** | a `missed` event with no linked `recovered` event |
| **recovered** | a `recovered` event linked (`recovers_seq`) to a `missed` event; time-to-recovery = `payment_at_ledger − missed.occurred_at` (and `− grace_ends_at`) |
| **missed while a payment was in flight** | a `missed` event whose `transaction_id` is non-null (a claim existed when the miss was written; §8.4) |
| **unknown timing** | `due_at` null (group predates the schedule), or `payment_at_ledger` null (`no_transaction` / `ledger_missing`) |

The stored status becomes a cross-check: the derived class is compared with the label and disagreements are surfaced as data-quality flags.

### 4.3 Missing or ambiguous source fields found [V]
1. `paid_at` clock differs by path (application clock before the ledger vs `claimTx.updated_at`) and is not the ledger time (resolved by `payment_at_ledger`).
2. `paid_late` conflates "within grace" and "after grace but not yet detected" (resolved by the timestamps).
3. `recovered` is assigned by "was already `missed`", i.e. by the *detection job's timing*, so the same lateness can be labelled `paid_late` or `recovered` depending on whether the daily job ran first (resolved by deriving from events and timestamps).
4. Legacy groups without a schedule row are labelled on time by default (unknown in the evidence).
5. The expected amount is not on the obligation row; it is the group's `contribution_amount`. **[U]** whether that can change after activation (not established in this review); if it can, an `opened` event should snapshot it once (this would be the only money figure copied, justified because the source can change). The actual amount paid is reached through the transaction.
6. Time zone: all calendar-day tests use Africa/Lagos; the derivation must use `AT TIME ZONE 'Africa/Lagos'` consistently.
7. The obligation's *opening* time is recorded by the `opened` event (`occurred_at`), allowing "how early" measures; it is a recording time, not a promise to the member.

---

## 5. `group_obligation_events` — schema (revision 2.1) [R]

Corrections from the second-pass review are folded in: one event per trigger invocation (no artificial intra-statement order, §5.1), a `provenance` column so baselines cannot pass for history (§5.3), exact trigger conditions (§5.2), and the missing integrity constraints (§5.4).

```sql
CREATE TABLE public.group_obligation_events (
  seq             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  obligation_id   uuid        NOT NULL,   -- group_cycle_contributions.id; NO foreign key (must outlive deletion)
  group_id        uuid        NOT NULL,
  cycle_number    integer     NOT NULL,
  member_id       uuid        NOT NULL,
  user_id         uuid        NOT NULL,
  event_type      text        NOT NULL CHECK (event_type IN
                    ('baseline','opened','payment_claimed','claim_released','paid','missed','recovered',
                     'ef_coverage_claimed','ef_coverage_released',
                     'ef_debt_opened','ef_debt_link_changed','ef_debt_status_changed','ef_repayment_recorded',
                     'anomalous_transition','divergence_noted','deleted')),
  provenance      text        NOT NULL DEFAULT 'live' CHECK (provenance IN ('live','baseline','reconciled')),
  from_status     text,
  to_status       text,
  changes         jsonb       NOT NULL,   -- EVERY tracked column that changed in this row change: {"status":{"old":..,"new":..},"transaction_id":{..}}
  after           jsonb       NOT NULL,   -- the tracked columns AFTER the change (lets the divergence check compare a source row with its latest event directly)
  transaction_id  uuid,                   -- as on the row after the change (no FK)
  due_at          timestamptz,            -- schedule clocks copied at the time
  grace_ends_at   timestamptz,
  payment_at_ledger timestamptz,          -- authoritative payment time (ledger); NULL when unresolved
  tx_created_at   timestamptz,
  row_paid_at     timestamptz,            -- reported
  recorded_at     timestamptz,            -- reported (row updated_at)
  occurred_at     timestamptz NOT NULL DEFAULT clock_timestamp(),   -- when the database wrote this evidence
  statement_at    timestamptz NOT NULL DEFAULT statement_timestamp(), -- identical for every row written by one statement
  db_txid         bigint      NOT NULL DEFAULT txid_current(),
  recovers_seq    bigint,
  ef_debt_id      uuid,
  ef_disbursement_transaction_id uuid,
  ef_repayment_transaction_id    uuid,
  ef_original_amount numeric,
  detail          jsonb       NOT NULL DEFAULT '{}',
  UNIQUE (seq, obligation_id),
  FOREIGN KEY (recovers_seq, obligation_id) REFERENCES public.group_obligation_events (seq, obligation_id),
  CHECK (recovers_seq IS NULL OR event_type = 'recovered'),
  CHECK ((event_type IN ('ef_debt_opened','ef_debt_link_changed','ef_debt_status_changed','ef_repayment_recorded')) = (ef_debt_id IS NOT NULL)),
  CHECK ((event_type = 'ef_repayment_recorded') = (ef_repayment_transaction_id IS NOT NULL)),
  CHECK (ef_original_amount IS NULL OR event_type IN ('ef_debt_opened','ef_debt_link_changed')),
  CHECK ((event_type = 'baseline') = (provenance = 'baseline')),
  CHECK ((event_type = 'divergence_noted') = (provenance = 'reconciled')),
  CHECK (provenance <> 'baseline' OR (from_status IS NULL AND recovers_seq IS NULL))
);
CREATE UNIQUE INDEX uq_goe_one_recovery_per_miss ON public.group_obligation_events (recovers_seq) WHERE event_type = 'recovered' AND recovers_seq IS NOT NULL;
CREATE INDEX idx_goe_obligation  ON public.group_obligation_events (obligation_id, seq);
CREATE INDEX idx_goe_user_time   ON public.group_obligation_events (user_id, occurred_at);
CREATE INDEX idx_goe_group_cycle ON public.group_obligation_events (group_id, cycle_number);
```

### 5.1 One event per trigger invocation (replaces "several events per statement") [R]
**Problem found [V by design analysis]:** the earlier draft wrote several events from one `UPDATE` (a status event, then a claim event, then an Emergency Fund event). Their `seq` order is the trigger's code order, not a real-world order: a single statement changes all those columns at the same instant. A consumer reading `seq` as time would conclude "the claim happened before the payment". Real writers do change several tracked columns at once (the Developer Edition simulation sets `status`, `paid_at` and `transaction_id` in one statement; the detection repair sets `status` and `paid_at`; the contribute route's final update re-sends an unchanged `transaction_id`).

**Rule:** each row change writes **exactly one** event. Its `event_type` is the highest-priority aspect that changed, in this order: `anomalous_transition` > `recovered` > `paid` > `missed` > `payment_claimed` / `claim_released` > `ef_coverage_claimed` / `ef_coverage_released`; every tracked column that changed is listed in `changes`, so nothing is lost and nothing is ordered artificially. A statement that claims *and* pays at once yields one `paid` event whose `changes` includes `transaction_id: null → X`; Stage 2 reads the claim time as "not later than the payment".

**Ordering rules for Stage 2 (to be written into its specification):**
1. Events of one obligation are ordered by `seq` (§8.3). Two events with the same `db_txid` and `statement_at` are **simultaneous** for any purpose of interpretation.
2. Events of **different obligations** written by one statement (a batch upsert) share `statement_at`/`db_txid`; their relative `seq` is arbitrary and must never be read as order.
3. Events in different tables are linked by references (`transaction_id`, `ef_*`, `obligation_id`), never by `seq` or by closeness in time. The payout bookkeeping, for example, is several HTTP requests issued together (separate transactions); their order is arrival order, not causality.
4. `occurred_at` records when the evidence was written, not when the real event happened (§3).

Classification of a change (inputs OLD, NEW):

| Observed change | Primary `event_type` |
|---|---|
| INSERT | `opened` |
| identity column changed (`group_id`, `cycle_number`, `member_id`, `user_id`) | `anomalous_transition` |
| `status` pending → `missed` | `missed` (`transaction_id` copied; `detail.claim_in_flight = true` when `NEW.transaction_id IS NOT NULL`) |
| `status` pending → `paid_*` | `paid` (+ validation of §3.3) |
| `status` missed → `recovered` or `paid_*` | `recovered`, `recovers_seq` = latest **unlinked miss anchor** (§8.2) (+ validation) |
| any other `status` change (→ `pending`, paid → anything, paid → `missed`) | `anomalous_transition`; a change **into** `missed` still creates a miss anchor (`to_status = 'missed'`) |
| `paid_at` changed with no status change | `anomalous_transition` |
| `transaction_id` NULL → value / value → NULL (no status change) | `payment_claimed` / `claim_released` (+ `tx_created_at`) |
| `transaction_id` value → another value | `anomalous_transition` |
| `ef_coverage_claimed_at` NULL → value / value → NULL (alone) | `ef_coverage_claimed` / `ef_coverage_released` |
| DELETE | `deleted` |

### 5.2 Exact trigger conditions (no false events) [PG + R]
**PostgreSQL fact [PG, to be tested]:** a column-specific trigger (`UPDATE OF col`) fires whenever that column is a *target of the SET list*, **even when the new value equals the old one**. `INSERT … ON CONFLICT DO UPDATE` (the PostgREST upsert) names every payload column as a target, and several real writers re-send unchanged values (the contribute route re-sends `transaction_id`; `writeCycleRows` re-sends `user_id`, `group_id`, `status`; the debt reconcile re-sends `disbursement_transaction_id`, `original_amount`, `reconciliation_note` on **every payout attempt**). So `UPDATE OF` alone would produce false events; the comparison must be explicit. Use a separate trigger per operation (a `WHEN` clause may reference `OLD` only for UPDATE/DELETE) and gate UPDATE with `IS DISTINCT FROM` (NULL-safe; jsonb compares by value, key order irrelevant):

```sql
-- obligations
CREATE TRIGGER trg_goe_insert AFTER INSERT ON public.group_cycle_contributions
  FOR EACH ROW EXECUTE FUNCTION public.goe_capture();
CREATE TRIGGER trg_goe_update AFTER UPDATE ON public.group_cycle_contributions
  FOR EACH ROW WHEN (
       OLD.status                IS DISTINCT FROM NEW.status
    OR OLD.transaction_id        IS DISTINCT FROM NEW.transaction_id
    OR OLD.paid_at               IS DISTINCT FROM NEW.paid_at
    OR OLD.ef_coverage_claimed_at IS DISTINCT FROM NEW.ef_coverage_claimed_at
    OR OLD.group_id IS DISTINCT FROM NEW.group_id OR OLD.cycle_number IS DISTINCT FROM NEW.cycle_number
    OR OLD.member_id IS DISTINCT FROM NEW.member_id OR OLD.user_id IS DISTINCT FROM NEW.user_id)
  EXECUTE FUNCTION public.goe_capture();
CREATE TRIGGER trg_goe_delete AFTER DELETE ON public.group_cycle_contributions
  FOR EACH ROW EXECUTE FUNCTION public.goe_capture();   -- `updated_at` is deliberately excluded everywhere
```
Same pattern for the other tables (comparisons are the complete list of tracked columns):
- `group_cycles` UPDATE: `payout_recipient_user_id`, `payout_position`, `status`, `due_date`, `grace_ends_at`, `migration_checkpoint_id`.
- `group_members` UPDATE (payout fields only; declared `AFTER UPDATE OF payout_position, payout_collected, payout_collected_at, payout_amount` so ordinary counter updates are never even evaluated, **and** gated by `WHEN` on those four columns): other writers set these to unchanged values (the renewal undo restores values; activation rollback clears already-null fields).
- `group_emergency_fund_debts` UPDATE: `disbursement_transaction_id`, `original_amount`, `status`, `reconciliation_note`, `group_cycle_contribution_id`. A reconcile that writes identical values must produce **no** event.
- `group_emergency_fund_debt_repayments`: AFTER INSERT only.
- Function-side defence: `goe_capture()` recomputes the `changes` object and **returns without writing when it is empty**, so a mistaken trigger definition cannot create false events.
- The log's own insert cannot re-enter these triggers (no tracked table is written by it).

### 5.3 Baselines: they are a snapshot, never a reconstruction [R]
`provenance = 'baseline'` / `event_type = 'baseline'` mark the state found **at installation**. Rules, to be part of Stage 2's specification and enforced where possible by the constraints above (`from_status IS NULL`, no link on a baseline):
1. A baseline's `occurred_at` is the installation time and says nothing about when the status was reached. `missed` baseline = "missed **at or before** installation, time unknown"; `recovered` baseline = "recovered at or before installation; whether and when it was missed is unknown"; `paid_*` baseline = "paid at or before installation"; `pending` = "open at installation".
2. For baselines the trigger may still record **authoritative current facts** it can look up now: `payment_at_ledger` from the ledger and `due_at`/`grace_ends_at` from the schedule. These are real evidence, but the status *transition* time stays unknown (`detail.transition_time = 'unknown'`, `detail.source = 'installation_snapshot'`).
3. **Absence of live events before installation is never evidence of absence of misses, lateness or recovery.** An obligation whose first event is a baseline is `evidence_completeness = 'partial'`; one whose first event is a live `opened` is `'complete'`. Stage 2 must carry that flag into every score and eligibility use and treat partial history as *unproven*, not clean. A baseline `missed` is a valid miss anchor for later recovery links, with the same "time unknown" caveat.
4. Supplementary pre-installation hints exist in the `contribution_missed` events (matchable by user, group, cycle) and in debt rows; they may be used for investigation but are not written into the log as history.
5. Installation is recorded once per log (`detail` on the first baseline batch carries `installation_id`, `installed_at`, row counts) so the cut-over moment is explicit.

### 5.4 Constraint review (what was missing or contradictory) [V on the draft]
Added above: the self-referential composite foreign key `(recovers_seq, obligation_id)` needs `UNIQUE (seq, obligation_id)` (present); `recovers_seq` only on `recovered` events; EF columns required exactly for the EF event types (debt/repayment/obligation columns are `NOT NULL` in the source tables, verified: `group_cycle_contribution_id`, `member_id`, `user_id`, `group_id`, `cycle_number`, `disbursement_transaction_id` on debts; `debt_id`, `transaction_id`, `amount` on repayments, so the NOT NULL columns of the log can always be filled); `provenance` consistency; `changes` NOT NULL. Not enforceable by constraint and therefore left to the single writer plus tests: that the referenced event of a recovery link is a miss anchor, and that `changes` is internally consistent with `from/to_status`. The contradiction "validation requires an `opened` event" is resolved: baseline-origin obligations have none, so that check reports `n/a`, not a failure.

## 6. `group_schedule_events` — revised schema (schedule and payout-position history) [R]

```sql
CREATE TABLE public.group_schedule_events (
  seq            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity         text NOT NULL CHECK (entity IN ('cycle','member')),
  entity_id      uuid NOT NULL,                 -- group_cycles.id or group_members.id (no FK)
  group_id       uuid NOT NULL,
  cycle_number   integer,                       -- cycles
  user_id        uuid,                          -- members
  rotation_number integer,                      -- latest group_rotations.rotation_number at the time (null if none)
  event_type     text NOT NULL CHECK (event_type IN
                   ('baseline','scheduled','recipient_changed','cycle_status_changed','cycle_dates_changed','cycle_deleted',
                    'position_assigned','position_cleared','payout_recorded','payout_flags_cleared')),
  -- previous and new payout recipient / position (cycles)
  old_recipient_user_id uuid, new_recipient_user_id uuid,
  old_payout_position integer, new_payout_position integer,
  -- previous and new cycle dates (cycles)
  old_due_date timestamptz, new_due_date timestamptz,
  old_grace_ends_at timestamptz, new_grace_ends_at timestamptz,
  old_status text, new_status text,             -- cycle status or nothing for members
  -- member payout fields (members)
  old_payout_collected boolean, new_payout_collected boolean,
  old_payout_collected_at timestamptz, new_payout_collected_at timestamptz,
  old_payout_amount bigint, new_payout_amount bigint,   -- reported cache; the authoritative amount is the payout transaction
  payout_transaction_id uuid,                   -- resolved only where deterministic (see below); otherwise NULL
  recorded_at timestamptz,                      -- the row's updated_at as reported
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  db_txid bigint NOT NULL DEFAULT txid_current(),
  provenance text NOT NULL DEFAULT 'live' CHECK (provenance IN ('live','baseline')),
  changes jsonb NOT NULL,                       -- every tracked column that changed in this row change (old/new)
  statement_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  detail jsonb NOT NULL DEFAULT '{}',
  CHECK ((entity = 'cycle') = (event_type IN ('scheduled','recipient_changed','cycle_status_changed','cycle_dates_changed','cycle_deleted')) OR event_type = 'baseline'),
  CHECK ((event_type = 'baseline') = (provenance = 'baseline'))
);
```
(Revision 2.1: see §13.3 for the renewal `rotation_number` semantics and the one-event-per-change rule.)
Triggers: `group_cycles` AFTER INSERT/UPDATE/DELETE → `scheduled` (all planned cycles with recipient, position, dates), `recipient_changed` (recipient or position changed), `cycle_dates_changed`, `cycle_status_changed` (e.g. `collecting → completed`), `cycle_deleted`; `group_members` AFTER UPDATE OF `payout_position, payout_collected, payout_collected_at, payout_amount` → `position_assigned`, `position_cleared`, `payout_recorded`, `payout_flags_cleared`.

How each requirement is preserved:
- **Previous and new recipients/positions:** every change carries both; a promotion swap is two row updates (the code applies, and on failure undoes, each separately), so the log shows `recipient_changed` on cycle A (X→Y) and cycle B (Y→X) and the reverse pair for an undo. Failed and undone swaps therefore appear as they happened.
- **Previous and new due/grace dates:** carried in the `old_/new_` fields for `cycle_dates_changed` (today only the Developer Edition simulation changes them; the field is there so any future or manual change is not silent).
- **Payout completion timestamps:** `payout_recorded` stores `old/new_payout_collected_at` (the application-reported value) and `payout_amount`, and `cycle_status_changed` to `completed` is stored with `recorded_at`. The **authoritative payout time is the ledger** of the payout transaction. `payout_transaction_id` is resolved only where it is deterministic and indexed: for `cycle_status_changed → completed` the trigger looks up `transactions.idempotency_key = 'group-payout-<group>-cycle-<n>'` (unique index; present for 225 of 1,186 payouts on Chiuba-dev because older payouts used other keys). For member payout events the trigger does **not** search `transactions.metadata` (unindexed, would scan a growing table); the link is left to a read-time join through the `payout_completed` event (`transactionId`, `recipientUserId`, `previousCycle`) and flagged `detail.payout_tx = 'deferred'`. Reason: the `group_cycles` update runs *before* the `payout_completed` event is written, so the event cannot be used inside the trigger.
- **Schedule changes and reversals:** all recorded; **a payout itself cannot be reversed by any supported tool** (admin reversal rejects it), so there is no reversal event to design; if a compensating-payout tool is later built it will appear as new transaction + schedule events, never as an edit.
- **Renewal resets:** `payout_flags_cleared` stores the cleared `payout_collected`, `payout_collected_at`, `payout_amount` and `payout_position` and the `rotation_number` in force, so the finished rotation's per-member payout state stays reconstructable even after the member row is reset; new rotation cycles are new rows (`scheduled`) with continuing cycle numbers.

---

## 7. Emergency Fund evidence chain [V on current behaviour, R on additions]

### 7.1 How the pieces actually link today
1. **Original missed obligation** = `group_cycle_contributions` row (`status='missed'`).
2. **Coverage claim:** during a payout attempt for the cycle, the payout engine marks each missed, unclaimed obligation `ef_coverage_claimed_at = <ts>` (`payoutEngine.ts:297`) *before* any money moves; on a failed top-up it clears the claim (`:369`). The claim does **not** record a transaction id (none exists yet).
3. **Disbursement transaction:** one `emergency_fund_disbursement` transaction per top-up (EF account → pool), created *after* the claim, with metadata `{group_id, group_name, cycle, reason}`; **it carries no obligation ids**. One disbursement can cover several missed members, and a cycle can have more than one disbursement.
4. **Debt record:** `reconcileEmergencyFundDebtsForCycle` runs on every payout attempt for the cycle; from the ledger-proven disbursements it creates/refreshes one `group_emergency_fund_debts` row **for every `missed` obligation of the cycle** (unique on `group_cycle_contribution_id`, FK to the obligation), with `disbursement_transaction_id` = the **first** backed disbursement, `original_amount` = the contribution amount, and `reconciliation_note` listing all disbursement ids, `sumToppedUp`, `sumExpectedDebt`, `varianceAmount`. On each later reconcile these fields are **overwritten** (upsert), while `status/repaid_amount/remaining_amount/repaid_at` are left alone.
5. **Repayments:** `group_emergency_fund_debt_repayments` rows (`debt_id`, `transaction_id`, `amount`, `repayment_type` = `payout_deduction` or `voluntary`; unique on `(transaction_id, debt_id)`), each backed by a transaction and ledger entries. 212 payout-deduction and 261 voluntary rows on Chiuba-dev (test data).
6. **Outstanding exposure at a time T** = debt `original_amount` − the sum of the ledger-backed repayments up to T; the debt row's `repaid_amount/remaining_amount/status` are caches.

### 7.2 Weak points found [V]
- **Claim ≠ debt.** The claim flag is set only for the obligations claimed by that call; the debt is created for *all* missed obligations in the cycle. The claim is therefore not proof that an obligation was actually covered; the debt row (with a ledger-proven disbursement) is.
- The obligation → disbursement link exists **only through the debt row**, and its `disbursement_transaction_id` and note are overwritten by later reconciles; the first value is lost.
- The debt table has **no history/immutability trigger**; repayment rows are additive but not protected either; the service role can edit both.
- `reconciliation_note.varianceAmount` records mismatches between the pool top-up and the missed total; it is overwritten with the rest.

### 7.3 Minimal additions (references, not money) [R]
Two small triggers feeding the **same** `group_obligation_events` log (keyed by `obligation_id = debt.group_cycle_contribution_id`, which the debt already carries, so no new lookup is needed):
- `group_emergency_fund_debts` AFTER INSERT / UPDATE OF `disbursement_transaction_id, original_amount, status, reconciliation_note` → `ef_debt_opened` (debt id, disbursement transaction id, `ef_original_amount`), `ef_debt_link_changed` (old/new disbursement id and amount in `detail`), `ef_debt_status_changed` (old/new status). `ef_original_amount` is the only copied figure and only because the source is overwritten.
- `group_emergency_fund_debt_repayments` AFTER INSERT → `ef_repayment_recorded` (debt id, `ef_repayment_transaction_id`, `repayment_type` in `detail`); **no amount**: it is read from the transaction/ledger by reference.

Result: the chain obligation → claim (`ef_coverage_claimed`) → debt (`ef_debt_opened`, naming the disbursement transaction) → each repayment (`ef_repayment_recorded`, naming its transaction) is in one ordered per-obligation history; exposure at any time is computed from references. If a debt is opened for an obligation whose claim was never recorded (the claim≠debt case), the history shows it plainly. Optional (separate decision): append-only guard on the repayments table.

---

## 8. Concurrency, ordering and recovery guarantees

### 8.1 What PostgreSQL guarantees and what remains to be tested
| Guarantee | Basis | Status |
|---|---|---|
| A row's `UPDATE` takes a row lock held to the end of the transaction; a concurrent `UPDATE` of that row waits | [PG] row-level locking | supported by PostgreSQL |
| In READ COMMITTED, after waiting, the second `UPDATE` re-checks its WHERE clause against the newest committed row version; if it no longer matches it changes nothing | [PG] Read Committed / EvalPlanQual | supported; **test** that the AFTER ROW trigger then sees the correct `OLD` and fires (or does not fire) accordingly |
| An AFTER ROW trigger runs inside the same statement/transaction; if the trigger raises, the whole statement (all rows of a batch upsert) rolls back; if the transaction rolls back, the trigger's inserts vanish | [PG] trigger and transaction semantics | supported |
| `nextval` is non-transactional, never reused after rollback, and later calls return larger values; identity values for a trigger insert are therefore ordered by the time of the insert | [PG] sequences | supported (gaps are normal) |
| Because the insert happens while the obligation row lock is held, two transactions that both change one obligation insert in lock order, so **per-obligation `seq` order equals commit order** | follows from the two rows above | supported by reasoning; **test with two sessions** |
| A unique index is enforced across concurrent transactions (the second inserter waits, then fails with 23505) | [PG] | supported |
| `INSERT … ON CONFLICT DO UPDATE` fires AFTER INSERT only for rows actually inserted and AFTER UPDATE (with the real `OLD`) for conflicting rows | [PG] | supported; **test** |
| A VOLATILE trigger function's queries use a fresh snapshot per statement in READ COMMITTED, so the "latest miss" lookup sees events committed by transactions that finished before this one obtained the row lock | [PG] | supported; **test** |
| Global ordering across *different* obligations | not provided | **not guaranteed**; Stage 2 must not infer cross-obligation order from `seq`; use `occurred_at` with that caveat |
| Application statements run in READ COMMITTED, one statement per PostgREST request, autocommit | Supabase/PostgREST defaults | **[U] assumption to test** (SERIALIZABLE would change failure modes) |
| `current_setting('role')` inside a SECURITY DEFINER trigger reports the request role | | **[U]** informational field only; test |

### 8.2 Recovery-link logic, corrected
Earlier text linked a recovery to "the latest `missed` event". Corrected rule:
- A **miss anchor** is any event of this obligation whose `to_status = 'missed'` (a `missed` event, a `baseline` event of an already-missed row, or an `anomalous_transition` into `missed`).
- A `recovered` event links to the **latest anchor not yet linked** by any `recovered` event (`NOT EXISTS (… recovers_seq = anchor.seq)`). If none exists (data before installation without a baseline, or bad data) it links nothing and sets `detail.no_unrecovered_miss = true`.
- **Database-level guarantees:** the partial unique index on `recovers_seq` means one miss can be recovered by at most one event, even if the application logic were wrong; the composite foreign key `(recovers_seq, obligation_id)` means a link cannot point at another obligation's miss. That the referenced event really *is* a miss anchor is guaranteed by the single writer (the trigger function, since API roles lose INSERT) and covered by tests, not by a constraint [R; a trigger-level validation could be added].
- **Why a second recovery of one miss cannot occur:** the link lookup runs while this transaction holds the obligation's row lock, so any competing recovery of the same obligation is either already committed (and its link visible, so this one finds no unlinked anchor and does not link) or waits behind this one. The unique index is the backstop; a violation would abort the original statement (fail-closed), which is the correct outcome for an impossible state.
- A sequence `missed → recovered → (bug) missed → recovered` yields two anchors and two links, in order, each recovery tied to its own miss.

### 8.3 Event ordering (revision 2.1)
Per obligation, `seq` order equals the order in which the changes committed (§8.1). **One row change writes one event** (§5.1), so there is no intra-statement insertion order to misread; the tracked columns that changed together are listed in `changes`. Rows written by one statement share `statement_at` and `db_txid` and are simultaneous. `occurred_at` (server clock) is informational: it can in principle move backwards if the server clock is adjusted, so **ordering uses `seq`, never `occurred_at`**, and only within one obligation. Cross-obligation and cross-table ordering must come from references, not from `seq` (§5.1 rules 2-3).

### 8.4 A race in the existing code that the log will record (not fix) [V pattern, H occurrence]
The detection job reads a `pending` row, then claims `status='missed' WHERE id AND status='pending'`. The contribute route claims `transaction_id` on the same row (status stays `pending`). If the payment claim commits between the detection job's read and its update, the detection update still matches (`status` is still `pending`), so the row becomes `missed` **while a payment is in flight** (its `transaction_id` already set). The payment then completes and writes `recovered`. The history would read `opened → payment_claimed → missed(claim_in_flight) → recovered`, which is the truth and flags the miss as spurious; today the member is counted as having missed. The log records it; correcting it (adding `transaction_id IS NULL` to the detection claim) is an application change under the freeze [D]. Stage 2 must treat `claim_in_flight` misses as a separate class.

### 8.5 Failed and rolled-back operations: what the history shows
| Situation | History left |
|---|---|
| Ledger step fails after the claim; app releases the claim | `payment_claimed`, `claim_released` (both committed; the transaction row shows `failed`) |
| Process crashes after the claim, no release | `payment_claimed` stays; later the detection job inspects the claimed transaction and either records `paid` (repair), or releases (`claim_released`) then `missed` |
| A single statement fails or rolls back (including a batch upsert) | no events for that statement |
| The trigger itself fails | depends on the path and the failure policy: see §8.6 (it is **not** uniformly a visible error) |
| Two concurrent claims | one `payment_claimed`; the loser's WHERE no longer matches, it updates nothing and logs nothing |
| Detection run twice | the second claim matches zero rows, no event |
| Upsert re-run over an existing row | `anomalous_transition` (status reset), never silent |

---

### 8.6 Fail-closed behaviour: every journey that touches an evidence trigger (second-pass review) [V code; R recommendation]

Two verified facts shape the answer: (1) **supabase-js returns `{ data, error }` and does not throw**, and many callers ignore `error`; (2) the capture triggers would run inside statements issued by exactly those callers. "Fail-closed" therefore does not always mean "the user is told": on callers that ignore errors it means **the bookkeeping statement is silently skipped**.

| # | Journey and statement | Caller checks the error? | What happens if the evidence trigger fails | Money | Visible to the user | Self-heals? |
|---|---|---|---|---|---|---|
| J1 | Contribute, claim (`routes/groups.ts:538`) | yes, but treats **any** error as a duplicate | new transaction marked `failed`; **HTTP 409 "You've already contributed… this second payment was not taken"** (`alreadyContributed:true`); **the error is not logged** | not moved | a misleading duplicate-payment message, identical to a true duplicate; every contribution fails while the fault lasts | no |
| J2 | Contribute, claim release after a failed ledger step (`:580`, `:438`) | no | claim stays set | not moved | later attempts get 409 "already being processed" | no, until fixed (the detection release also fails) |
| J3 | Contribute, final status write (`:614`, inside `Promise.all`) | no | transaction `success`, counters updated (other statements) but the obligation row stays `pending` with its claim; member sees **201 success** | moved | none | yes: detection repair retries daily (`groupCycles.ts:294`) |
| J4 | Missed detection claim (`groupCycles.ts:314`) | yes, read as "another worker claimed it" | skipped silently: no counter, no event, no miss | none | the EF coverage claim finds no `missed` rows, so a pool shortfall is not covered and the payout may show "not yet payable" | yes, next day |
| J5 | Detection repair / stale-claim release (`:294`, `:302`) | no | row stays as is | none | none | yes |
| J6 | Payout, Emergency Fund claim (`payoutEngine.ts:297`) | partly (skips on no rows) | no coverage this attempt; payout "not yet payable" if the pool is short; after 24 h the recipient gets a **"payout delayed" notification** | none | customer notification | yes |
| J7 | Payout bookkeeping: member payout flags and `group_cycles` → `completed` (`payoutEngine.ts` ~L596-606, `Promise.all`) | no | transaction `success`, other writes succeed, **flags/status silently not written**; the stuck-payout resume retries after its 5-minute lease without paying again; `rotationEvidence.ts` L43 reads `group_cycles` status, so **rotation completion can be blocked silently** | moved | recipient is paid; cycle stays `collecting` | yes, after the fix, via resume |
| J8 | After-payout `openCycle` (`payoutEngine.ts:620`) | no, deliberately swallowed | next cycle's obligation rows are not created; the contribute route then has no row to claim, so only the idempotency key guards duplicates and timing defaults to on time | none | none | **no** (not retried) |
| J9 | Promotion swap (`payoutEngine.ts:868-875`) | yes (throws, undoes) | "Slot swap failed and was undone"; that group's payout is skipped this run | none | recipient waits; repeats daily | yes |
| J10 | Payout with debt deduction and voluntary repayment (SQL RPCs; triggers on `group_emergency_fund_debts` / `…_repayments` run **inside** the atomic function) | yes | the whole RPC rolls back (money and debt rows together); the payout attempt is reported `payout_failed` → event and **a "payout failed" notification to the recipient** | consistent | customer-visible failure/delay caused by the evidence system | yes |
| J11 | EF debt reconcile upsert (`emergencyFundDebt.ts`) | yes (logs, continues) | debt row not created/refreshed this attempt | none | none | yes, next attempt |
| J12 | Activation and migration activation (schedule insert, positions, `openCycleOrThrow`) | yes (throws) | rollback, then **500 `ACTIVATION_FAILED` "Activation failed and nothing was started… try again"**; `rollbackFailedActivation`'s deletes are unchecked and would themselves write `deleted` events and could fail, leaving residue | none | generic message | retry |
| J13 | Renewal (clears member payout fields, inserts cycles) | yes | undo path; the undo also writes events and can fail ("could not fully undo", logged) | none | renewal error | retry |
| J14 | Developer Edition simulation | n/a | dev only | | | |

Not affected (they write none of the tracked columns): sign-in, wallet, transfers, withdrawals, bills, airtime, joining, leaving, removal, invitations, notifications, profile, contribution counters on `group_members` (the payout-field trigger is declared `UPDATE OF` the four payout columns and gated by `WHEN`).

**Conclusions.**
1. Only J1 blocks money coming in, and it does so with a misleading message. J6 and J10 can delay payouts and trigger customer notifications. J3, J5, J7, J8 degrade **silently**.
2. **Evidence-system failure cannot currently be distinguished from a business error.** J1 returns the duplicate-payment text without logging the cause; no caller inspects the database error code. This is a verified gap in the existing code, independent of this design.
3. Distinguishing requires (a) the trigger to fail with its own SQLSTATE and message (`RAISE EXCEPTION 'evidence_capture_failed: …' USING ERRCODE = 'EV001'` from an `EXCEPTION WHEN OTHERS` wrapper, so only that class can come from the evidence layer), which PostgREST returns as `code: "EV001"`; and (b) callers that look at it (J1 → 503 `EVIDENCE_UNAVAILABLE` and `console.error(error.code)`; the others log it). (b) is an application change under the freeze and needs its own approval; until then the only detectors are Postgres logs and the divergence check below.
4. A **divergence check** is required in either mode (Stage 3): every obligation's current row (status, `transaction_id`, EF claim) must agree with its latest live event; a mismatch means an event was lost or a row was changed while capture was off.

**Recommendation (replaces "fail-closed everywhere") [R, D].** Make the policy per path, according to whether the caller can report a failure:
- **Capture-first, never block (journeys J1-J8, J11):** the capture runs inside a sub-transaction (`EXCEPTION WHEN OTHERS`); on failure it writes the full attempted event to a separate, constraint-free `evidence_capture_failures` table, raises a WARNING, and lets the business statement proceed (exact semantics and limits in §8.7). A lost event is then *recorded as lost* and found by the divergence check, instead of either a misleading 409 or a silently skipped bookkeeping step.
- **Fail-closed with `EV001` (J9, J10, J12, J13):** callers there check errors or run inside atomic SQL, and a failure leaves a consistent state.
- Run the capture-first mode through the Developer Edition lifecycle and a soak on Chiuba-dev; require **zero captured failures and zero divergence** before treating the evidence as complete; revisit hot paths only after the callers can handle `EV001`.
Trade-off stated plainly: capture-first can in a rare failure leave an unrecorded change (detected, flagged, never silent); fail-closed on the hot paths would instead block contributions or skip bookkeeping silently. Founder decision.

### 8.7 Failure-ledger fallback: exact semantics (third-pass review) [PG + R]

**Objects (proposal).**
```sql
CREATE TABLE public.evidence_capture_failures (       -- no foreign keys, no CHECKs beyond NOT NULL on the first four: it must be the hardest thing to make fail
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_table  text NOT NULL, source_pk text NOT NULL, operation text NOT NULL,
  failed_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sqlstate      text, error_message text,
  attempted_event jsonb,                -- the complete event that could not be written (type, from/to, changes, after, references)
  db_txid bigint DEFAULT txid_current(), statement_at timestamptz DEFAULT statement_timestamp()
);
CREATE TABLE public.evidence_divergence_findings (    -- written only by the divergence check; append-only
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, run_id uuid NOT NULL, found_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source_table text NOT NULL, source_pk text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('known_capture_failure','unexplained_divergence','event_without_source')),
  expected jsonb, observed jsonb, last_event_seq bigint, failure_id bigint
);
```
Both get the §10.1 protections (privileges revoked from the API roles, UPDATE/DELETE/TRUNCATE guards, protection triggers `ALWAYS`). The event table gains `after jsonb NOT NULL` (the tracked columns *after* the change; §5), so the divergence check compares a source row with the latest event's `after` directly, and `provenance` gains `'reconciled'` with the event type `divergence_noted` (§5).

**Capture function structure on capture-first paths.** Outer sub-block: insert the event. On any error: inner sub-block inserts one `evidence_capture_failures` row with the full `attempted_event`; if that also fails: `RAISE WARNING 'evidence_capture_unrecorded …'`; in every case the function returns and the business statement continues. (Fail-closed paths raise `EV001` instead.)

**Limits of the mechanism [PG].**
- `EXCEPTION WHEN OTHERS` does **not** catch `QUERY_CANCELED` (for example `statement_timeout`) or `ASSERT_FAILURE`; those abort the whole business statement. For that error class the path is fail-closed regardless of policy. Backend termination (FATAL) aborts the transaction.
- Each `EXCEPTION` block opens a subtransaction. One statement that fires the capture for many rows creates many subtransactions; beyond about 64 per transaction the per-backend subtransaction cache overflows and snapshot checks slow down for every session. Capture-first is therefore only for paths whose statements touch few rows (a cycle's obligation rows are bounded by group size, **[U]** the maximum). Test F6 measures it; if unacceptable, those paths use fail-closed.
- The failure ledger and the event are in the **same transaction as the business change**.

**What is committed, what may be claimed.**
| # | Case | Committed | The system **may** claim | The system **may not** claim | How it is found |
|---|---|---|---|---|---|
| 1 | Capture succeeds | business change + event | the change is recorded | – | – |
| 2 | Capture fails; the failure-ledger insert succeeds; the outer transaction commits | business change + a failure row carrying the full attempted event | "a capture failure for this source row and statement **was recorded**"; no information is lost, only its place in the ordered log | that the ordered log is complete for this obligation; that its position relative to later events is reliable | the failure table; the obligation is flagged `capture_gap`. Optional replay writes an event with `provenance='reconciled'` and `detail.replayed_from_failure_id`, never a live event |
| 3 | Capture fails **and** the failure-ledger insert fails; outer commits | the business change only; a Postgres WARNING | **nothing**: neither the event nor the failure is recorded. A log WARNING is not evidence (logs are not durable evidence and also appear for statements that later roll back) | that a failure was recorded, or that no failure occurred | the divergence check only |
| 4 | The outer business transaction later **rolls back** (any case) | nothing: the change, the event and the failure row are in the same transaction and vanish together | there was no committed change, so nothing is owed a record | – | leftover WARNING lines in logs are noise; never counted |
| 5 | One statement touches many rows; some captures fail | per-row: events for the successes, one failure row per failed row | per-row claims as in rows 1-2 | – | – |
| 6 | `QUERY_CANCELED` inside capture | nothing (statement aborted) | no change happened | – | application error |
| 7 | Failure rows exist but the divergence check finds the source consistent | as 2 | gap recorded, state consistent | that history between the gap and the next event is known | `capture_gap` stays until reviewed |
| 8 | Divergence check: a source row differs from its latest event's `after`, **no failure row** | a change committed without evidence | only "an **unexplained divergence** existed at time T" | that a capture failure occurred or was recorded; the cause is unknown: case 3, a disabled or dropped trigger, a change in replica mode or by a superuser, a restore or replay (§10.3), or a classification defect | a `unexplained_divergence` finding (append-only), an alert, the obligation marked `diverged`; any repair is a `divergence_noted` event, `provenance='reconciled'`, stating the observed state with transition time unknown, never presented as live |
| 9 | Divergence check: mismatch **with** a failure row | as 2 | a known, recorded capture failure | – | `known_capture_failure` finding |
| 10 | Evidence exists for an obligation but the source row is gone and there is no `deleted` event | a deletion without evidence | an unexplained divergence of kind `event_without_source` | the cause | finding as in 8 |

**Divergence check correctness [PG].** A source change and its event commit atomically, so a check that reads the source rows and the latest events **in one statement (one snapshot)** sees a mismatch only when a change committed without an event: no timing false positives. It cannot detect (a) changes that return the row to the same tracked values (for example a claim followed by a release, both lost), (b) which statement caused a gap, or (c) lost evidence for rows whose later events happen to restore the same state without any failure row (case 7 applies only when a failure row exists). These limits are why the log claims *recorded* only on the evidence of a committed row, and *complete* never.

## 9. The `openCycle` merge-duplicates upsert: is it reachable? [V paths, H consequences]

**Behaviour.** `supabase-js upsert(rows, {onConflict})` defaults to `resolution=merge-duplicates` (`ignoreDuplicates` false) [V: library default; **not executed here**], which in PostgREST is `INSERT … ON CONFLICT (group_id, cycle_number, member_id) DO UPDATE SET <every column in the payload>`; the payload includes `status: "pending"`. `paid_at` and `transaction_id` are not in the payload, so a re-upsert over a paid row leaves them but sets `status='pending'`.

**Exact call paths** to `writeCycleRows(groupId, cycleNumber)`:
1. `executeGroupPayout` → `openCycle(groupId, nextCycle)` (`payoutEngine.ts:620`), executed after **every** payout, fresh or resumed, right after `groups.update({current_cycle: nextCycle})`.
2. Activation → `openCycleOrThrow(groupId, rotation.startCycle)` (`routes/groups.ts:1173`), after the atomic forming→active claim.
3. Migration activation → `openCycleOrThrow(groupId, firstLiveCycleNumber)` (`groupMigration.ts:801`).

**When rows for that cycle already exist (the only way to overwrite):**
- Path 2 and 3: activation is claimed by a conditional update (only one request wins); a failed activation deletes the unpaid rows first (`rollbackFailedActivation`, which refuses once anything is paid), so a retry inserts afresh. Not reachable in normal flow [V from code].
- Path 1: a normal payout opens cycle N+1 once. The stuck-payout recovery (`decidePayoutResume`, `payoutEngine.ts` L89-125) re-runs the bookkeeping only when the attempt's cycle equals the group's **current** cycle and the transaction has been untouched for 5 minutes, using an atomic compare-and-set on `updated_at` so only one resumer proceeds. A first run that already advanced `current_cycle` makes later calls return "done" before any bookkeeping. So the upsert can hit existing rows only if **two runs both reach the bookkeeping for the same cycle**: for example (a) an original run that is merely very slow (> 5 minutes) while a resumer completes first, or (b) the original run's `groups.update({current_cycle})` failing silently (errors are not checked) while its `openCycle` succeeded, so the group stays on cycle N and a resume repeats both steps. In (b) the cycle N+1 rows have not been contributed to yet (the group is still on cycle N), so the overwrite is `pending → pending`: harmless. In (a) it is harmful only if members had already paid or been marked missed for N+1 in the gap between the two upserts, which needs both an unusual double completion and member activity inside that gap.

**Conclusion [H]:** reachable only through a rare double completion of the same payout's bookkeeping; no ordinary flow reaches it; I did not find a deterministic path. Consequence if reached: a paid or missed obligation reverts to `pending` (with `paid_at`/`transaction_id` retained), after which detection could mark a paid member missed, or the member could be asked to pay again (the claim guard `transaction_id IS NULL` would refuse a second payment, so the likely visible effect is a wrong `pending` status and a possible false `missed`).

**Recommendation [R]:** a **separate, tiny code change** is warranted but not urgent: make the insert insert-if-absent (`upsert(rows, { onConflict, ignoreDuplicates: true })`, i.e. `ON CONFLICT DO NOTHING`). It preserves the intended behaviour (create missing rows, never touch existing ones), is the same for first creation, and removes the class of overwrite entirely. Safest approach: (1) land the Stage 1 log first so any occurrence is recorded; (2) make the change as its own approval (the Group Savings cycle code is frozen); (3) test with a real PostgreSQL case that a second `writeCycleRows` leaves a paid and a missed row untouched and still creates a missing row for a late-joining member (note `writeCycleRows` currently only covers active members, so a row for a member who joined between calls would be created); (4) rollback is a one-line revert. Do **not** combine it with the triggers.

---

## 10. Migration and rollback strategy [R]

Follow the standing protocol (tracked 14-digit-timestamp file, local rehearsal, apply to Chiuba-dev only via `supabase db query`, one `migration repair`, hosted catalog verification, rolled-back behaviour tests, record-count comparison; no `db push`).

| Migration | Contents | Notes |
|---|---|---|
| **M1** `…_group_obligation_events.sql` | event table (§5), indexes, composite FK, protection triggers (UPDATE/DELETE/**TRUNCATE**), privilege revoke, SECURITY DEFINER function, trigger on `group_cycle_contributions`, **baseline** insert (one `baseline` event per existing obligation, taken under a table lock as one consistent cut, §10.2) | baseline writes only to the new table |
| **M1b** `…_group_obligation_events_ef.sql` | triggers on `group_emergency_fund_debts` and `…_repayments` feeding the same log | separate so it can be rolled back or deferred independently |
| **M2** `…_group_schedule_events.sql` | schedule table (§6), protections, trigger functions, triggers on `group_cycles` and `group_members`, baseline for existing cycles | independent of M1 |
| **M3** (optional) `…_status_history_hardening.sql` | TRUNCATE guard + privilege revoke on `group_member_status_history` (Phase 2) | closes a gap in my own earlier table |
| **M4** (optional, frozen area) `…_ledger_truncate_guard.sql` | BEFORE TRUNCATE trigger on `ledger_entries` | separate approval |
| **M5** (optional) | append-only guard on `group_emergency_fund_debt_repayments` | evidence protection for EF repayments |

### 10.1 Security specification (second-pass review) [V facts, R design]

**Verified facts (hosted catalog):**
- `service_role` has **BYPASSRLS** (`rolbypassrls = true`); `anon` and `authenticated` do not. `postgres` (owner of the tables and functions) is **not a superuser**, has BYPASSRLS and CREATEROLE; `supabase_admin` is the superuser. **RLS therefore never restrains the backend**; protection against the service role must come from privileges and triggers.
- Default privileges give every new `public` table `ALL` (including `TRUNCATE`), every new sequence `rwU`, and every new function `EXECUTE` to `anon`, `authenticated` and `service_role` (and to PUBLIC for functions). `anon`, `authenticated` and `service_role` also hold the database `TEMP` privilege.
- The existing trigger functions (`prevent_ledger_mutation`, `block_group_member_history_change`, `record_group_member_status`, `enforce_*`, `fn_*_history`) are owned by `postgres` and executable by PUBLIC and the API roles. `record_group_member_status` is SECURITY DEFINER with `search_path = public` only; because `pg_temp` is searched first for unqualified relation names unless it is listed explicitly, that setting is not hijack-proof (practical exposure low: the API roles have no SQL channel through PostgREST).
- All evidence triggers (ledger, Phase 2 history, trust history) are in the default enabled mode `O` (origin): they do **not** fire when `session_replication_role = replica`, which a superuser can set (whether `postgres` can on this platform: **[U]**).
- The owner (`postgres`) can `ALTER TABLE … DISABLE TRIGGER`, `DROP TRIGGER`, change ownership or `TRUNCATE`; no privilege setting prevents that. Platform DDL event triggers already exist (`ensure_rls`, `pgrst_ddl_watch`, …), so a DDL event trigger is available as a detective control.

**Specification for the new objects:**
1. `goe_capture()` and the schedule/EF capture functions: `LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp`; every object reference **schema-qualified** inside the body; owner `postgres` stated explicitly (`ALTER FUNCTION … OWNER TO postgres`); `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon, authenticated, service_role` (a trigger function is not meant to be called; **[PG] firing a trigger does not require EXECUTE for the session role: test, A10**).
2. Tables: `ENABLE ROW LEVEL SECURITY` (no policies; this stops `anon`/`authenticated` only); `REVOKE ALL ON TABLE … FROM PUBLIC, anon, authenticated, service_role`; `GRANT SELECT ON TABLE … TO service_role`; `REVOKE ALL ON SEQUENCE …` from the same roles. Result: the API roles cannot INSERT, UPDATE, DELETE or TRUNCATE (privilege level), so only the SECURITY DEFINER capture function (owner) can write, and events cannot be forged through the API.
3. Log protection triggers: `BEFORE UPDATE OR DELETE` row trigger raising; **`BEFORE TRUNCATE` statement trigger raising**; the log has no foreign key to any other table, so another table's `TRUNCATE … CASCADE` cannot reach it.
4. **Trigger modes differ by purpose (revision 2.1, third pass; see §10.3):** protection triggers (UPDATE/DELETE guard, TRUNCATE guard on the evidence tables) are `ALTER TABLE … ENABLE ALWAYS TRIGGER`, so replica mode cannot be used to rewrite or empty evidence; **capture triggers stay `ENABLE ORIGIN`**, because ALWAYS would duplicate events or manufacture false history during restores and logical-replication apply. The Phase 2 history table gets its immutability trigger set to ALWAYS in M3 and keeps its capture trigger on ORIGIN; the ledger's protection trigger goes to ALWAYS only in M4 (separate approval).
5. Fix in M3 for my own Phase 2 function: `SET search_path = pg_catalog, public, pg_temp`, revoke EXECUTE, immutability trigger ALWAYS (capture trigger unchanged, ORIGIN).
6. **What remains possible and must be accepted or detected:** the owner or a superuser disabling or dropping the triggers, or changing ownership. Mitigation, not prevention: restrict who holds the `postgres` credential and SQL-editor access; a periodic catalog check (Stage 3) that every evidence trigger exists in its intended mode (protection triggers `ALWAYS`, capture triggers `ORIGIN`); optionally a DDL event trigger that records `ALTER TABLE`/`DROP TRIGGER` on evidence tables [D].
7. Read access: only `service_role` can read the logs; members cannot (a later, deliberate decision).

### 10.2 Installation: locks, isolation and the actual execution path (third-pass review) [PG + V + R]

**Execution path, what is and is not established.**
- [V] `supabase db query --linked -f` "queries the linked project's database via Management API" (CLI help). The transaction semantics are therefore those of the API, not of `psql`.
- [V by inference] The file ran as **one transaction**: after a rehearsal batch (migration statements followed by a `DO` block that raised), the hosted `join_group_atomic` body was still the pre-migration version when checked afterwards (the new version starts differently, so the check distinguishes them), i.e. a `CREATE OR REPLACE FUNCTION` earlier in the same file rolled back with the later failure.
- [U] Not yet proven: (1) that a `LOCK TABLE` taken early in the file is **held through the final statement and the commit**; (2) that the API applies no statement timeout shorter than the baseline needs; (3) the isolation level the API uses (assumed READ COMMITTED). These are tests I1-I3 (§11.2) and must pass before an installation migration is approved.
- Defence in depth [R]: begin the file with `BEGIN;` and end with `COMMIT;` (precedent in this repository: `20261004120000_device_binding.sql`); if the API already wraps the file, the nested `BEGIN` is a harmless warning (**[U]**, part of I2).

**PostgreSQL lock facts [PG].** `CREATE TRIGGER`, `ALTER TABLE … ENABLE/DISABLE TRIGGER` take `SHARE ROW EXCLUSIVE` on the table, held to the end of the transaction, so creating any trigger already blocks writers of that table until commit; an explicit `LOCK TABLE … IN SHARE ROW EXCLUSIVE MODE` simply makes the lock first and ordered.
| Mode | Conflicts with | Consequence here |
|---|---|---|
| `SHARE ROW EXCLUSIVE` (ours) | `ROW EXCLUSIVE` (INSERT/UPDATE/DELETE), `SHARE UPDATE EXCLUSIVE` (VACUUM, ANALYZE, `CREATE INDEX CONCURRENTLY`), `SHARE`, `SHARE ROW EXCLUSIVE`, `EXCLUSIVE`, `ACCESS EXCLUSIVE` | writers wait; a running autovacuum on the table makes our lock wait (or autovacuum cancels itself for DDL locks) |
| does **not** conflict with | `ACCESS SHARE` (plain SELECT), `ROW SHARE` (SELECT FOR UPDATE/SHARE, foreign-key checks) | all reads continue |
| Queue behaviour | a waiting `LOCK` request makes **later** conflicting requests queue behind it | if our lock waits for a long-running writer, new writers pile up; mitigate with `SET LOCAL lock_timeout = '5s'` so the migration fails fast and changes nothing |
| Application timeouts [V] | the `authenticator` role (PostgREST) carries `statement_timeout = 8s` and `lock_timeout = 8s` | any user write that waits more than 8 s for our lock fails with an error; the **total wait plus hold must stay well under 8 s** |

**What the baseline reads and why it is consistent.**
| Table | Used for | Locked? | Why the baseline cannot mix states |
|---|---|---|---|
| `group_cycle_contributions` (M1) | the source rows | **yes** | writers cannot commit between the lock and our commit |
| `group_cycles` | `due_date`, `grace_ends_at` | no | static after activation (only the Developer Edition simulation edits them) and read in the **same statement** as the source rows |
| `ledger_entries` | `min(created_at)` per `transaction_id` | no | append-only and immutable; all entries of one transaction commit together, so at a given snapshot they are all visible or none are |
| `transactions` | **not read** | no | it is mutable (status, metadata); baseline rows therefore do **not** evaluate the §3.3 validations (`detail.validation = 'not_evaluated'`) and leave `tx_created_at` NULL |
| `group_rotations`, payout `transactions` (M2) | **not read** | no | `rotation_number` and `payout_transaction_id` are left NULL on baseline rows and resolved at read time |

**Isolation reasoning [PG].** In READ COMMITTED every statement takes a new snapshot. If the baseline for a source table is **one `INSERT … SELECT`** joining the reference tables, that statement uses **one snapshot** (taken after the `LOCK` is granted), so it cannot combine values from different committed states; the locked table cannot change at all, and the unlocked tables are read at that single snapshot, which is at least as recent as the lock. If the baseline were split into several statements, the unlocked tables could be read at different commits. Do **not** use REPEATABLE READ with "lock first, then read": the snapshot would be fixed at the first statement, which may be before the lock is granted.

**Writers blocked, per migration (lock held from acquisition to commit).**
| Migration | Locked table(s) | Statements blocked |
|---|---|---|
| M1 | `group_cycle_contributions` | the contribution claim, release and final write; missed-detection claim and repair; payout Emergency Fund claim/release; `openCycle`; activation rollback; Developer Edition |
| M1b | `group_emergency_fund_debts`, `…_repayments` | payout-with-debt-deduction RPC, voluntary repayment RPC, the debt reconcile |
| M2a | `group_cycles` | payout completion write, promotion swaps, activation inserts and rollback deletes |
| M2b | **`group_members`** | **every** member write: admissions, leaves, removals, status changes, invitation reuse, migration linking, **and the contribution counters written on every payment**, payout flags/positions |
Reads and every other table are unaffected. Duration is **unmeasured [U]**: on Chiuba-dev the tables are small (8,303 obligations, 1,613 cycles, 2,922 members) and a single `INSERT … SELECT` is expected to be well under a second; test I4 measures it. `group_members` is the largest blast radius because the trigger must be created on a table every payment touches.

**Smallest safe procedures [R].**
- **P-A (Chiuba-dev; M1, M1b, M2a):** one file per migration: `BEGIN; SET LOCAL lock_timeout = '5s'; LOCK TABLE <t> IN SHARE ROW EXCLUSIVE MODE; <create objects>; <one baseline INSERT … SELECT>; COMMIT;` Only the tables above are locked; no other table needs a lock.
- **P-B (production scale, and M2b on any size):** two phases. (1) A DDL-only migration creates tables, functions and triggers (the table lock lasts milliseconds; no data is scanned). (2) The baseline runs afterwards, idempotently and in bounded chunks, each chunk its own transaction: `INSERT INTO <log> SELECT … FROM (SELECT … FROM <src> WHERE <chunk> FOR UPDATE) r WHERE NOT EXISTS (SELECT 1 FROM <log> e WHERE e.obligation_id = r.id)`. The row locks stop a change between the read and the insert, so a baseline is never inserted *after* a newer live event; a row that changed between trigger creation and its chunk already has a live event whose `from_status` names the prior state and needs no baseline. Stage 2 rule: history is `complete` only when the **first event is a live `opened`**; otherwise it is `partial` (first event a baseline, or a live event with non-null `from_status`). Safe to re-run after an interruption.
- Choose P-A for Chiuba-dev; P-B for `group_members` and for any production run [D].

### 10.3 Trigger modes: capture and protection are different (third-pass review) [PG + V + U]

The earlier text proposed `ENABLE ALWAYS` for both kinds of trigger. **That is wrong for capture triggers.** The two kinds are specified separately below.

**Verified facts (hosted):** PostgreSQL 17.6; `wal_level = logical`; one publication, `supabase_realtime`, containing **no tables**; **no subscriptions, no replication slots, no streaming replicas**; `session_replication_role` is `origin`; `postgres` does **not** have the right to `SET session_replication_role` (`has_parameter_privilege` false; also false for `service_role` and `authenticator`), so only the superuser `supabase_admin` (platform) and a logical-replication apply worker could run in replica mode today. All existing evidence triggers are mode `O` (origin).

**PostgreSQL semantics [PG, to be tested]:** trigger modes are `O` origin (fires when `session_replication_role` is `origin` or `local`), `R` replica (fires only in replica mode), `A` always, `D` disabled. A logical-replication apply worker, and any superuser session that sets `session_replication_role = replica`, run in replica mode: `O` triggers do **not** fire there, `A` triggers do. `COPY … FROM` and `INSERT` fire row triggers (so a data restore into a schema that already has triggers fires them unless they are skipped or disabled). A physical restore (point-in-time recovery, base backup, streaming replica) replays WAL blocks and executes no triggers at all.

| Scenario | Capture = ORIGIN (`O`) | Capture = ALWAYS (`A`) | Protection = ALWAYS |
|---|---|---|---|
| **Point-in-time / physical restore, read replica** | no trigger runs; source rows and evidence rows return to the same instant, consistent; everything after that instant is lost together | same | no trigger runs |
| **Logical dump restored into a fresh database** (schema, data, then post-data) | triggers are created after the data load, so none fire; no duplicates | same | same |
| **Restore of source rows *and* evidence rows into a schema whose triggers already exist, in a normal (origin) session** | the capture trigger fires on loaded source rows → **duplicate `opened` events on top of the restored events** (any mode, because the session is not in replica mode) | duplicates | not involved (INSERT only) |
| …the same restore run under `session_replication_role = replica` (or with triggers disabled) | capture skipped → **no duplicates** ✓ | capture fires → **duplicates** ✗ | still blocks any UPDATE/DELETE/TRUNCATE of evidence |
| **Logical replication subscriber, source *and* evidence tables replicated** | capture skipped in the apply worker; events arrive by replication → **no duplicates** ✓ | capture fires on each applied source change → a **second** event, and it takes its identity value from the subscriber's own sequence, which replication does not advance, so primary-key/unique conflicts are likely and the **apply worker can stop** (**[U] to be tested**) | no UPDATE/DELETE/TRUNCATE arrives from a publisher that cannot produce them |
| **Source rows replayed, evidence not replayed** (source-only replica, a repair script run in replica mode) | no events on the target → an **evidence gap**, found by the divergence check (§8.7) | events are manufactured with **replay-time** `occurred_at`, a new `seq` and the apply `db_txid`, i.e. **false live history** | no effect |
| **Superuser repairs a source row in replica mode** | not captured (gap, found by the divergence check) | captured | not involved |

**Decision [R].**
- **Evidence-capture triggers: `ENABLE ORIGIN` (the default).** They record what the application and operators do in a normal session, and stay silent when a restore or replication tool is *replaying already-recorded history*. ALWAYS would turn every replay into fabricated live evidence, or into duplicates, or a stopped replication. The cost is accepted: a change made in replica mode (platform superuser only, today) is not captured and must be caught by the divergence check; replay tooling must replicate or restore source and evidence together.
- **Immutability / protection triggers (UPDATE/DELETE row guard, TRUNCATE guard) on the evidence tables: `ENABLE ALWAYS`.** No legitimate restore or replication flow needs to change an existing evidence row: initial sync and restores insert (INSERT is not guarded). ALWAYS means replica mode cannot be used to rewrite, delete or truncate evidence. Consequence: restoring *over* an existing evidence table that already holds rows (DELETE/TRUNCATE first) is blocked even in replica mode; replacing evidence in place requires an explicit, auditable owner action (`ALTER TABLE … DISABLE TRIGGER`). Restores into a new/empty database and PITR need nothing. `DROP TABLE` remains possible for the owner (DDL).
- The same split applies to existing objects: Phase 2 history table → immutability trigger ALWAYS (M3), its capture trigger `trg_record_group_member_status` stays ORIGIN; ledger → `trg_prevent_ledger_mutation` ALWAYS in M4 (frozen area, separate approval).

**Operational rules to accompany the design (runbook, not code).** (1) Restore source and evidence from the same point in time. (2) Any operation that replays rows (restore into an existing schema, repair script) runs in replica mode or with the capture triggers disabled, then verifies event parity (events per obligation) and runs the divergence check. (3) Logical replication, if ever added, publishes source and evidence tables together, and sequences are advanced on promotion (sequences are not replicated). (4) After any restore, replay or failover, run the divergence check.

**Platform-specific points that remain unverified [U].** (a) Which mechanism Supabase uses for daily backups and point-in-time recovery (physical, as documented) versus "restore to a new project"/downloadable dumps (logical) and whether any logical restore loads data into a database whose triggers already exist; (b) whether branching, read replicas or maintenance tooling ever apply rows in replica mode against this database; (c) whether `supabase_admin` maintenance uses replica mode; (d) whether the Realtime publication will ever include these tables (publisher-side decoding does not run triggers, so it would not affect them). These need an answer from the platform (documentation or support) before any production reliance.

Rollback (`proposed/*.down.sql`): drop triggers and functions; **keep the event tables and rows**. Behaviour change introduced by M1/M1b/M2 is only the added trigger cost and the fail-closed coupling, so removing the triggers restores prior behaviour. Emergency disable (`ALTER TABLE … DISABLE TRIGGER`) is owner-only and should be treated as an audited action. Sequencing on Chiuba-dev: M1, then M1b and M2, with M3; production only after R-045. Dev volumes: 8,303 obligations (+ ~8k baseline events), 1,613 cycles, 2,922 members.

Consumers: none initially (write-only plus admin read). No existing reader, writer or score changes [V].

---

## 11. Focused PostgreSQL test requirements (revised) [R]

**A. In-process PostgreSQL (PGlite, reading the tracked migration):**
1. Every legitimate transition emits exactly the expected events (opened, claim, release, paid early/on time/late, missed, recovered, EF claim/release, delete).
2. **Timestamp tests:** `payment_at_ledger` equals the ledger's `created_at`; `row_paid_at` and `recorded_at` stored as reported; `occurred_at` is never used as payment time (test with a payment whose reported `paid_at` is minutes away from the ledger: skew flagged, `payment_at_ledger` correct); `due_at`/`grace_ends_at` copied at event time and unchanged by a later schedule edit.
3. **Validation flags:** no transaction, failed transaction, wrong user, wrong group/cycle/member, no ledger entries, payment before the obligation opened.
4. **Timeliness fixtures** → derived classes: early, on time (same Lagos day, including the midnight boundary and a UTC-vs-Lagos date mismatch), late within grace, late after grace undetected, missed, recovered, missed-while-claim-in-flight, unknown (no schedule / no transaction); stored label vs derived label disagreement is detectable.
5. Recovery linking: links the latest unlinked miss; second recovery of one miss impossible (unique index); link cannot cross obligations (composite FK); recovery with no anchor flagged; `missed → recovered → missed → recovered` links each to its own miss; baseline-missed row recovers against the baseline.
6. No event for `updated_at`-only or identical updates; anomalies recorded not blocked (paid → pending, missed → pending, claim value → other value); **upsert-over-existing reproduced** and recorded.
7. Rollback behaviour: rolled-back statement or transaction leaves no event; committed claim then release leaves both; **failure injection** (log insert made to fail in a test copy) rolls back the original statement.
8. Protection: UPDATE, DELETE and **TRUNCATE** on both log tables refused; API roles cannot INSERT but the trigger still writes.
9. **Emergency Fund chain:** debt insert → `ef_debt_opened` with obligation, disbursement and original amount; reconcile overwrite → `ef_debt_link_changed` preserving the first value; repayments → `ef_repayment_recorded` by transaction reference; debt status changes; no amounts stored beyond `ef_original_amount`; exposure at time T recomputed from events + repayment transactions matches the debt row cache.
10. **Schedule events:** scheduled cycles carry recipient, position, due, grace; swap pair and undo pair; `cycle_dates_changed` old/new; `cycle_status_changed` to completed with `payout_transaction_id` resolved by the idempotency key and left null otherwise; member `payout_recorded` with `payout_collected_at`; renewal `payout_flags_cleared` with `rotation_number`; activation rollback `position_cleared`.
11. Baselines: one per existing row, rows unchanged, later events chain.
12. Rollback script removes triggers/functions, keeps tables and rows; re-apply works.

**B. Real PostgreSQL, genuinely parallel sessions (local rehearsal database):**
13. 8 simultaneous claims of one obligation → exactly one `payment_claimed`; others update nothing and log nothing.
14. Simultaneous recovery by two sessions → exactly one `recovered`, one link.
15. **Detection vs claim race (§8.4):** a held-open session reproduces `payment_claimed → missed(claim_in_flight) → recovered`; verify the flag and order.
16. **Per-obligation ordering:** two sessions with controlled holds; `seq` order equals commit order for the obligation.
17. Batch upsert of a full cycle writes one `opened` per inserted row only, and a re-run over existing rows writes anomalies; measured overhead.
18. Roles: `anon`, `authenticated`, `service_role` cannot write or truncate the logs; trigger writes when `service_role` updates the obligation.
19. Isolation level assumption: confirm default READ COMMITTED for the application connection; show behaviour under REPEATABLE READ is not relied on.

**C. Regression:** re-run existing suites unchanged, including the live lifecycle suites against the local stack (the in-memory test doubles do not run triggers, so only real-database suites prove no regression).
**D. Hosted (Chiuba-dev):** rolled-back behaviour batch repeating A.1-A.8 on the real catalog, catalog verification of triggers/functions/privileges/indexes, identical record counts and balance sums for every existing table, migration history recorded once.
**E. Mutation checks:** remove each branch (missed, claim in flight, recovery link, ledger validation, TRUNCATE guard, EF triggers) in turn and confirm a test fails.

---

### 11.1 Tests required by the second-pass review (each proves an assumption or a correction) [R]
Each test below names the exact setup and the expected result. Items marked "(PostgREST)" must run through the **local PostgREST stack**, not only `psql`, because several claims concern what the application connection does. Nothing here has been run.

| # | Claim being proven | Procedure | Expected result |
|---|---|---|---|
| A1 | After a lock wait, READ COMMITTED re-evaluates the WHERE and the AFTER ROW trigger sees the true `OLD` | S1 `BEGIN; UPDATE … SET status='missed' WHERE id=X AND status='pending'` (hold). S2 `UPDATE … SET transaction_id=T WHERE id=X AND transaction_id IS NULL AND status IN ('pending','missed')` (blocks). S1 `COMMIT` | S2 updates 1 row; events `missed` then `payment_claimed`; S2's event shows `from_status='missed'`; `seq`(S1) < `seq`(S2) |
| A2 | A non-matching re-check changes nothing and logs nothing | as A1 but S1 sets `paid_on_time`; S2 `… WHERE status='pending'` | S2 updates 0 rows; no event for S2 |
| A3 | Recovery links the committed miss of a concurrent session | S1 holds an uncommitted `pending→missed`; S2 `UPDATE … SET status='recovered'` waits; S1 commits | S2's `recovered` event has `recovers_seq` = S1's `missed` event |
| A4 | Two simultaneous recoveries cannot both link one miss | S1 and S2 both `UPDATE … SET status='recovered'` on a missed row | one `recovered` event with the link; the second changes nothing, or (if it alters `paid_at`/`transaction_id`) logs `anomalous_transition`; no 23505 reaches the application |
| A5 | Per-obligation `seq` equals commit order | S1 updates and sleeps 3 s; S2 starts during the sleep; S3 updates a different obligation meanwhile | S1's event < S2's event; S3's `seq` position relative to them is unconstrained and no test relies on it |
| A6 | Upsert semantics and batch atomicity | `INSERT … ON CONFLICT … DO UPDATE SET status='pending'` over 500 rows, half existing, some paid | `opened` only for new rows; `anomalous_transition` for rows whose status changed; none for rows already `pending`; one `statement_at`; with a forced capture failure in one row the **whole statement** leaves no row change and no event |
| A7 | `UPDATE OF`/`WHEN` gating | update writing identical values (including the contribute route's re-sent `transaction_id`) and an `updated_at`-only update | zero events |
| A8 | Failure behaviour per policy (PostgREST) | replace the capture function in a test copy with one that raises | fail-closed paths: HTTP error with `code: "EV001"`, statement rolled back; capture-first paths: business change succeeds, one row in `evidence_capture_failures`, a WARNING; record the exact HTTP status and body for J1 |
| A9 | Privileges (PostgREST and `psql`) | with the service key: `POST`/`PATCH`/`DELETE` on the log; as `service_role`: `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`; as owner: `TRUNCATE`, `UPDATE`; as superuser with `session_replication_role=replica`: update an obligation | API roles denied (permission denied); owner blocked by the triggers; replica-mode update of an obligation is **not** captured (capture is ORIGIN, §10.3) and is flagged by the divergence check; UPDATE/DELETE/`TRUNCATE` of the evidence tables stay refused (protection ALWAYS) |
| A10 | Revoked EXECUTE does not stop the trigger | `service_role` updates an obligation after `REVOKE EXECUTE` on the capture function | event written; direct call of the function fails |
| A11 | `search_path` hardening | as a role with `TEMP`, create a temp table named like the log, then update an obligation; repeat against the pre-fix Phase 2 function | events go to the real table; the pre-fix function is shown as exposed |
| A12 | Isolation level and timeouts (PostgREST) | from an RPC test function return `current_setting('transaction_isolation')`; hold a row lock > 8 s | READ COMMITTED; the authenticator role's 8 s statement/lock timeouts are recorded as the limit |
| A13 | Sequence behaviour | roll back a transaction that wrote events; commit another | no event from the rolled-back one; a gap in `seq` is allowed; order unaffected |
| A14 | (replaced by I5, §11.2) Installation cut is consistent | start a writer loop; run the installation migration; stop | each pre-existing row has exactly one baseline; every change after the lock has exactly one live event; none duplicated, none lost; the writer was only delayed |
| A15 | Debt/repayment triggers inside the atomic RPCs | run `process_group_payout_with_debt_repayment` and the voluntary RPC with a forced capture failure (fail-closed path) | whole RPC rolled back, money and debt rows unchanged and consistent; error visible as `EV001` |
| A16 | No flood from the reconcile | run `reconcileEmergencyFundDebtsForCycle` twice with identical inputs | zero new events on the second run |
| A17 | Same-statement representation | the simulation-style statement setting `status`, `paid_at`, `transaction_id` together | exactly one `paid` event with all three in `changes`; no second event |
| A18 | Baseline semantics | install over rows in each status | one `baseline` per row, `provenance='baseline'`, no link, `from_status` null; later recovery of a `missed` baseline links to it; `evidence_completeness` derivation returns `partial` for these and `complete` for a live `opened` |
| A19 | Constraint set | attempt rows violating each CHECK/FK (link across obligations, EF column pairing, baseline/provenance mix) as the owner | all refused |
| A20 | Mutation checks | remove each branch/constraint (capture, WHEN gate, anchor rule, privileges, protection ALWAYS mode, capture ORIGIN mode, TRUNCATE guard) in turn | a test fails each time |

### 11.2 Tests added by the third-pass review (none run; the first group blocks approval of an installation migration) [R]

**Installation (I): prove the execution path before relying on it.**
| # | Claim | Procedure | Expected |
|---|---|---|---|
| I1 | Locks taken early in the file are held to the end and writers wait | on Chiuba-dev in an **always-aborting** batch: `BEGIN; LOCK TABLE … IN SHARE ROW EXCLUSIVE MODE; SELECT pg_sleep(20); DO $$ BEGIN RAISE EXCEPTION 'abort'; END $$;`; during the sleep a second session runs an `UPDATE` on that table with `lock_timeout = '2s'` | the second session fails with `55P03` while the batch sleeps; afterwards the table is unchanged |
| I2 | The file is one transaction; explicit `BEGIN/COMMIT` is harmless | same batch with `CREATE TABLE zz_probe …; CREATE TRIGGER …; INSERT baseline …` before the abort, with and without a leading `BEGIN` | nothing persists (table, trigger, rows all absent); any warning about nested `BEGIN` is recorded |
| I3 | No shorter API timeout | a batch with `pg_sleep(15)` through the CLI path | completes (or the limit is recorded) |
| I4 | Duration of the baseline and of the blocked window | run P-A on a rehearsal copy with Chiuba-dev-sized data and on a larger synthetic copy | recorded wall time; compared with the 8 s application timeouts |
| I5 | Consistent cut under load | a writer loop on the tracked table while P-A runs; then while P-B runs | no lost, duplicated or out-of-order events; for P-B no baseline has a larger `seq` than a live event of the same obligation |
| I6 | Lock-queue behaviour | a long-running writer transaction first; then the migration with `lock_timeout = '5s'` | the migration fails fast, changes nothing; waiting writers are not stalled beyond the timeout |
| I7 | Baseline reads | inspect the baseline statement | it is a single statement; it reads no `transactions` row; baseline rows carry `detail.validation = 'not_evaluated'` |

**Replication and restore (R): prove the trigger modes.**
| # | Scenario | Expected |
|---|---|---|
| R1 | Physical base backup + recovery to a point (local) | event/source parity; no trigger runs |
| R2 | `pg_dump` (schema + data) restored into a fresh database | event parity; no duplicates |
| R3 | Data-only restore of source **and** evidence into an existing schema: (a) origin session; (b) `session_replication_role = replica`, capture ORIGIN; (c) negative control, capture ALWAYS under replica | (a) **duplicates (hazard documented)**; (b) parity; (c) duplicates, confirming why ALWAYS is rejected; in all cases a `TRUNCATE`/`UPDATE` of evidence stays refused (protection ALWAYS) |
| R4 | Logical replication between two local clusters, source and evidence tables published together: capture ORIGIN, then ALWAYS as a negative control | ORIGIN: target events equal source events, no duplicates; ALWAYS: duplicate events or an apply error from identity/unique conflicts; the identity-sequence advancement on promotion is shown |
| R5 | Source tables only replicated | ORIGIN: no events on the target; divergence check reports it; ALWAYS (negative control): manufactured live events with replay timestamps |
| R6 | Superuser changes a source row in replica mode | not captured; divergence check reports `unexplained_divergence` |
| R7 | Platform questions (§10.3 [U] a-d) | written answers from Supabase documentation/support recorded in this document |

**Failure ledger (F).**
| # | Case (§8.7) | Procedure | Expected |
|---|---|---|---|
| F1 | 2 | force the event insert to fail in a test copy (for example violate a CHECK); failure table writable | business change commits; one failure row with the full `attempted_event`; no event |
| F2 | 3 | make both inserts fail (revoke on both) | business change commits; WARNING; no failure row; divergence check finds `unexplained_divergence` |
| F3 | 4 | F1 then roll the outer transaction back | no change, no event, no failure row |
| F4 | 6 | make the capture exceed `statement_timeout` | the business statement is cancelled (not swallowed) |
| F5 | 5 | multi-row statement where exactly one row's capture fails | events for the others; exactly one failure row |
| F6 | subtransaction cost | statements of 10, 64, 200 rows with and without the `EXCEPTION` wrapper, concurrently with readers | measured latency and snapshot impact recorded; decision on which paths may use capture-first |
| F7 | divergence check | concurrent writers + the check; then (a) trigger disabled, (b) F2, (c) replica-mode change | no false positives under load; (a)-(c) detected and classified as unexplained; F1 classified `known_capture_failure` |
| F8 | reconciliation event | write a `divergence_noted` event | `provenance='reconciled'`, constraints hold, usable as a miss anchor with unknown time, never counted as live |
| F9 | protections | API roles and owner against both new tables | writes refused as in A9 |
| F10 | deletion | delete a source row with the capture disabled | `event_without_source` finding |

Corrections to earlier tests: **A9**'s replica-mode expectation is now "the obligation update is **not** captured (capture is ORIGIN) and the divergence check flags it; `UPDATE`/`DELETE`/`TRUNCATE` of the evidence tables stay refused (protection ALWAYS)"; **A14** is replaced by I5; **A20** mutation checks now cover trigger mode (capture ORIGIN, protection ALWAYS) in place of "ENABLE ALWAYS".

## 12. Risks, newly identified risks, unknowns, decisions

**Risks.** Fail-closed coupling (a log defect blocks a contribution and the claim path shows a misleading "already contributed" message; superseded in part by the per-path policy of §8.6); hot-path cost (a PK lookup and an indexed ledger lookup per payment event); frozen-area approval for triggers on Group Savings tables; privilege revocation is new for this codebase (verify nothing inserts into the log); TRUNCATE exposure also affects the ledger and the Phase 2 table; baseline cannot recover pre-installation history; trigger-time lookups limited to indexed keys on purpose. **Newly identified:** (1) the `claim_in_flight` miss race (§8.4); (2) `paid_at` clock disagreement of −5 s to +29 s and 1,287 paid rows with no transaction (test data); (3) the debt row's link/note overwrite and claim ≠ debt (§7); (4) payout transactions carry no cycle number and only 225 of 1,186 a deterministic key (§6); (5) `recovered` vs `paid_late` depends on the detection job's timing (§4.3); (6) earlier documents misplaced the promotion context (corrected).

**Unknown [U].** Whether `groups.contribution_amount` can change after activation; the application connection's isolation level and whether PostgREST batches share a transaction as assumed; `current_setting('role')` behaviour in the trigger; real-customer volumes and skew; whether the upsert double-completion has ever occurred in production (the log will reveal it).

**Founder decisions (remaining, revision 2.1).**
1. Approve the trigger-based append-only design, **M1 (obligation events) first**; then M1b (Emergency Fund) and M2 (schedule).
2. **Failure policy** (§8.6, §8.7): per path (recommended): capture-first with a failure ledger on the hot paths whose callers ignore errors (J1-J8, J11), fail-closed with `EV001` where the caller checks errors or the statement is atomic SQL (J9, J10, J12, J13). Accept that if both the capture and the failure-ledger insert fail the system records nothing and relies on the divergence check, which is mandatory before the log is trusted.
3. The `EV001` caller change (contribution claim returning a distinct 503, logging the database error code) is **optional hardening, recommended to defer**: under capture-first the hot paths no longer raise `EV001` (§13.5).
4. Baseline events with an explicit `provenance`, and the Stage 2 rule that a partial history is *unproven*, not clean (§5.3).
5. The security specification of §10.1 and trigger modes of §10.3 (privilege revocation, execute revocation, pinned `search_path`, **protection triggers ALWAYS, capture triggers ORIGIN**), accepting that the table owner and superusers can still alter evidence; the replay/restore runbook rules; whether to add a DDL event trigger and a periodic catalog check; who holds the `postgres` credential; answers to the platform questions of §10.3 [U].
6. The installation procedure (§10.2): P-A for Chiuba-dev, P-B (two-phase, row-locked chunks) for `group_members` and production; no installation migration before tests I1-I3 pass; the quiet-window schedule at production volume.
7. M3 (harden the Phase 2 history table and its function) and, separately, M4 (ledger `TRUNCATE` guard and `ALWAYS` mode for the ledger's protection trigger; frozen area).
8. Validation: record flags only (recommended); the skew threshold chosen from data.
9. Observe now; decide later whether to enforce the obligation state machine.
10. Fix the `openCycle` upsert (§9) and the detection-claim race (§8.4) as their own approved changes after M1 is live.
11. Transaction-status history (Stage 1c, frozen engine); append-only guard on Emergency Fund repayments (M5).
12. Snapshot the expected amount on `opened` if the contribution amount can change after activation.
13. Who may read the logs; retention (never delete).
14. A divergence check (row state vs latest live event) and a catalog check as a prerequisite for trusting the log (Stage 3).

## 13. Second-pass review record (revision 2.1)

Scope: design correctness only. Evidence used: source (`routes/groups.ts`, `lib/groupCycles.ts`, `lib/payoutEngine.ts`, `lib/emergencyFundDebt.ts`, `lib/rotationEvidence.ts`) and read-only hosted catalog queries (roles, function owners/ACLs/config, trigger modes, nullability, event triggers, role settings). No writes, no tests.

### 13.1 Confirmed issues in revision 2 and where each is corrected
| # | Issue | Label | Correction |
|---|---|---|---|
| 1 | Several events were written from one statement; their `seq` order is code order, not real order (real writers change several tracked columns at once, e.g. the simulation sets `status`, `paid_at`, `transaction_id` together) | [V] design flaw | §5.1: one event per row change, `changes` object, `statement_at`, explicit ordering rules for Stage 2 |
| 2 | `UPDATE OF` fires on unchanged values; real writers re-send unchanged values (contribute route's `transaction_id`, the upsert payload, the EF reconcile **on every payout attempt**), so the draft would flood false events | [PG] + [V writers] | §5.2: per-operation triggers, `WHEN … IS DISTINCT FROM` on the complete tracked-column lists, function-side empty-`changes` guard, test A7/A16 |
| 3 | "Fail-closed" was presented as safe; in fact supabase-js does not throw and most callers ignore the error, so fail-closed means **silent skipped bookkeeping** on several paths, a **misleading and unlogged HTTP 409** on the contribution claim, **payout-failed notifications** via the atomic RPCs, and possible **silent blocking of rotation completion** | [V] | §8.6 journey table; recommendation changed to a per-path policy; distinct `EV001`; divergence check |
| 4 | Security assumptions: RLS was listed as a protection, but `service_role` has BYPASSRLS; function EXECUTE is open to PUBLIC and the API roles; `search_path` pattern leaves `pg_temp` implicit (and the Phase 2 function has it); evidence triggers are mode `O` (bypassed in replica mode); the owner can disable triggers | [V] | §10.1 specification, M3, tests A9-A11 |
| 5 | Baseline could be mistaken for history, and trigger creation and baseline insertion were not one consistent cut (race: lost or doubled events) | [V design] | §5.3 provenance and completeness rules; §10.2 lock-and-install; test A14, A18 |
| 6 | Schema gaps: no constraint tying `recovers_seq` to recovery events, EF columns to EF event types, baseline to provenance; the validation "payment not before the obligation opened" has no opening event for baseline-origin rows; the schedule table had no `entity`/event-type consistency; `rotation_number` at renewal is ambiguous (the new rotation row is inserted before the member fields are cleared, so the cleared values belong to the **previous** rotation) | [V] | §5 constraints (and §5.4); §3.3 amended; §6 amended below |
| 7 | Concurrency section mixed guaranteed PostgreSQL behaviour with assumptions | [V] | §8.1 labels and §11.1 exact tests A1-A6, A12, A13 |

Not an issue (confirmed): `NOT NULL` columns of the log can always be filled (the source columns on debts and repayments are NOT NULL); `UNIQUE (seq, obligation_id)` exists for the composite foreign key; a debt's FK to the obligation prevents deleting an obligation that has a debt; the log has no foreign key to any table so `TRUNCATE … CASCADE` elsewhere cannot reach it.

### 13.2 Answers to the seven review questions
1. **Fail-closed journeys and responses:** §8.6 (14 journeys; only J1 blocks money-in, with a misleading 409 and no log line; J6/J10 can trigger customer notifications; J3/J5/J7/J8 degrade silently). **Distinguishing evidence failure from duplicate payment or other business errors is impossible today** (verified); it requires an `EV001` SQLSTATE and a caller change (separate approval).
2. **Event ordering:** corrected by one-event-per-change and the Stage 2 ordering rules (§5.1, §8.3).
3. **Trigger conditions:** the exact comparisons are in §5.2; `UPDATE OF` alone is insufficient.
4. **Security:** §10.1 (verified facts and specification); residual owner/superuser capability stated explicitly.
5. **Baselines:** §5.3 (snapshot, not reconstruction; `provenance`; `evidence_completeness`; "absence is not evidence of absence").
6. **Schema integrity:** §5, §5.4, and the schedule-table corrections below.
7. **Assumptions vs guarantees:** §8.1 labels; the exact proving tests are §11.1 (A1-A20).

### 13.3 Schedule-table corrections (apply to §6)
Add to `group_schedule_events`: `CHECK ((entity = 'cycle') = (event_type IN ('scheduled','recipient_changed','cycle_status_changed','cycle_dates_changed','cycle_deleted')))` with member event types for `entity = 'member'` and `baseline` allowed for both; `provenance` with the same baseline rules as §5; `statement_at`; `changes jsonb NOT NULL`; one event per row change (same ordering rules). For `payout_flags_cleared` at renewal record `rotation_number` of the **new** rotation (latest at the time) and `detail.cleared_belongs_to_rotation = rotation_number − 1`. Tracked-column comparisons are listed in §5.2. Member-row events are keyed by the member id; cycle events by the cycle id; both lack foreign keys by design.

### 13.4 Verdict
**Ready for implementation *review*, not for implementation.** The design is sound in principle and the corrections above are folded into this document. Before any implementation approval the founder should decide: the failure policy (13.2 item 1 and decision 2), whether to approve the `EV001` caller change (decision 3), the security specification and its accepted residual (decision 5), and the installation lock window (decision 6). No migration, code or data has been touched.

### 13.5 Third-pass resolution record (two questions, plus the failure ledger)

**Findings.**
1. **`ENABLE ALWAYS` cannot be applied uniformly (correction).** Capture triggers must stay `ORIGIN`; protection triggers are `ALWAYS` (§10.3). With ALWAYS on capture, a restore or logical-replication apply would duplicate events or manufacture false live history, and an apply worker could stop on identity/unique conflicts. With ORIGIN, replays are silent and any resulting gap is caught by the divergence check. Duplicate evidence is possible only in one case: a restore of source *and* evidence rows into a schema whose triggers already exist, run in a normal session; the runbook rule (replica mode or disabled capture, then parity check) removes it.
2. **Replica mode is currently out of reach for application and operator roles** [V]: `postgres` cannot set it; only `supabase_admin` (superuser) or an apply worker can; there are no subscriptions, slots or replicas. Remaining platform questions are listed in §10.3 [U].
3. **Baseline consistency (correction + proof by reasoning).** The baseline must be a single statement that reads only the locked table, `group_cycles` (static), and `ledger_entries` (immutable); it must not read `transactions`. Under that rule one snapshot governs the unlocked reads and the locked table cannot change, so the baseline cannot combine states from different commits (§10.2). Splitting it into several statements, or using REPEATABLE READ after the lock, would break that.
4. **Execution path:** one transaction is supported by earlier evidence (a rehearsal's `CREATE OR REPLACE FUNCTION` did not persist after a failing batch); lock-hold to commit, API timeouts and the nested-`BEGIN` behaviour are **unproven** and are tests I1-I3, required before an installation migration is approved.
5. **Blocked writers (quantified by statement type).** M1: contribution claim/final/release, detection, EF claim, `openCycle`; M1b: debt RPCs and reconcile; M2a: payout completion, swaps, activation; **M2b blocks every `group_members` write including the counter update of every payment**, so it uses the two-phase procedure P-B. The lock window plus wait must stay well under the 8-second PostgREST timeouts. Duration is unmeasured (test I4).
6. **Failure ledger (specified in §8.7):** the event row gains `after jsonb`; `provenance` gains `reconciled` with `divergence_noted`; `evidence_capture_failures` and `evidence_divergence_findings` are defined. A capture failure can be claimed **recorded** only when its failure row is committed; if both inserts fail the system can claim nothing and relies on the divergence check; a rolled-back outer transaction leaves no event and no failure row; `QUERY_CANCELED` is not caught; per-row `EXCEPTION` blocks create subtransactions (cost, snapshot overflow beyond ~64).
7. **Consequence for the `EV001` caller change (decision 3):** under capture-first the hot paths no longer raise `EV001`, so the contribution claim can no longer produce the misleading 409 from an evidence failure (except through a timeout, which is not swallowed). The caller change becomes optional hardening for the fail-closed paths and should not be a prerequisite.

**Can the four founder decisions now be made safely?**
| Decision | Safe to decide now? | Condition / residual |
|---|---|---|
| Failure policy (decision 2) | **Yes**, per-path policy as in §8.6 with the ledger of §8.7 | accept: in the double-failure case the system records nothing and relies on the divergence check, which cannot see changes that return a row to the same values; subtransaction cost must be measured (F6); the divergence check must exist before the log is trusted |
| `EV001` caller change (decision 3) | **Yes — recommend deferring** | no longer a prerequisite |
| Security specification (decision 5) | **Yes**, with the split modes (capture ORIGIN, protection ALWAYS) | accept: owner/superuser can still alter evidence; platform backup/restore questions are open [U] |
| Installation window (decision 6) | **Yes for Chiuba-dev** (P-A, small tables) | do not approve any installation migration before I1-I3 pass; production and `group_members` use P-B and need I4 measurements first |

**Remaining uncertainties.** Lock-hold and timeout behaviour of the Management API path (I1-I3); behaviour of per-row capture-first at the largest group size (F6); platform backup/restore and replica-mode usage (§10.3 a-d); the maximum group size; whether the apply-worker identity conflict occurs as reasoned (R4).

Stopping here; awaiting approval before any implementation.

## 14. Implementation status (2026-10-30) — INSTALLED ON CHIUBA-DEV ONLY

Revision 2.1 was implemented, tested and installed on **Chiuba-dev (`pjvspgmciblnmmulkena`) only**. Production was not touched. No Stage 2, no TrustScore/ranking change, no feature switch, no financial record changed. Not committed or pushed.

### 14.1 Migrations (tracked in `supabase/migrations/`, rollbacks in `supabase/proposed/*.down.sql`)
| Order | Version | Content | Applied to Chiuba-dev |
|---|---|---|---|
| M1 | `20261030160000_group_obligation_evidence` | `group_obligation_events`, `evidence_capture_failures`, `evidence_divergence_findings`, capture + protection triggers, divergence check, baseline (P-A, one transaction, table lock) | yes |
| M1b | `20261030161000_group_emergency_fund_evidence` | EF debt / repayment capture (references only), debt baseline (P-A) | yes |
| M2a | `20261030162000_group_schedule_events` | `group_schedule_events`, `group_cycles` capture, cycle baseline (P-A) | yes |
| M2b-1 | `20261030163000_group_member_payout_evidence` | DDL only: `group_members` payout-field trigger + check function (milliseconds, no data scan) | yes |
| M2b-2 | `20261030164000_group_member_payout_baseline` | idempotent, row-locked (`FOR UPDATE`) member baseline, no table lock (P-B) | yes |
History rows: 163 -> 168, each version exactly once (recorded with `migration repair`, never `db push`).

### 14.2 Deviations from the design (all deliberate)
1. The obligation table uses **capture-first for every event type**: the trigger cannot tell `openCycle` from `openCycleOrThrow`, so it cannot know which caller checks the result. Fail-closed (EV001) is used for schedule structural events, member position / flag-clear events and EF debt / repayment events (inside atomic RPCs). `cycle_status_changed` and `payout_recorded` are capture-first.
2. `migration_checkpoint_id` is not tracked.
3. The EF debt baseline stores `ef_debt_id` on the baseline event of the obligation.
4. Added `evidence_note_obligation_divergence(uuid,text)` and the `after` column (as specified in revision 2.1 third pass).
5. **EV001 caller change remains a separate, deferred change** (not made): the contribution claim can still report an evidence failure as a duplicate until that caller inspects the SQLSTATE.
6. Members with nothing set get no baseline row; the member divergence check treats "no event" as the default state.

### 14.3 Tests executed (real PostgreSQL engine)
- PGlite (PostgreSQL in-process), `cd backend && npx vitest run tests/evidence` -> **3 files, 59 tests passed** (obligation evidence 14, protection 29, M1b/M2a/M2b 16), including 11 mutation checks. Files registered in `backend/tests/isolation-manifest.json`.
- Local PostgreSQL 17.6 (`evid_test`, a copy of the rehearsal database): all five migrations applied in order; baseline 11,191 obligation/debt events + 1,669 cycle + 3,273 member events; divergence check clean; concurrency, timeout, replica-mode, privilege, rollback and subtransaction scripts (`~/chiuba-tools/stage1_conc.sh`, `stage1_subtx.sql`).
- Chiuba-dev gate probes (always-aborting batches, nothing persisted): see §14.4.

### 14.4 Gate results
- **I1** PASS: lock taken inside a batch is held until the batch ends; a writer's `UPDATE` (even zero rows) waited and hit `55P03 lock timeout`; readers and `SELECT ... FOR UPDATE` were not blocked.
- **I2** PASS: a multi-statement batch is one transaction (a failing batch left no probe table); an explicit `BEGIN` inside the batch is accepted.
- **I3** PASS: a 23-second batch holding the lock completed; no shorter API timeout.
- **I4** installation duration: each migration call 9-12 s end to end *including* CLI start-up; the table-lock portion is sub-second on 8,303 obligations (local 8,574-row copy: whole M1 2.3 s including client start-up).
- **I5/I6**: baseline is one `INSERT ... SELECT` (one statement snapshot) under SHARE ROW EXCLUSIVE; a queued ACCESS EXCLUSIVE request also blocks later plain readers (measured), hence the short `lock_timeout` in every migration.
- **I7**: baseline reads only the locked table, `group_cycles` and `ledger_entries`; never the mutable `transactions`.
- **R (replication/restore)**: replica-mode write: ORIGIN capture triggers do not fire, ALWAYS protection triggers still block UPDATE/TRUNCATE (owner included); the divergence check then reports `unexplained_divergence`. Logical-replication apply and real restores were **not** run (see §14.6).
- **F4** PASS: `lock_timeout` and `statement_timeout` cancellations are re-raised, not swallowed, and write no failure row.
- **A1/A2** PASS: 6 simultaneous updates of one obligation -> 6 events with distinct `seq`, last event equals the row; 20 simultaneous updates of different obligations -> 20 events.
- **Subtransaction measurement (task item A)**: cost with the EXCEPTION block is linear, ~0.75 ms per captured row (10 rows 45 ms, 64 rows 57 ms, 500 rows 372 ms, 2,000 rows 1.49 s, 8,574 rows 6.35 s; untriggered baseline 34 ms / 88 ms / 537 ms). The ~64 value is an in-memory subxid cache threshold, not a limit, and no cliff was observed at 64. Realistic statements touch 1-30 rows.
- **Rollback**: all five down scripts run on real PostgreSQL in reverse order: evidence rows retained (11,217 / 4,942 unchanged), capture triggers removed, writes still work, reinstall clean.

### 14.5 Installed state on Chiuba-dev (verified read-only afterwards)
- Triggers: capture `trg_goe_insert/update/delete`, `trg_goe_ef_debt_insert/update`, `trg_goe_ef_repayment_insert`, `trg_gse_cycle_insert/update/delete`, `trg_gse_member_payout` = **ORIGIN (`O`)**; `*_immutable_row` and `*_no_truncate` on all four evidence tables = **ALWAYS (`A`)**.
- Functions: owner `postgres`, `search_path = pg_catalog, public, pg_temp`; capture functions not executable by `service_role`/`anon`; check functions executable by `service_role` only.
- Tables: RLS enabled; `anon`/`authenticated` hold no privilege; `service_role` has SELECT only.
- Baseline: 10,879 obligation/debt events (8,303 obligations + 2,576 debts), 1,613 cycle and 2,922 member schedule events, all `provenance='baseline'`, with installation ids.
- `run_evidence_divergence_check()`: 0 findings, 0 capture failures.
- Unchanged (before/after): accounts 11,500, balance sum 190,237,408, ledger entries 19,044, transactions 16,217, groups 1,390, members 2,922, cycles 1,613, contributions 8,303, EF debts 2,576, repayments 473.

### 14.6 Remaining limitations / unverified
- Owner/superuser can still disable triggers (accepted residual; the divergence check and a catalog check are the detection).
- Logical-replication apply and a full dump/restore of the evidence tables were reasoned about and replica-mode tested, not executed (local cluster has no logical `wal_level`); Supabase-specific platform behaviour for restores is unverified.
- PostgREST request-timeout behaviour for the 8 s `authenticator` role was not exercised; installs ran through the Management API (postgres role).
- Hosted behaviour of the fail-closed path inside real RPCs (e.g. `process_group_payout_with_debt_repayment`) was tested on PGlite and a local function only.
- EV001 caller change (see §14.2.5) still deferred; ranking/TrustScore/Group Health do not yet read the log.

### 14.7 Follow-up changes (2026-10-31): contribution claim error classification (Change A) and derivation-query protection (Change B)

**Review finding that prompted both.** The contribution route's atomic claim treated *any* failed query as a duplicate ("alreadyContributed"). EV001 was never the cause: the obligation trigger is capture-first and never raises EV001. The real way an evidence-layer problem reached the claim was an error in the trigger's derivation queries, which ran outside the block that records capture failures.

**Change A (application, no database change).** New `backend/src/lib/contributionClaim.ts` (`claimCycleContribution`, `classifyClaimResult`, `claimFailureResponse`); `routes/groups.ts` uses it at the claim step. Outcomes: *claimed* (unchanged); *duplicate* = the query succeeded and matched zero rows -> the existing 409 with `alreadyContributed: true`; *error* = the query failed or threw -> the new transaction is marked failed (same safe path as before), HTTP 503 `CONTRIBUTION_TEMPORARILY_UNAVAILABLE`, never `alreadyContributed`. A response with no data and no error is treated as an error, not a duplicate. Amount, ledger operation, idempotency, ordering and the 97/3 split are untouched. Retry works because a failed claim leaves `transaction_id` NULL (and an earlier stale claim is released by the existing path).

**Change B (migration `20261030170000_evidence_derivation_protection`, forward-only, rollback `supabase/proposed/20261030170000_evidence_derivation_protection.down.sql`).** Derivation queries that ran outside the protective block, now inside it:
- `goe_capture`: `goe_tracked`, `goe_classify`, the `group_cycles` schedule lookup, the `transactions` lookup, the `ledger_entries` payment-time lookup, the opened-event lookup and the recovery-anchor lookup, plus the change-diff loop.
- `gse_capture_cycle`: `gse_cycle_tracked`, the `group_rotations` lookup, the payout-transaction lookup.
- `gse_capture_member`: `gse_member_tracked`, the `group_rotations` lookup.
Event type and fail-closed/capture-first choice are decided from column comparisons before the block (no queries out there). The handler is now `WHEN OTHERS` with a shared helper, `evidence_is_abort_condition(sqlstate)`, that re-raises: 57014 (statement timeout / query cancellation), 55P03 (lock timeout), class 40 (deadlock, serialization), class 53 (out of memory, disk full), class 57 (operator intervention, shutdown), 25P03/25P04. Everything else is recorded as a capture *failure* (one `evidence_capture_failures` row, or EV001 on fail-closed paths) and never as a captured event. `evidence_record_failure`'s own handler uses the same helper. Not changed: the fail-closed EF debt/repayment functions (an error there already aborts the statement), the failure-ledger fallback, the divergence checker, tables, rows, trigger modes, ACLs, owner, `search_path`.
PostgreSQL note established while testing: `WHEN OTHERS` never catches 57014 by itself; the helper is what adds lock timeout, deadlock, resource and shutdown classes.

**Tests.** Change A: `tests/groupSavings/contribution-claim-classification.isolated.test.ts` (11 tests: duplicate -> 409, database error -> 503, thrown error -> 503, transaction failed before responding, no `alreadyContributed` on 503, retry after a failed claim, successful claim, handler wiring) plus 4 mutations (error treated as duplicate; 503 carrying `alreadyContributed`; transaction not marked failed; no-data treated as duplicate), all detected. Change B in-process engine: `tests/evidence/derivation-protection.isolated.test.ts` (24 tests: schedule, transaction and ledger lookup failures; event-insertion failure; failure-ledger failure with divergence fallback; 57014, 55P03, 40P01, 40001, 53200, 57P01 re-raised with no failure row; data error recorded as a failure not an event; failure-ledger writer re-raises; fail-closed EV001 with business rollback; outer rollback removes the failure row; unchanged successful capture compared event-for-event with pre-M3; ownership/ACL/search_path/trigger modes; idempotence and exact rollback; 5 mutations: derivation moved back out, helper never fires, helper misses 55P03, helper misses class 57). Plus `tests/evidence/contribution-claim-failure-paths.isolated.test.ts` (8). Evidence suite total with these: 102/102 passing with the Change A file; `tsc --noEmit` clean.
Real PostgreSQL 17.6 (`~/chiuba-tools/m3/real_pg_m3.sh`, output `real_pg_m3.out`, scratch database only): rollback restores the exact pre-M3 function bodies (md5) and re-apply equals first apply; genuine `statement_timeout` (500 ms vs 3 s sleep), genuine `lock_timeout` (second session holding the schedule row) and `pg_cancel_backend` from a second session each surfaced the original error, left the claim unapplied, and wrote 0 failure rows and 0 events; unreadable schedule table: claim succeeded, exactly 1 failure row (42P01), 0 events, an unchanged re-write added nothing; outer rollback removed claim and failure row together; 20 parallel sessions with a failing derivation wrote exactly 20 failure rows for 20 distinct obligations; after restoring the real derivation a claim wrote exactly one `payment_claimed` event.

**Installed on Chiuba-dev only** (`pjvspgmciblnmmulkena`) via `supabase db query --linked -f`, history recorded with `migration repair` (168 -> 169, version once). Before applying, the live function bodies were byte-identical (md5) to the ones tested; after, they equal the tested M3 bodies. Evidence rows unchanged (10,879 obligation events, 4,535 schedule events, 0 failures, 0 findings); financial counts and balance sum unchanged; trigger modes (capture O, protection A), owners (`postgres`), `search_path`, SECURITY DEFINER and ACLs (no API role can execute) verified; `run_evidence_divergence_check()` -> 0 findings.

**Residual risks.** (1) If the failure-row write also fails, only a server WARNING remains; the divergence check is still the sole detector and still needs a schedule. (2) The route marks the transaction failed with an ignored result; if that write fails too, the existing stale-claim release (row `transaction_id` is NULL, so nothing is stale) and the pending-transaction sweep apply. (3) A 503 is returned for any claim-query error, including non-evidence database errors; this is deliberate (the true cause is unknown, nothing was taken, retry is safe). (4) The fail-closed EF functions still derive outside their block; the effect is a raw error code instead of EV001, never lost evidence. (5) Other `group_cycle_contributions` writers (the status write after payment, claim release, Emergency Fund claim, missed detection) ignore update errors; this is business-state handling, unchanged here.


## 15. Stage 1 closure: operational reliability and verification (2026-10-31)

Five workstreams to make the installed Stage 1 foundation operationally dependable. Nothing in M1, M1b, M2a, M2b or M3 was rebuilt; the evidence baseline, financial records, scores, ranking and policy were not touched. Everything database-side ran on disposable local PostgreSQL 17.6 clusters or on Chiuba-dev (`pjvspgmciblnmmulkena`) only. No production, no deployment, no live provider, VFD_MOCK_MODE and every feature switch unchanged, nothing committed or pushed, `supabase db push` never used.

New migration this task: **M4** `20261031100000_evidence_ef_abort_conditions` (rollback `supabase/proposed/20261031100000_evidence_ef_abort_conditions.down.sql`), applied to Chiuba-dev (history 169 -> 170).

### 15.1 Divergence monitoring (workstream 1)
**Inspected.** The one scheduler (`backend/src/lib/scheduler.ts`, node-cron; `scheduler_runs` run log with a database-enforced one-running-per-job lock, stale-lock reclaim, per-job timeout, graceful drain; `ESSENTIAL_JOBS` throttled paging of active ops admins via `alertOpsAdmins`; `ingestSystemEvent` into `system_events_aggregated`); the reconciliation coverage watchdog as the pattern for "prove it ran". No pg_cron anywhere, no second scheduler.
**Implemented.** `backend/src/lib/evidenceMonitor.ts` and two jobs in the existing scheduler: `evidence_divergence_check` (hourly at :20, 4 min timeout) calls `run_evidence_divergence_check()` and reads that run's findings; `evidence_divergence_watchdog` (every 3 h at :50) fails and pages if the check has not demonstrably executed in the last 3 h. Both added to `ESSENTIAL_JOBS`. Run-log markers: no error + `completed` = executed and clean; `DIVERGENCE run=… unexplained=N event_without_source=M known_capture_failure=K tables=…` = executed and found something (known capture failures reported apart from unexplained divergence); `CHECKER_FAILED …` = did not complete, reported as NOT verified, never as clean. A bug fixed in `scheduler.ts`'s `pageIfEssential`: a page that reached nobody (or threw) used to consume the 6-hour throttle, silencing the next failure; it now clears the throttle so the next failure pages again.
**Read-only.** The module calls exactly one database function and reads only `evidence_divergence_findings` and `scheduler_runs`, with no write of its own (pinned by a test). The function appends rows to the append-only findings table only. Duplicate runs are prevented by the scheduler lock; duplicate pages by the existing throttle.
**Tests.** `backend/tests/reconciliation/evidence-divergence-monitor.isolated.test.ts`, 15/15: clean database; seeded divergence (counts, one page, a system event); capture-failure-only; persistent divergence not re-paged; checker error / no run id / unreadable findings; overlapping run skipped with the function not called; alert delivery failure (reached nobody, threw: next failure pages again); watchdog for no run, completed run, divergence run, only-failed runs, out-of-window run, unreadable run log; registration once; read-only static check. 5 mutation checks, all detected. Real PostgreSQL: on Chiuba-dev `service_role` ran the checker and read its findings in 1.4 s (always-aborted batch, nothing persisted).
**Limits.** The findings log grows by one row per persistent divergence per hour (R-051). Pages reach people only if an active `admin_users` row exists and the notification pipeline delivers (delivery to a device is proven separately by `scripts/verify_admin_alert_delivery.ts`, not re-run here). The jobs run only when the backend process runs. The catalog state (trigger modes) is not monitored (R-050).

### 15.2 Logical replication and restore (workstream 2)
**Environment.** Disposable PostgreSQL 17.6 cluster (`wal_level=logical`, port 5433) built from `pg_dump` of the actual schema, functions and data of the scratch copy (8,574 obligations, 11,218 events), compared with a deterministic catalog + data fingerprint (`~/chiuba-tools/s1repl/fingerprint.sql`: columns, constraints, indexes, trigger modes, owners, ACLs, function config and source hashes, row hashes, installation ids, identity counters).
**Restore (verified).** (i) Fresh database from `pg_restore` of the custom dump: fingerprint **identical** to the source (including baseline provenance, installation ids, trigger modes A/O, ownership, ACLs, sequence positions). (ii) Data-only restore into a database that already has the triggers: default mode fails on foreign-key ordering (unsupported); **`--disable-triggers` succeeds but silently downgrades the eight protection triggers from ALWAYS to ORIGIN** (everything else identical); **`PGOPTIONS="-c session_replication_role=replica"` data-only restore: identical to the source.** Documented procedure below.
**Logical replication (verified).** Publication/subscription of the source tables and evidence tables with the capture triggers ORIGIN on the subscriber: the replicated source change and the replicated evidence event arrive once each (event counts and data hash equal), no local capture fired, no failure rows, trigger modes unchanged. Protection triggers fire for local sessions and for replica-mode sessions (the apply worker's mode): UPDATE, DELETE, TRUNCATE all refused. Negative control: capture trigger set to ALWAYS on the subscriber produced a spurious local capture that collided on the identity value and wrote a false failure row (the reason capture stays ORIGIN). Intentionally omitted evidence (source tables replicated, evidence not): the subscriber's divergence check reported `unexplained_divergence` for the row. **Finding:** identity sequences are not replicated; after the subscriber had received events, its sequence lagged `max(seq)` and a first local write failed capture with 23505 (recorded as a capture failure, business write succeeded). Before a subscriber accepts writes (promotion) run `SELECT setval('group_obligation_events_seq_seq', (SELECT max(seq) FROM group_obligation_events)); SELECT setval('group_schedule_events_seq_seq', (SELECT max(seq) FROM group_schedule_events));` (verified: no failure afterwards).
**Recovery procedure.** Restore with `pg_restore` of a full (schema + data) dump into a fresh database, or data-only with `session_replication_role=replica`; never `--disable-triggers`. Afterwards run the post-restore check: trigger modes (`trg_*_immutable_row`, `trg_*_no_truncate` = `A`; capture triggers = `O`), `pg_get_userbyid(relowner)`, ACLs (no API role holds more than SELECT for `service_role`), function `proconfig` = `search_path=pg_catalog, public, pg_temp`, row counts and `md5(string_agg(e::text, '~' ORDER BY seq))` of both event tables against the pre-restore values, then `run_evidence_divergence_check()` (0 findings expected).
**NOT verified.** Supabase's own managed backup, point-in-time recovery and branch restore were not exercised (they operate on the hosted project, which was not touched); the Supabase-specific behaviour of restoring evidence tables there is **unverified**. A same-cluster `DROP SUBSCRIPTION` hung in the harness (a known same-cluster artefact, unrelated to Stage 1; the cluster was stopped).

### 15.3 Hosted RPC fail-closed verification (workstream 3)
**Inspected.** Fail-closed (EV001) paths and their real callers: the two SQL RPCs that write the Emergency Fund tables (`process_emergency_fund_debt_voluntary_repayment`, `process_group_payout_with_debt_repayment`), and the three fail-closed trigger functions through the statement shapes their callers use: `goe_ef_capture_debt` (debt upsert in `emergencyFundDebt.ts`, error checked and logged), `gse_capture_cycle` (openCycle insert, cycle delete, slot-swap updates in `payoutEngine.ts` — checked, with undo), `gse_capture_member` (activation / migration / renewal position writes).
**Method.** Failure injection on the real PostgreSQL engine against a copy of the actual schema, functions and data (`~/chiuba-tools/s1repl/rpc_failclosed.sh`, `trigger_failclosed.sh`; outputs saved beside them). Chiuba-dev was not used for injection (injecting into hosted evidence tables is not safe); it was used for catalog checks and the M4 install. Each function was tested separately, with a before/after state digest over balances, ledger rows, debts, repayments, events and failure rows.
**Results per function (all: state digest identical after every failure, no partial evidence, no failure row on fail-closed errors).**
- `process_emergency_fund_debt_voluntary_repayment`: success writes ledger pair + repayment + status/repayment events together; ordinary evidence failure on the repayment event and on the earlier status event -> EV001, full rollback; genuine statement timeout (57014), genuine lock timeout (55P03), genuine `pg_cancel_backend` -> original error, full rollback; injected 40P01, 40001, 53200, 57P01 -> original error (after M4); retry after cause removed succeeds; `service_role` can call it and cannot write the evidence log directly.
- `process_group_payout_with_debt_repayment` (two debts): evidence failure on the second debt's event rolls back the first debt's repayment, the ledger and every balance; timeout / lock timeout / cancellation / injected classes as above; retry succeeds.
- `goe_ef_capture_debt`, `gse_capture_cycle` (recipient change, insert, delete), `gse_capture_member` (position assignment, flag clearing): ordinary failure -> EV001 and statement rolled back; genuine statement timeout and lock timeout, injected 40P01/40001/53200/57P01 -> original error, unchanged state. Capture-first counterpart: a failing `payout_recorded` capture does not block the payout bookkeeping and records one failure row.
**Defect found and fixed (M4; the migration's own comment refers to this as §14.8).** Before M4, the EF capture handlers relabelled out-of-memory (53) and shutdown (57) errors as EV001 "evidence capture failed" (still rolled back, wrong class). M4 replaces the two handlers with the shared `evidence_is_abort_condition()` test (M3). In-process tests `tests/evidence/ef-abort-conditions.isolated.test.ts` 10/10 incl. mutation; real-PG rollback restores the exact M1b bodies; applied to Chiuba-dev, bodies equal the tested ones, financials and evidence rows unchanged, divergence check 0 findings.
**Security finding (not changed).** `process_*` money RPCs on Chiuba-dev are SECURITY DEFINER with no fixed `search_path` and are executable by `anon` and `authenticated` (catalog only). See §15.5 and R-053. Stage 1's own functions are not affected (REVOKE + fixed search_path verified).
**Limits.** Deadlock, serialization and resource classes were injected (SQLSTATE raised), not produced genuinely; statement timeout, lock timeout and cancellation were genuine. Not run through hosted PostgREST.

### 15.4 Full contribution HTTP route tests (workstream 4)
`backend/tests/groupSavings/contribute-route.isolated.test.ts`, 12/12: mounts the REAL `/groups` router and handler, REAL rule engine, claim module and idempotency, over the in-memory database and ledger. Covers: success with exact money movement (wallet −1,100, pool +970, Emergency Fund +30, fee 100 to `chiuba_operating`, cycle row claimed then `paid_early`); genuine duplicate after payment -> 409 `alreadyContributed`; genuine concurrent duplicate (claim matches zero rows) -> 409, new transaction `failed`, no money, winner's claim untouched; database error on the claim -> 503 `CONTRIBUTION_TEMPORARILY_UNAVAILABLE`, no `alreadyContributed`, transaction `failed`, no money; retry with a new key succeeds once (same key replays the earlier failure), a further attempt is 409; capture-first evidence failure (the claim succeeds, route unchanged); timeout / lock timeout / cancellation / deadlock on the claim -> 503; plus the business-state cases in §15.5. Mutation checks (error as duplicate, transaction not marked failed, 503 claiming duplicate, duplicate answered 503) all detected; the new tests fail on the pre-change route (5 of 12). **Limits:** in-memory database, so PostgreSQL's behaviour under the Stage 1 trigger is proved separately (§14.7, real PostgreSQL); no HTTP through PostgREST, no real payment provider.

### 15.5 Business-state error handling (workstream 5)
New `backend/src/lib/bookkeeping.ts`: `runChecked()` (looks at the answer supabase-js returns instead of ignoring it, retries only idempotent writes, never a money movement) and `reportBookkeepingFailure()` (structured log + high/medium `bookkeeping_write_failed` system event with operation, `moneyMoved` true/false/"unknown", next step, ids).
| Operation | State transition | Before | Now |
|---|---|---|---|
| Contribution: release a failed attempt's stale claim (`groups.ts`) | claim -> NULL | unchecked; failure ended in a false "already contributed" | checked + retried; if it fails: 503 retry-later, nothing taken, reported |
| Contribution: cleanup after a thrown money movement (`groups.ts`) | tx -> failed, claim -> NULL | unchecked | checked + retried; persistent failure reported `needs_reconciliation`, `moneyMoved:"unknown"`; response unchanged |
| Contribution: paid bookkeeping (`groups.ts`) | tx -> success, member/group counters, cycle row -> paid | four unchecked writes | each checked + retried (absolute values, idempotent); member still told success; persistent failure reported (`needs_reconciliation` if the transaction stayed pending, else `retry_next_run`) |
| EF coverage claim (`payoutEngine.ts`) | claimed_at set | error read as "another worker" | error distinguished from zero rows; this run's claims undone (only rows carrying this run's timestamp), run stops with 503, retried next run; undo failure reported `needs_reconciliation` |
| EF disbursement success mark | tx -> success | unchecked | checked + retried; if it fails the cover STANDS (claim kept, no double cover) and is reported |
| EF cleanup after a failed transfer | tx -> failed, claims released | `.catch(()=>{})` swallowed returned errors | checked + retried, release conditional on this run's timestamp, failure reported `needs_reconciliation` |
| Missed detection: repair paid row, release dead claim, claim missed, member and group counters (`groupCycles.ts`) | as named | unchecked; claim error read as a race | each checked; claim error skipped for next run (not counted, nobody removed) and reported; failed release skips the row; counter write failure reported `needs_reconciliation` |
**Unchanged by design:** amounts, fees, split, ledger functions, idempotency, grace periods, removal threshold, EF policy, payout eligibility. **Tests:** `business-state-error-handling.isolated.test.ts` 16/16 + 5 in the route file; they fail on the pre-change code (4 + 5 + 5) and 5 mutation checks are detected (unconditional release, success-mark failure releasing the claim, claim error as race, etc.).
**Needs reconciliation before retry (not retried automatically):** a thrown money movement is ambiguous (the ledger functions are atomic, but a lost response looks like a failure); the route marks the transaction failed and releases the claim, as it always did. A transaction left `pending` after its money moved is reported, not auto-corrected.

### 15.6 Final Stage 1 continuity ledger
**Completed and verified (with evidence):**
- Evidence installed on Chiuba-dev (M1, M1b, M2a, M2b, M3, M4); divergence check 0 findings; financial counts and balance sum unchanged throughout.
- Divergence monitoring jobs, missed-run detection, paging fix: 15 tests + mutations; service_role execution on Chiuba-dev.
- Fresh-database restore identical; data-only restore with `session_replication_role=replica` identical; logical replication behaviour (origin capture, always protection, no duplicate capture, omitted-evidence detection) on a real cluster.
- Fail-closed behaviour per function (two RPCs, three trigger functions) on the real engine, including genuine timeout, lock timeout, cancellation.
- Contribution claim classification (Change A) and full route tests; business-state error handling with tests and mutations.
**Outstanding / unverified:**
- Supabase managed backup / PITR / branch restore of the evidence tables (hosted, not exercised).
- Genuine (not injected) deadlock, serialization and out-of-memory under the fail-closed paths.
- The monitoring jobs running under the live scheduler on a deployed backend, and an admin actually receiving the page on a device.
- Real-PostgreSQL integration of the business-state changes (they were tested on the in-memory database; the SQL behaviour underneath is the same statements).
- Catalog-state monitoring (R-050); finding acknowledgement (R-051); paging of bookkeeping failures (R-052).
**Deferred:** `EV001` caller change beyond the claim handler (other callers already check errors); making the EF capture functions derive inside their block (error class only, aborts either way); production deployment of anything.
**Founder decisions required:**
1. **R-053 (security, high):** authorise restricting EXECUTE and pinning `search_path` on the older money-moving RPCs (frozen Wallet & Ledger area) — currently executable by `anon`/`authenticated` on Chiuba-dev; confirm whether the API exposes them.
2. **R-052:** approve one new canonical ops event so bookkeeping failures page the admins (the registry is frozen).
3. Who owns the Ops dashboard and the page overnight (existing open item), and whether an hourly finding log growth (R-051) is acceptable.
4. Ambiguous thrown money movement (§15.5): confirm the existing "mark failed and release the claim" policy is acceptable or require a ledger check before releasing — a financial-policy choice, not changed here.

**Stage 1 is NOT declared closed.** Workstreams 1, 3, 4 and 5 passed their applicable gates on the evidence above; workstream 2 passed for everything that can be exercised off the hosted platform but its hosted-restore limitation is open; the founder decisions above are open.


## 16. Final closure phase (2026-10-31): ambiguous money movements, monitoring and alerting, database-function security, recovery, real-database verification

Scope and boundaries kept: Chiuba-dev and disposable local PostgreSQL 17.6 only; no production, no deployment, no live provider, VFD_MOCK_MODE and every feature switch unchanged, no commit or push, `supabase db push` never used, no balance, ledger entry, contribution, payout or customer record changed, no fee / grace / removal / Emergency Fund / eligibility policy changed, Trust, Group Health, Financial Identity and ranking untouched, no historical evidence rewritten.

### 16.1 Ambiguous money movements (highest priority)
**The rule now implemented ("the ledger decides, never the error")**, `backend/src/lib/moneyOutcome.ts`. A thrown ledger call resolves to exactly one of: **SUCCEEDED** (every expected immutable ledger entry exists), **FAILED** (no ledger entry AND the database itself refused: a PostgreSQL error code that proves the function ran and rolled back), **UNKNOWN** (anything else: a lost or unreadable answer, a partial or unreadable ledger). `ledger.ts` now throws `LedgerCallError` carrying the database code (message text unchanged) so a refusal can be told from a lost answer; connection (08), shutdown (57P01-03), I/O (58), internal (XX) and PostgREST (PGRST*) codes are treated as UNKNOWN. This is the rule transfers and withdrawals already followed (`ledgerInspection.ts`); contributions, payouts and Emergency Fund movements did not.
**Paths inspected where an exception could mark a transaction failed or release a claim:** (1) contribution (`routes/groups.ts`): failed + claim released on ANY throw, fixed; (2) payout (`payoutEngine.ts` catch): emitted `payout_failed` even when the money had moved, fixed; (3) Emergency Fund cover transfer: released its claims on any throw, and ALSO on an error after the transfer had succeeded (e.g. the event emit), fixed; (4) Emergency Fund voluntary repayment (`emergencyFundDebt.ts`): marked failed on any throw, fixed. Already ledger-based, not changed: wallet transfer (`inspectLedgerEntries`), airtime/data/bill (the same rule inline, per its own comment). **Not re-audited in this pass and not changed:** deposit and webhook flows, withdrawals and admin refunds, which depend on provider confirmation; whether the provider supports status lookup or idempotency is not verified and was not assumed (VFD work is on hold).
**Behaviour.** SUCCEEDED: carry on as completed from the ledger (balances read from the entries). FAILED: as before (transaction failed, claim released, retry allowed). UNKNOWN: the transaction stays `pending`, the claim stays in place, it is flagged (`requiresManualReview`, an `operational_outcomes` pending_review row), reported (`contribution.outcome_unknown`, needs_reconciliation), the member is told it is being checked (202) and nothing is repeated; a same-key retry replays the pending state, a new-key retry is refused by the held claim, and for a group with no cycle record (no claim to protect it) a new pre-check on the pending transaction itself blocks the second movement. Payout and Emergency Fund cover: UNKNOWN keeps the claims, stops the run (no false `payout_failed`), and the existing ledger-based payout resume (`decidePayoutResume`) completes a payout whose money moved.
**Resolution: `backend/src/lib/groupMoneyReconciliation.ts`, scheduled job `group_money_outcome_reconciliation` (every 10 minutes, in the existing scheduler, essential/paged).** Only transactions pending longer than a 10-minute lease are considered (the API's statement timeouts are seconds, so no statement can still commit), and only those created within the last 14 days. Ledger complete -> marked successful by compare-and-set (recorded exactly once) and the cycle row marked paid from the LEDGER time; no ledger entry -> marked failed by compare-and-set and only its own claim released (for a cover, exactly the obligations it recorded); some entries or an unreadable ledger -> left untouched and the job fails (pages). It never calls a ledger function, a provider, or edits a ledger entry. Every resolution adds an `operational_outcomes` row; the original attempt, the flag and the resolution all remain.
**Tests.** In-memory: `money-outcome.isolated` 22, `ef-repayment-outcome.isolated` 5, `contribute-route.isolated` 24 (route level), `business-state-error-handling.isolated` 23; 9 mutation checks (lost answer treated as failed, posted ledger ignored, partial entries failed, lease ignored, foreign claim released, unknown releasing claims, payout_failed on unknown, unknown falling to the failed branch, repayment unknown marked failed) all detected. **Real PostgreSQL through PostgREST with a fault-injecting proxy** (`money-outcome.live`, 16 tests, see 16.5): success; two simultaneous requests (exactly one 201 and one genuine 409, one set of ledger entries); a real database error on the claim (503); a genuine statement timeout (503); a LOST RESPONSE AFTER COMMIT (the database committed, the answer was dropped: recorded as success from the ledger, money moved once); a request lost BEFORE the database (UNKNOWN: 202, claim holds, retry refused, reconciliation later fails it and releases the claim, member then pays); a process dying after the movement before the status update (reconciliation records success once, second run changes nothing); an inconclusive partial ledger (left, claim held, reported); Emergency Fund lost response, unknown and reconciliation; the historical backlog left untouched. Live mutation checks (lost answer treated as failed; claim error read as a race) detected.
**Money-integrity findings.** (a) Chiuba-dev holds **38 old pending Emergency Fund repayments that DO have ledger entries (money moved, status never recorded) and 17 old pending contributions with no ledger entry** (created 2026-08-01 to 2026-10-09). The new job deliberately does not touch them (they are outside its 14-day window; it counts them as `backlog`); settling them is a one-time reviewed action (founder decision). (b) A recovered contribution is correct in the ledger, the transaction and the cycle row, but the member and group counters (total contributions, amount, on-time streak) are NOT incremented, because they are accumulated from values read at request time and cannot be re-applied exactly once from a recovery job (founder decision on a recompute policy). (c) The reconciler cannot distinguish a never-attempted pending claim from a lost one, so it fails it after the lease; that is correct for the database-atomic movements covered here and would NOT be safe for provider-backed movements, which it deliberately excludes.
**Intelligence-integrity implications.** `contribution_failed` and `payout_failed` are now emitted only for CONFIRMED failures, so notifications and any later behaviour or Trust input are no longer fed a failure for a movement that happened or is unresolved; the Stage 1 obligation log records the resolved payment from the ledger time (its validation flags still show an inconsistency honestly, for example a cycle row paid while its transaction stayed pending). Recovered contributions are under-counted in the member counters (see (b)); nothing is recomputed or back-filled here.

### 16.2 R-052: persistent bookkeeping failures reach an administrator (closed)
Reuses the existing architecture; **no new notification event, so the frozen registry is untouched.** `backend/src/lib/bookkeepingWatch.ts`: job `bookkeeping_failure_watch` (every 15 min) fails, and so pages the active ops admins through the existing scheduler path (`scheduled_job_failure_alert`, throttled to one page per job per 6 hours, with the earlier fix that a page that reached nobody does not consume the throttle), while an OPEN `bookkeeping_write_failed` system event needs a person (any needs_reconciliation failure, or a retry_next_run failure not healed in 2 hours). Job `bookkeeping_failure_escalation` (hourly) is a separate job with its own throttle, so it pages AGAIN when a failure is unacknowledged for 24 hours. Acknowledgement is the existing `PATCH /system/events/:id/status` (`manage_system`); the real statuses are open / investigating / resolved and only open pages. The pages carry counts, operation names, ages and record ids only, never the error text (tested with planted secrets). Missed runs: each job checks the other ran recently. Failure to read the events is a failed job, never clean.
Tests: `bookkeeping-watch.isolated` 14 (delivery, no active admin, provider failure, repeat/duplicate prevention, acknowledgement and recovery, escalation, unreadable log, missed run, fresh start, read-only) with 5 mutation checks detected; `monitoring.live` (real PostgreSQL and the real scheduler, 10 tests). **Limits:** it pages ALL active admins (there is no role for "accountable administrator"; who that is, is a founder decision); a page reaches a person only if the notification pipeline delivers (proved up to the `events` table here; device delivery is `scripts/verify_admin_alert_delivery.ts`'s job, not re-run); if the whole scheduler process stops, none of these jobs run, so an external heartbeat is still needed.

### 16.3 Divergence monitoring: defect found and fixed (M5)
The real-database monitoring test found that the member divergence check (M2b) treated every member created after installation as an unexplained divergence (the column defaults to 0, the check expected NULL), which would have paged the admins every hour. **Migration M5 `20261031110000_evidence_member_default_state`** (rollback `supabase/proposed/20261031110000_evidence_member_default_state.down.sql`) replaces that one function body. Tested in-process (6 tests: defect reproduced before, fixed after, drift and known capture failures still reported, rollback exact) and on a real cluster; **applied to Chiuba-dev** (history 171), body hash equals the tested one, 0 findings, financials unchanged. The same investigation shows M2b's member baseline covered all 2,922 members on Chiuba-dev (the column default makes "has a payout amount" always true), harmless but broader than designed. Also confirmed on real PostgreSQL: the evidence checker runs under `service_role` in 1.4 s on Chiuba-dev, a seeded divergence is reported and paged through the real event path, a recorded capture failure is reported apart, a checker that cannot run is reported as `CHECKER_FAILED` and never clean, an overlapping run is skipped by the database lock, and the watchdog detects a missed execution.

### 16.4 R-053: database function security (originally PROPOSAL ONLY; APPLIED to Chiuba-dev 2026-10-31, see §18 and the STATUS CORRECTION 2026-11-17 below)

> **STATUS CORRECTION 2026-11-17:** every statement in this section and in the sections quoting it ("NOT applied", "awaiting approval", "the R-053 security exposure is open") describes the state on 2026-10-31 before approval. R-053 was approved and applied the same day (register D-S1-R1) and re-verified on the live catalog 2026-11-17. Later sections of this document (§18 status summary) already say so; this note exists so no reader takes the earlier text as current.
**Finding (verified):** on Chiuba-dev **43 functions in `public` are executable by PUBLIC, anon and authenticated; the Data API exposes them.** Proof without calling anything that writes: `verify_ledger_chain_integrity` (read-only) answered HTTP 200 to the public anon key, while a nonexistent function answered 404. Nine are money-moving (`process_ledger_credit`, `process_ledger_debit`, `process_wallet_transfer`, `process_group_contribution_split`, `process_group_payout_with_debt_repayment`, `process_emergency_fund_debt_voluntary_repayment`, `process_platform_fee_charge`, `process_platform_fee_reversal`, `process_platform_expense`), ten create or delete accounts or change membership and leadership (including `delete_user_account`, `create_user_onboarding`, `admit_member_atomic`, `join_group_atomic`, `create_group_with_pool`, `transfer_group_leadership_atomic`); none checks who the caller is. 19 of the 33 SECURITY DEFINER functions have no fixed `search_path`; all are owned by `postgres`. Default privileges give every NEW function the same exposure. Role settings seen: `anon` statement_timeout 3 s, `authenticated` 8 s, `authenticator` 8 s / lock_timeout 8 s, **`service_role` none** (the backend's role has no statement timeout). No money function was called with the anon key; nothing was exploited. Exploitability still needs valid ids (UUIDs of accounts and transactions), which are not secret to a signed-in user, so this is treated as high severity.
**Callers and minimum roles:** the only client is `backend/src/lib/supabase.ts` (service_role); the mobile app has no `createClient` and no `.rpc(` (checked under `src/`); no RLS policy, column default or view depends on a public function (checked in `pg_policies`, `pg_attrdef`, `pg_rewrite`); trigger functions need EXECUTE only when the trigger is created, not when it fires. Minimum role: `service_role` (and the owner).
**Proposed migration** `supabase/proposed/20261031120000_restrict_function_execute.sql` and rollback `.down.sql`: snapshot every function's grants and search_path into `ops_function_acl_snapshot`; REVOKE EXECUTE from PUBLIC/anon/authenticated on every public function; `service_role` keeps EXACTLY what it had (14 functions it was deliberately denied, such as the Stage 1 evidence internals, stay denied: an earlier draft that granted it everything was caught by the tests and fixed); pin `search_path = pg_catalog, public, extensions, pg_temp` on the SECURITY DEFINER functions that have none (`extensions` because `digest()` lives there; `public` cannot be written to by anon or authenticated, and temp objects come last); change the `postgres` role's default privileges so future functions are not exposed (a schema-level revoke alone cannot remove the global default: found by test); abort the whole migration if anything stays exposed or `service_role` would lose access. **Search-path hijack assessment:** through the Data API a caller cannot run arbitrary SQL, `public` is not writable by API roles, but `anon` has TEMP privilege and 19 definer functions resolved names through the caller's path; low practical exploitability, fixed by the pin regardless.
**Tests (nothing applied to Chiuba-dev):** `tests/security/function-execute-proposal.isolated` 9 on a real PostgreSQL engine (before/after privileges, backend role still works, anonymous refused by the database, trigger functions keep firing for every role, future functions not exposed, snapshot kept out of the API, rollback restores exact effective grants, fail-safe refusal, no data statements); applied to a full local copy of the Chiuba schema (76-82 functions): API-role EXECUTE 56/56 -> 0/0, `service_role` 62 -> 62, unpinned definers 19 -> 0; the **whole live suite (26 tests) passes as the backend's role with it applied**; an anonymous call is refused (`42501 permission denied`, HTTP 401); a 20-call differential smoke test of the 19 re-pinned functions gives identical results before and after, and success-path calls of the hash-computing functions (`process_ledger_credit`, `process_platform_fee_charge`, `process_platform_expense`) are identical; rollback restores the original digest exactly. **Not exercised:** the success path of every one of the 19 functions (several stop at argument validation with the fixtures available); `rls_auto_enable` / event-trigger behaviour on the hosted project. Apply only after the founder's explicit approval, in a quiet window, then run `stage1_protection_verification.sql`.

### 16.5 Real-PostgreSQL integration verification
Stack (disposable, local only; `~/chiuba-tools/s1live/run_live_s1.sh`): PostgreSQL 17.6 database `evid_test` = a copy of the Chiuba schema, functions and data plus all Stage 1 migrations -> PostgREST -> a local proxy that can drop a request before the database or drop the answer after the database committed. The live-suite guard (`tests/setup.live.ts`) accepts only local addresses and it refused nothing here; Chiuba-dev is on its denied list. The **real** route, claim logic, ledger wrappers, reconciliation job, missed-contribution job, payout engine, scheduler and alert hand-off run against it; only side-effect services (notifications, scoring triggers) and the rule engine are stubbed in the contribution file.
| Test file | Tests | Engine |
|---|---|---|
| `groupSavings/money-outcome.live` | 16 | **real PostgreSQL** via PostgREST |
| `reconciliation/monitoring.live` | 10 | **real PostgreSQL**, real scheduler and alert path |
| `evidence/*` (7 files) | see ledger | real PostgreSQL engine in-process (PGlite) |
| `groupSavings/*.isolated`, `reconciliation/*.isolated`, `security/function-execute-proposal.isolated` | see ledger | in-memory fakes, except the last (PGlite) |
Verified on real PostgreSQL: contribution claim acquisition and release; concurrent duplicate; real database error and real statement timeout on a claim (503, never "already contributed"); paid-status writes failing (a trigger raises) with the missed-contribution job later repairing the row as PAID, never missed; the transaction success mark failing persistently, escalated and later settled from the ledger; missed-contribution claim error vs two overlapping runs (counted once); Emergency Fund coverage claim error (503, nothing claimed, next run covers once), lost response and unknown transfer; reconciliation; the divergence monitor, watchdog, bookkeeping alerting, overlap lock and no-admin case. **Known flake:** one live run (immediately after enabling function-call tracking and killing PostgREST's pooled connections) had 1 of 26 fail; it passed on the immediate re-run and in three other full runs; the cause was not isolated.

### 16.6 Backup, point-in-time recovery and protection verification
**Chiuba-dev (`pjvspgmciblnmmulkena`, eu-west-1, ACTIVE_HEALTHY), read-only facts from the Management API:** `pitr_enabled: false`; `walg_enabled: true`; **no physical backups listed**; the CLI's only restore command (`supabase backups restore`) restores to a point in time and therefore **cannot be used on this project today**. Retention and plan limits are not shown by the API/CLI and are unknown. `supabase db dump` needs Docker (not installed) and the database password (not available), so a hosted logical dump was not taken. **Nothing hosted was restored and no managed recovery is claimed to work.** What IS verified (fresh restore, data-only restore and logical replication on disposable clusters) is in section 15.2. **Runbook** if recovery is ever needed: (1) enable PITR or a managed backup plan (a plan decision; until then the only recovery source is a logical dump, and the project's last known one predates Stage 1); (2) restore into a NEW database, never over the live one; (3) with a logical dump use a full `pg_restore` (or data-only under `session_replication_role=replica`, never `--disable-triggers`); (4) before any write: run `supabase/proposed/stage1_protection_verification.sql` (43 read-only checks: trigger modes A/O, ownership, privileges, RLS, search_path, baseline provenance, identity counters), then `run_evidence_divergence_check()`; (5) after a promotion or restore, advance the identity counters past `max(seq)` (section 15.2); (6) any FAIL means do not accept writes.
**Protection verification procedure (new):** that script is the reliable check for trigger modes and the other critical controls. On Chiuba-dev: **42 PASS, 1 FAIL (the R-053 exposure above)**. Against the scratch copy it detected all six deliberate tamperings (protection trigger downgraded to origin, capture trigger set to always, protection trigger dropped, an internal function granted to `service_role`, RLS switched off, an API role granted write on the log) and returned to 0 non-R-053 failures after each was undone. It is run by hand; R-050 (scheduled automatic version) remains a recommendation.

### 16.7 Files changed in this closure phase
New: `backend/src/lib/moneyOutcome.ts`, `groupMoneyReconciliation.ts`, `bookkeepingWatch.ts`; `supabase/migrations/20261031100000_evidence_ef_abort_conditions.sql` (M4), `20261031110000_evidence_member_default_state.sql` (M5); `supabase/proposed/` rollbacks for both, `20261031120000_restrict_function_execute.sql` + `.down.sql` (NOT applied), `stage1_protection_verification.sql`; tests listed in 16.1-16.5 plus `tests/evidence/ef-abort-conditions.isolated.test.ts` and `member-default-state.isolated.test.ts`. Modified: `backend/src/lib/ledger.ts` (error class only), `ledgerInspection.ts` (generalised the review flag), `routes/groups.ts`, `lib/payoutEngine.ts`, `lib/emergencyFundDebt.ts`, `lib/groupCycles.ts`, `lib/scheduler.ts` (five jobs: `group_money_outcome_reconciliation`, `bookkeeping_failure_watch`, `bookkeeping_failure_escalation`, `evidence_divergence_check`, `evidence_divergence_watchdog`), `lib/jobAlerting.ts`, `tests/helpers/fakeMoney.ts` (a coded-error switch and a lost-answer-after-commit hook, backward compatible), `tests/transactions/group-savings-core.test.ts` (two tests updated to the new rules, see §17), `tests/evidence/harness.ts`, `tests/isolation-manifest.json`, this document and `docs/RECOMMENDATIONS.md`. **Migrations applied to Chiuba-dev in this phase: M4 (history 170) and M5 (history 171). Nothing else.** Chiuba-dev after: evidence rows unchanged (10,879 obligation events), balance sum 190,237,408, 0 findings.


## 17. Stage 1 continuity ledger (updated 2026-10-31, end of the final closure phase)

**Final regression for this phase (focused batches, run once at the end; nothing skipped):**
| Batch (run in the foreground, once, at the end) | Files | Tests | Result |
|---|---|---|---|
| `tsc --noEmit` | - | - | clean |
| `tests/groupSavings` (in-memory fakes) | 26 | 498 | all pass |
| `tests/reconciliation` (in-memory) | 10 | 158 | all pass |
| `tests/reliability` | 9 | 126 | all pass |
| `tests/guard` (isolation manifest) | 1 | 24 | all pass |
| `tests/security` (incl. the R-053 proposal on a real engine, PGlite) | 2 | 27 | all pass |
| `tests/transactions` | 11 | 223 (+6 expected-fail, unchanged) | all pass after updating 2 tests, below |
| `tests/recovery`, `tests/utilities` | 2 + 3 | 34 + 134 | all pass |
| `tests/migration`, `tests/treasury`, `tests/devEdition`, `tests/dashboard` | 1 + 1 + 2 + 8 | 61 + 3 + 20 + 91 | all pass |
| `tests/evidence` (real PostgreSQL engine in-process) | 7 | 107 | all pass |
| LIVE, real PostgreSQL via PostgREST: `money-outcome.live` + `monitoring.live` | 2 | 26 | all pass (separate stack, see below) |

Two tests in `tests/transactions/group-savings-core.test.ts` had to be updated because they encoded the OLD behaviour, not because anything broke: (1) "the ledger failing mid-contribution" injected a plain thrown error and expected `failed + claim released`; a plain thrown error is now UNKNOWN by design, so the test now injects a database refusal (`faults.ledgerDbCode = "P0001"`); (2) "a member who PAID but whose cycle row was left pending" injected ONE failed write; the new retry absorbs a single transient failure, so it now injects a persistent failure (calls 2 and 3). Directories with no isolated tests (`tests/notification`, `tests/rules`, `tests/capitalIntelligence`, `tests/systemIntegration`, `tests/crossAccountIntelligence`) are live-only and were not run (they need a hosted project). A first attempt to run the groupSavings directory as a detached background job stalled (a harness artefact: every file passes alone and the directory passes in the foreground); no test was skipped.
Real-PostgreSQL files in that run: `money-outcome.live` (16) and `monitoring.live` (10) are run separately with `~/chiuba-tools/s1live/run_live_s1.sh` (they need the local PostgreSQL + PostgREST + proxy stack): **26 of 26 pass**, repeated in three full passing runs, with one other full run failing 1 of 26 (flake, not isolated; it passed on the immediate re-run). The evidence files run on a real PostgreSQL engine in-process (PGlite); the rest of the group-savings and reconciliation files run over in-memory fakes and are labelled as such in §16.5. Tests NOT run: nothing was skipped on purpose; the three SQL scripts used for real-cluster evidence (`rpc_failclosed.sh`, `trigger_failclosed.sh`, `real_pg_m3.sh`, restore and replication scripts) are not part of `npm test` (they need local clusters) and their outputs are saved in `~/chiuba-tools/`.

### Completed and verified (with test evidence)
- Stage 1 evidence installed on Chiuba-dev (M1, M1b, M2a, M2b, M3, M4, M5); divergence check 0 findings; balances, ledger and evidence rows unchanged by this phase.
- "The ledger decides, never the error" for group contributions, payouts, Emergency Fund covers and repayments: unit, route and real-PostgreSQL tests including a lost answer after commit, a request lost before the database, a process dying after the movement, concurrent duplicates, partial ledgers, reconciliation both ways, claim protection until resolution, no duplicate ledger entries or payouts; mutation-checked.
- Reconciliation job: leased, windowed (14 days), compare-and-set, ledger-only, never repeats a movement; backlog counted, not touched.
- R-052 closed (watch, escalation, acknowledgement, repeat handling, no-admin and provider-failure cases) in memory and on real PostgreSQL with the real scheduler.
- Evidence divergence monitoring end to end on real PostgreSQL; the M5 defect found and fixed.
- R-053 findings verified on Chiuba-dev; the proposal and rollback verified on a full local copy and in-process.
- Protection verification script: 42/43 PASS on Chiuba-dev (the one FAIL is R-053), detects all six tamperings.
- From §15: fresh-restore identity, data-only restore under replica role, logical replication behaviour, per-function fail-closed behaviour.

### Implemented but not fully verified
- Business-state error handling and the ambiguous-outcome changes are verified on real PostgreSQL through PostgREST for the paths above, but NOT under a real hosted PostgREST / gateway, real network timeouts, or load.
- The five new/changed scheduler jobs run in a test harness (`triggerJobNow`), not as a deployed backend on cron; paging was proved to the `events` table, not to a device.
- Re-pinned `search_path` for the 19 SECURITY DEFINER functions: equivalence shown by a 20-call differential test and three success paths, not by exercising every function's success path.
- Applied-to-Chiuba-dev migrations M4 and M5 were tested on scratch and verified by catalog after applying; their behaviour under hosted PostgREST was not exercised.

### Awaiting approval
- **R-053 migration** (restrict EXECUTE, pin search_path, safer defaults): proposal + rollback ready, NOT applied.
- One-time settlement of the historical pending backlog on Chiuba-dev (R-054).
- A new migration for scheduled protection verification (R-050) and finding acknowledgement (R-051).

### Deferred
- Provider-backed money movements (deposits, withdrawals, bills, webhook credits): outcome classification waits on verified provider status lookup / idempotency (R-059; VFD on hold).
- Counters for recovered contributions (R-055); on-call routing (R-057); `service_role` statement timeout (R-058).
- Production deployment of anything.

### Outstanding risks
- **Chiuba-dev's database functions are callable by anyone with the public anon key (R-053)** until the proposal is approved and applied; production exposure is unknown and should be checked the same way before launch.
- No managed recovery exists on Chiuba-dev (PITR off, no physical backups listed); hosted restore is untested and cannot be run with the tools available; a logical dump needs Docker and the DB password.
- If the scheduler process stops, no monitoring or paging job runs (R-056).
- Pages go to all active admins; nobody is named as accountable (R-057).
- Recovered contributions are not reflected in the member/group counters (R-055).
- 38 + 17 historical pending movements on Chiuba-dev are unresolved (R-054).
- The money-outcome logic covers database-atomic ledger movements only.

### Founder decisions required
1. **Approve (or amend) the R-053 migration**, and the quiet window to apply it; confirm production is checked the same way before launch.
2. **Backup plan:** enable PITR / managed backups (plan decision) so recovery is possible at all, or accept the logical-dump-only position.
3. **Who is the accountable administrator** for operational pages, and the overnight cover (R-057); and an external heartbeat provider (R-056).
4. **Historical backlog:** approve a one-time reviewed settlement (R-054).
5. **Recovered-contribution counters:** whether to recompute the member/group counters from the ledger for affected members (R-055).
6. **Thrown-money policy** is now implemented as "ledger decides"; confirm that "no ledger entry after a 10-minute lease means failed" is acceptable for database-atomic movements (it is NOT applied to provider-backed ones).

**Stage 1 is NOT declared closed.** The evidence-protection and financial-safety requirements are verified for what they cover, but the R-053 security exposure is open, hosted recovery is unavailable and untested, accountability for operational pages is undefined, and the items above await your decision or approval.


## 18. Review phase (2026-10-31, read-only): security approval, reconciliation preview, backup blocker, operational accountability
Nothing was applied, settled, released, changed or retried in this phase. Deliverables: `docs/stage1-review/R053_APPROVAL_PACKAGE.md` (+ `r053_function_inventory_43.csv`), `docs/stage1-review/RECONCILIATION_AND_RULE_REVIEW.md` (+ `pending_reconciliation_55_records.csv`), and the new blocker section 8 of `docs/BACKUP_AND_RECOVERY_RUNBOOK.md`.

### 18.1 Corrections to earlier statements (found by the record-level review)
- The 38 old pending Emergency Fund repayments are **22 with a complete, unique, matching ledger movement and 16 with no ledger entry and no repayment row** (the previous report said all 38 had ledger entries). The 17 pending contributions have no ledger entry. So the job would settle 22 as success and 33 as failure; nothing is unresolved or inconsistent.
- Effective database limits for the backend: `authenticator` carries statement_timeout 8 s and lock_timeout 8 s; `service_role` has no setting of its own and, when PostgREST switches to it, inherits the session's 8 s limits (R-058's premise that service_role is unbounded was wrong for the database side). The CLIENT side has no deadline for writes (`resilientFetch.ts` passes POST/RPC through untouched), which is what weakens the ten-minute lease (RECONCILIATION_AND_RULE_REVIEW.md section C).
- Chiuba-dev's ledger already contains 3 duplicate (transaction, account, direction) triples (pre-hardening test data) and has no unique constraint to prevent more.

### 18.2 Operational accountability: what exists today
**Paging path (verified in code):** an essential scheduled job returns failure → `scheduler.ts pageIfEssential` (only for jobs in `ESSENTIAL_JOBS`) → `alertOpsAdmins("scheduled_job_failure_alert")` → one event per row of `admin_users` with `is_active = true` → `events` → the notification pipeline (RT-09, priority **critical**: push, then SMS, then WhatsApp escalation with quiet-hours bypass) → the person's device. Chiuba-dev has 111 `admin_users` rows, **59 active**: a page there goes to 59 people. The message names the job only; the detail is in the Ops dashboard. Throttle: one page per job per 6 hours, held in the process's memory (a restart can re-page; a page that reached nobody does not consume it). Independent record: every job failure also raises a `scheduled_job_failed` system event and a `scheduler_runs` row.
**Acknowledgement and escalation today:** bookkeeping failures only (open / investigating / resolved via `PATCH /system/events/:id/status`; escalation page after 24 hours unacknowledged). **Other job-failure pages cannot be acknowledged or silenced; they repeat every 6 hours until the job succeeds.** There is no on-call rota, no role for "accountable administrator", no second-level escalation to a named person, and no record of who saw a page. The dashboard's \`getSchedulerStatus\` and run history show each job's latest run.
**Scheduler heartbeat:** none external. \`GET /health\` probes the database only and \`GET /health/live\` only proves the process is up; neither reflects whether the scheduler is firing. Every monitoring and paging job runs inside the same single process (node-cron), so if the process or its host stops, **nothing pages**. The production boot gate already requires the attestation \`uptime-monitor-configured\` (an external monitor on \`/health\` at least every minute that alerts a named person, and the host restarting on \`/health/live\`), but no such monitor, service or named person exists.
**Infrastructure already available:** the two health endpoints; \`scheduler_runs\` (status, start, duration) and the jobs that already run every minute (\`event_processing\`, \`notification_dispatch\`, \`statement_generation\`) or every two minutes; \`getSchedulerStatus()\` for the dashboard; the critical-tier notification ladder; \`admin_users\`; the attestation gate. **Not available (and not created here):** an external uptime or dead-man's-switch service, an account for one, an on-call rota, a named accountable person or deputy, a separate channel that does not depend on the platform (for example a monitor that emails or calls a person outside it).
### 18.3 Heartbeat design (proposal, nothing built)
(1) Add a read-only \`GET /health/scheduler\` that answers 503 unless some every-minute job has a \`scheduler_runs\` row started within the last 3 minutes (and the process is not draining); (2) point the external monitor required by the attestation at \`/health\` AND \`/health/scheduler\`, alerting a named person by a channel outside the platform; (3) optionally have one every-minute job call an external dead-man's-switch URL so the absence of calls pages someone even if the whole host is down. Needs from the founder: the monitoring service and its account, the named recipient(s), and who restarts the host. **Do not invent names:** the roles to fill are accountable administrator (paged first), deputy, and escalation contact; the number of people paged should shrink from "all active admins" to those roles.

### 18.4 Items added to the continuity ledger by this review
- **Awaiting approval:** R-053 package (with the event-trigger exclusion and the matrix test recommended before applying); one-time settlement of the 22 + 33 pending movements; choice of ten-minute-rule option; counter recompute policy; review of the 3 duplicate ledger triples.
- **HIGH-PRIORITY PRE-LAUNCH BLOCKER (founder decision recorded: subscribe before launch):** managed backups + PITR, independent encrypted logical backups, and a verified restoration including balances, ledger integrity, Stage 1 evidence, trigger modes, permissions and function security: `docs/BACKUP_AND_RECOVERY_RUNBOOK.md` section 8. **Not complete until the subscribed production environment is configured and a restoration is verified.** Real customer financial operations must not launch before it.
- **Outstanding risks added:** stalled-request race behind the ten-minute rule; no external heartbeat; pages go to all active admins; ledger has no uniqueness constraint.

## 19. Focused verification phase (2026-10-31): permission matrix, transaction-status guard, second review of the pending records
Full write-up: `docs/stage1-review/FOCUSED_VERIFICATION_PHASE.md` (+ `PENDING_SECOND_REVIEW.md`, `pending_second_review_55_records.csv`). Nothing was applied, settled, changed or committed; Stage 2 not started.
- **R-053:** the 43-function permission matrix now exists as a real-PostgreSQL test (`tests/security/function-permission-matrix.live.test.ts`, 11/11) on a local database whose function bodies, ACLs and `search_path` equal Chiuba-dev's (parity 76/76). Anonymous and authenticated refused for all 42 swept functions; `service_role` keeps access and every function behaves identically before and after; `rls_auto_enable` excluded; default privileges and exact rollback verified; Auth hooks, database webhooks and Edge Functions inspected read-only (none exist; dashboard hook settings still to be eyeballed once). Still NOT applied.
- **Delayed-request race:** designed (not applied) as additive guard functions with a transaction row lock (`supabase/proposed/20261031130000_transaction_status_guard.sql`), 13/13 real-PostgreSQL tests incl. simultaneous requests and reconciler-versus-mover contention. Adoption requires approval to touch frozen call sites.
- **Pending records:** all 55 are test data on direct evidence (22 success / 33 failed, 2 claims); unsettled.
- **Counters:** 48 test members exactly one contribution short; settlement does not change them; recompute optional.
- **Duplicate ledger triples:** one genuine double `mfb_mirror` credit (withdrawal, 2026-08-05) and one hand-tested fee transaction; a blanket unique index would be wrong; `movement_key` + report-only check proposed.
- **Heartbeat:** plan only (`/health/scheduler`, optional dead-man's-switch ping, role-based paging).
- **Newly noticed:** the 10-argument `create_group_with_pool` is uncallable (ambiguity with the 11-argument overload).
- **Ledger (updated):** awaiting approval: R-053 apply; guard adoption; settlement of 55 test records; ten-minute-rule option; counter policy; `movement_key`; heartbeat inputs. **Backup/PITR remains the HIGH-PRIORITY PRE-LAUNCH BLOCKER (decision recorded; not complete).**

## 20. Final remediation (2026-10-31)
See `docs/stage1-review/FINAL_REMEDIATION_REPORT.md`. Applied to Chiuba-dev: R-053 (`20261031120000`), transaction-status guard (`20261031130000`), ledger movement key and repeated-movement report (`20261031140000`); backend integrated with the guarded wrappers and the atomic failure close; 54 of 55 pending test records resolved individually, 1 left and reported; counters, Trust, Group Health and ranking untouched. Backup/PITR remains the open pre-launch blocker (no managed backup exists; local restore rehearsal only). Stage 1 closure is recommended only after the founder decisions and a real restoration.

## 21. Final outstanding items (2026-10-31, later)
See `docs/stage1-review/FINAL_OUTSTANDING_ITEMS_REPORT.md`. Admin dissolve refunds now use real `refund` transactions with deterministic keys, the guarded atomic transfer and the ledger-decides rule; the group is dissolved only when every refund is recorded (`lib/adminGroupDissolution.ts`, live test `tests/groupSavings/admin-dissolve-refund.live.test.ts`). Orphan record resolved (it never had a user). MFB mirror duplicate and the 10 ledger-less success contributions documented and left visible. Hosted backup/restore tooling prepared (`scripts/backup/`), not executed. VFD protection assessed, not built.

## 22. Stage 2 pointer (2026-11-01)
Decision snapshots build on this evidence layer (append-only pattern, ENABLE ALWAYS triggers, SECURITY DEFINER writers, no API-role privileges). They read the ledger-independent stored scores and counters; they do not yet read the obligation log. See `docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md`. Stage 1 launch blockers remain open (`docs/FOUNDER_DECISION_REGISTER.md` section A).

## 23. Launch blockers carried forward (2026-11-01)
Hosted backup + restoration, provider-backed first-debit protection and the outstanding VFD requirements remain OPEN; see `docs/FOUNDER_DECISION_REGISTER.md` section A and `docs/PRODUCTION_READINESS.md`. Stage 2 (decision snapshots) did not close or move any of them.
