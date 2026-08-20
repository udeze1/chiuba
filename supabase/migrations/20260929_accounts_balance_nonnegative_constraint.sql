-- Production Financial Integrity — database-level non-negative balance
-- constraint for customer-facing accounts (2026-08-20).
--
-- Investigation (direct live-database introspection via
-- `supabase db query --linked` against pg_constraint) confirmed the ONLY
-- constraints previously on public.accounts were accounts_pkey and
-- accounts_account_number_key — no CHECK constraint on balance existed at
-- all. The non-negative guarantee for customer accounts has rested entirely
-- on application/RPC-level checks (every customer-facing debit RPC —
-- process_ledger_debit, process_wallet_transfer, process_group_
-- contribution_split, process_group_payout_with_debt_repayment,
-- process_emergency_fund_debt_voluntary_repayment, process_platform_fee_
-- charge — independently verified this pass to `RAISE EXCEPTION
-- 'Insufficient funds'` on `balance < amount`, zero-inclusive) with no
-- database-level backstop.
--
-- A live query confirmed exactly ONE negative-balance account exists today:
-- a single chiuba_operating row at -₦45,068 — the intended, by-design state
-- for that account type (it represents CHiUBA's own net P&L/retained-
-- earnings position, not custodied money; see process_platform_fee_reversal
-- and process_platform_expense's own header comments,
-- 20260912b_platform_fee_atomic_rpcs.sql — both deliberately debit it
-- without a balance check). Zero customer-facing accounts (user_main,
-- group_pool, group_emergency_fund, suspense) or mfb_mirror are negative.
--
-- mfb_mirror is deliberately NOT exempted below — it already moves only
-- through the same checked process_ledger_credit/process_ledger_debit RPCs
-- every customer account uses (see treasury.ts's recordLiquidityEvent),
-- never through an unchecked path, so this constraint only makes explicit
-- at the database level what is already true of its real behavior.
--
-- Verified against live data before writing this migration: zero rows
-- would violate `account_type = 'chiuba_operating' OR balance >= 0`.
--
-- Zero remains explicitly valid (>= 0, not > 0) — a debit that exactly
-- exhausts a balance is a normal, legitimate outcome, not a violation.

ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_customer_balance_nonnegative
  CHECK (account_type = 'chiuba_operating' OR balance >= 0);
