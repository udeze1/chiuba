-- Rollback of 20261031130000_transaction_status_guard.sql (proposal, not applied). Drops only the six new functions; nothing frozen is touched.
DROP FUNCTION IF EXISTS public.reconcile_fail_transaction_if_no_ledger(uuid);
DROP FUNCTION IF EXISTS public.guarded_process_emergency_fund_debt_voluntary_repayment(uuid,uuid,uuid,uuid,numeric,text);
DROP FUNCTION IF EXISTS public.guarded_process_group_payout_with_debt_repayment(uuid,uuid,uuid,uuid,numeric,uuid[],text);
DROP FUNCTION IF EXISTS public.guarded_process_wallet_transfer(uuid,uuid,uuid,numeric,text);
DROP FUNCTION IF EXISTS public.guarded_process_group_contribution_split(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text);
DROP FUNCTION IF EXISTS public.guard_transaction_for_movement(uuid,text);
