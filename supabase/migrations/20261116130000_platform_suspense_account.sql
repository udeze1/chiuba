-- PROPOSED (2026-11-16): create the platform SUSPENSE account where none exists, idempotently. NOT applied to Chiuba-dev or production by this file's creation; tested on disposable local databases only.
--
-- WHY: unmatched inbound credits are staged in the account of type 'suspense' (routes/webhooks.ts handleInboundCredit). Without that account the credit is NOT staged: the handler logs "suspense account not found" and returns staged:false,
-- and the nightly reconciliation's suspense_age check fails with "no active suspense account". On Chiuba-dev the account exists (0000000001, created as pre-existing data in the untracked baseline) but NO tracked migration creates it, so a
-- fresh environment (including production) starts without it. The operating and mirror accounts are created by migration 20260912; this does the same for the suspense account.
--
-- WHAT IT DOES, and deliberately does not do:
--   * Creates ONE suspense account, system-owned (owner_type 'system', no owner), balance 0, currency NGN, status active, ONLY when no suspense account of any status exists. On Chiuba-dev, where one exists, it inserts NOTHING and changes
--     NOTHING: the existing row (its balance, label, ledger entries) is not read for update, altered or renamed.
--   * Refuses (raises, so the whole migration rolls back) if the account number 0000000001 is already used by an account of another type, rather than silently skipping.
--   * Adds a partial unique index so that at most ONE ACTIVE suspense account can exist. The application relies on this (getSuspenseAccount uses .single() and checkSuspenseAge .maybeSingle(): zero or two active rows both make
--     them fail). On Chiuba-dev exactly one active row exists, so the index builds without touching data.
-- CLASSIFICATION: a suspense account holds money that has ARRIVED but is not yet attributed to a customer; the system counts it in CUSTOMER_FLOAT_ACCOUNT_TYPES (customer float, not company money). It starts at 0 and is non-negative like every
--   non-operating account; it is created empty (the 20261116120000 born-empty rule agrees). No customer fund, company fund or existing balance is created, moved or altered.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $do$
DECLARE v_existing bigint; v_taken text;
BEGIN
  SELECT count(*) INTO v_existing FROM public.accounts WHERE account_type = 'suspense';
  IF v_existing = 0 THEN
    SELECT account_type::text INTO v_taken FROM public.accounts WHERE account_number = '0000000001';
    IF v_taken IS NOT NULL THEN
      RAISE EXCEPTION 'cannot create the suspense account: account number 0000000001 is already used by an account of type %', v_taken USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.accounts (account_number, account_type, owner_type, owner_id, balance, currency, account_status, label)
    VALUES ('0000000001', 'suspense', 'system', NULL, 0, 'NGN', 'active', 'CHiUBA Suspense Account (unmatched inbound credits)');
    RAISE NOTICE 'suspense account created (0000000001)';
  ELSE
    RAISE NOTICE 'suspense account already exists (% row(s)); nothing created or changed', v_existing;
  END IF;
END $do$;

-- exactly one ACTIVE suspense account, enforced by the database (built after the account exists; fails loudly if two active rows already exist)
CREATE UNIQUE INDEX IF NOT EXISTS accounts_one_active_suspense ON public.accounts (account_type) WHERE account_type = 'suspense' AND account_status = 'active';

COMMIT;
