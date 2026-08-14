# Capital Intelligence — Methodology (Phase 1, built 2026-08-12)

Additive intelligence/evidence layer over the existing immutable ledger. Never writes to `ledger_entries`/`transactions`/`accounts` — reads them only, via foreign keys. Scoped to `owner_type='user'` accounts in this v1 (group pool/EF accounts are out of scope, enforced both in the calling code and inside the RPC itself).

## Fungibility & attribution methodology

Money is fungible — no specific naira note is "tracked." Capital Intelligence estimates which inflow funded which outflow using **deterministic FIFO** (first-in-first-out) matching, the same methodology as inventory costing: each credit becomes a "lot" with a `remaining_amount`; each debit consumes the oldest open lot(s) first, splitting across multiple lots or multiple debits as needed. This is a chosen, documented estimation convention — reproducible and auditable, never presented as literal fact about which money moved where.

## Schema

- `capital_lots` — one row per credit ledger entry (`source_classification`, `original_amount`, `remaining_amount`, `credited_at`).
- `capital_deployments` — one row per lot-to-debit match (`amount_allocated`, `dwell_time_seconds`, `destination_classification`, `destination_subclass`).
- `capital_intelligence_cursor` — per-account bookmark, the sole serialization point (locked via `SELECT ... FOR UPDATE` for the duration of each ingestion call).
- `capital_retention_metrics` — nightly rollup (dwell time percentiles, % retained, deployment velocity/fragmentation) per user per window.

All four tables carry the same service-role-only RLS shape already enforced on `capacity_metrics`/`behavioral_metrics`/`ledger_entries` (confirmed live via `pg_policy` before writing the migration) — no end-user client reads these directly.

## Classification (single source of truth: SQL, inside the RPC)

`process_capital_intelligence_ingestion` classifies every credit/debit from `transactions.transaction_type` (+ select metadata keys already populated by existing money-movement code — `billType`, `network` — never invented). Full real vocabulary, confirmed by live query against production data before the mapping was written:

| Credit (`source_classification`) | Debit (`destination_classification`) |
|---|---|
| `external_deposit`, `internal_transfer_in`, `group_payout`, `emergency_fund_disbursement`, `reward`, `refund`, `fee_reversal`, `reversal`, `suspense_resolution`, `other` | `external_withdrawal` / `withdrawal_reversed`, `internal_transfer_out` / `transfer_reversed`, `bill_payment`, `airtime`, `data`, `group_contribution`, `group_obligation_repayment`, `fee`, `other` |

`destination_subclass` carries only non-PII category detail (bill category, network) — never account numbers, phone numbers, or names, which stay solely in `transactions.metadata`, the one existing source of truth. `ledger_entries.fee_amount` is confirmed always 0/null across all 7,488 live rows (fees are a separate ledger entry under their own `transaction_id`) — FIFO uses `amount` exclusively.

## Reversal handling

A debit whose own transaction later reached `status='reversed'` is tagged distinctly (`withdrawal_reversed`, not `external_withdrawal`) so retention/deployment analytics never count a failed-and-reversed attempt as genuine deployment. The compensating reversal credit is tagged `source_classification='reversal'` — a fresh, newly-available lot, not a retroactive edit of the original (nothing in the immutable ledger is ever hidden or rewritten, only correctly labeled downstream). `capital_retention_metrics` tracks `reversed_deployment_count`/`reversed_deployment_amount` separately, excluded from the primary velocity/fragmentation figures.

## Concurrency & idempotency

Ingestion is one atomic Postgres RPC (per CLAUDE.md §15 — atomic RPCs for any multi-record operation, matching `process_ledger_credit`/`process_wallet_transfer`), not a TypeScript loop. The cursor row lock serializes concurrent calls for the same account; `capital_lots.ledger_entry_id` and `capital_deployments(debit_ledger_entry_id, capital_lot_id)` are both unique with `ON CONFLICT DO NOTHING`, so a crash-and-retry replay is a safe no-op. Live-verified: exact-cover, split-lot, split-debit, idempotent replay, concurrent-call safety, and reversal tagging — 7/7 automated tests passing (`backend/tests/capitalIntelligence/ingestion-rpc.test.ts`).

## Real-data validation

A one-time historical backfill (`backend/scripts/backfill_capital_intelligence.ts`, explicit/resumable, never auto-run) was run against the full live account base (2,993 user accounts) to seed history for pre-existing ledger activity — zero failures across every batch.

## Scheduler

Real-time: `triggerCapitalIntelligence()` fires fire-and-forget from `capacity.ts`'s `triggerCapacity()` on every transaction. Nightly: `capital_intelligence_reconciliation` (2:05am WAT, targeted via `list_stale_capital_intelligence_accounts()`, not a blind sweep — a blind sweep was found to time out once the account base grew past a few hundred rows) and `capital_retention_rollup` (2:10am WAT).
