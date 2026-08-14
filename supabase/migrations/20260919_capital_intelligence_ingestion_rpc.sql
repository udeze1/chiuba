-- Capital Intelligence — atomic FIFO ingestion RPC (Task 5)
--
-- Follows this codebase's own Backend Engineering Standard (CLAUDE.md §15):
-- atomic Postgres RPC for any operation touching multiple records, exactly
-- like process_ledger_credit/process_ledger_debit/process_wallet_transfer.
--
-- Concurrency: the capital_intelligence_cursor row for this account is
-- locked with SELECT ... FOR UPDATE as the very first step and held for the
-- whole function (implicit within the single transaction a function call
-- runs in) — this is the sole serialization point. Two concurrent calls for
-- the same account cannot both read the same "open lots" state; the second
-- blocks until the first commits and advances the cursor, then sees a
-- caught-up cursor and a fully consistent set of open lots.
--
-- Idempotency: capital_lots.ledger_entry_id is UNIQUE; capital_deployments
-- has a UNIQUE (debit_ledger_entry_id, capital_lot_id). Both inserts use
-- ON CONFLICT DO NOTHING, so re-processing an already-processed entry range
-- (e.g. after a crash before the cursor advanced) is a safe no-op rather
-- than a duplicate.
--
-- Fungibility: this is a deterministic FIFO ESTIMATE of which inflow funded
-- which outflow, never a claim that specific naira notes were tracked.
--
-- Reversal-aware classification: a debit whose OWN transaction later reached
-- status='reversed' is tagged distinctly (e.g. withdrawal_reversed, not
-- external_withdrawal) so retention/deployment analytics never count a
-- failed-and-reversed attempt as a genuine deployment. The compensating
-- reversal credit is tagged source_classification='reversal' — a fresh,
-- newly-available lot, not a retroactive edit of the original (immutable
-- ledger — nothing is ever hidden or rewritten, only correctly labeled).

CREATE OR REPLACE FUNCTION public.process_capital_intelligence_ingestion(p_account_id uuid)
RETURNS TABLE(lots_created integer, deployments_created integer, entries_processed integer)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_user_id                uuid;
  v_owner_type              text;
  v_cursor_last_created_at timestamptz;
  v_cursor_last_id         uuid;
  v_entry                  RECORD;
  v_lot                    RECORD;
  v_remaining               numeric;
  v_take                    numeric;
  v_lots_created            integer := 0;
  v_deployments_created     integer := 0;
  v_entries_processed       integer := 0;
  v_tx_status               text;
  v_tx_type                 text;
  v_tx_metadata              jsonb;
  v_source_class             text;
  v_dest_class                text;
  v_dest_subclass             text;
  v_inserted_lot_id            uuid;
  v_inserted_deployment_id     uuid;
BEGIN
  SELECT owner_id, owner_type INTO v_user_id, v_owner_type FROM accounts WHERE id = p_account_id;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'process_capital_intelligence_ingestion: unknown account_id %', p_account_id;
  END IF;
  -- Phase 1 v1 scope decision: user-owned wallets only. accounts.owner_id is
  -- polymorphic (auth.users for owner_type='user', groups for owner_type=
  -- 'group') — capital_lots.user_id has a real FK to auth.users, so this
  -- guard is enforced at the data layer, not just trusted from the caller.
  IF v_owner_type <> 'user' THEN
    RAISE EXCEPTION 'process_capital_intelligence_ingestion: account % is owner_type=%, not "user" — out of Phase 1 v1 scope', p_account_id, v_owner_type;
  END IF;

  -- Ensure the cursor row exists, then lock it for the rest of this call.
  INSERT INTO capital_intelligence_cursor (account_id)
  VALUES (p_account_id)
  ON CONFLICT (account_id) DO NOTHING;

  SELECT last_processed_entry_created_at, last_processed_entry_id
  INTO v_cursor_last_created_at, v_cursor_last_id
  FROM capital_intelligence_cursor
  WHERE account_id = p_account_id
  FOR UPDATE;

  FOR v_entry IN
    SELECT le.id, le.transaction_id, le.entry_type, le.amount, le.created_at
    FROM ledger_entries le
    WHERE le.account_id = p_account_id
      AND (
        v_cursor_last_created_at IS NULL
        OR le.created_at > v_cursor_last_created_at
        OR (le.created_at = v_cursor_last_created_at AND le.id > v_cursor_last_id)
      )
    ORDER BY le.created_at ASC, le.id ASC
  LOOP
    v_entries_processed := v_entries_processed + 1;

    SELECT t.status, t.transaction_type, t.metadata
    INTO v_tx_status, v_tx_type, v_tx_metadata
    FROM transactions t
    WHERE t.id = v_entry.transaction_id;

    IF v_entry.entry_type = 'credit' THEN
      v_source_class := CASE v_tx_type
        WHEN 'deposit'                     THEN 'external_deposit'
        WHEN 'transfer'                    THEN 'internal_transfer_in'
        WHEN 'payout'                      THEN 'group_payout'
        WHEN 'emergency_fund_disbursement' THEN 'emergency_fund_disbursement'
        WHEN 'reward'                      THEN 'reward'
        WHEN 'refund'                      THEN 'refund'
        WHEN 'fee_reversal'                THEN 'fee_reversal'
        WHEN 'reversal'                    THEN 'reversal'
        WHEN 'suspense_credit'             THEN 'suspense_resolution'
        ELSE 'other'
      END;

      INSERT INTO capital_lots (
        account_id, user_id, ledger_entry_id, transaction_id,
        source_classification, original_amount, remaining_amount, credited_at
      )
      VALUES (
        p_account_id, v_user_id, v_entry.id, v_entry.transaction_id,
        v_source_class, v_entry.amount, v_entry.amount, v_entry.created_at
      )
      ON CONFLICT (ledger_entry_id) DO NOTHING
      RETURNING id INTO v_inserted_lot_id;

      IF v_inserted_lot_id IS NOT NULL THEN
        v_lots_created := v_lots_created + 1;
      END IF;

    ELSIF v_entry.entry_type = 'debit' THEN
      v_dest_class := CASE v_tx_type
        WHEN 'withdrawal'               THEN CASE WHEN v_tx_status = 'reversed' THEN 'withdrawal_reversed' ELSE 'external_withdrawal' END
        WHEN 'transfer'                 THEN CASE WHEN v_tx_status = 'reversed' THEN 'transfer_reversed' ELSE 'internal_transfer_out' END
        WHEN 'bill'                     THEN 'bill_payment'
        WHEN 'airtime'                  THEN 'airtime'
        WHEN 'data'                     THEN 'data'
        WHEN 'contribution'             THEN 'group_contribution'
        WHEN 'emergency_fund_repayment' THEN 'group_obligation_repayment'
        WHEN 'fee'                      THEN 'fee'
        ELSE 'other'
      END;

      v_dest_subclass := CASE v_tx_type
        WHEN 'bill'    THEN v_tx_metadata ->> 'billType'
        WHEN 'airtime' THEN v_tx_metadata ->> 'network'
        WHEN 'data'    THEN v_tx_metadata ->> 'network'
        ELSE NULL
      END;

      v_remaining := v_entry.amount;

      FOR v_lot IN
        SELECT id, remaining_amount, credited_at
        FROM capital_lots
        WHERE account_id = p_account_id AND remaining_amount > 0
        ORDER BY credited_at ASC, id ASC
      LOOP
        EXIT WHEN v_remaining <= 0;
        v_take := LEAST(v_lot.remaining_amount, v_remaining);

        INSERT INTO capital_deployments (
          capital_lot_id, debit_ledger_entry_id, transaction_id, account_id, user_id,
          amount_allocated, dwell_time_seconds, destination_classification, destination_subclass, deployed_at
        )
        VALUES (
          v_lot.id, v_entry.id, v_entry.transaction_id, p_account_id, v_user_id,
          v_take, EXTRACT(EPOCH FROM (v_entry.created_at - v_lot.credited_at)),
          v_dest_class, v_dest_subclass, v_entry.created_at
        )
        ON CONFLICT (debit_ledger_entry_id, capital_lot_id) DO NOTHING
        RETURNING id INTO v_inserted_deployment_id;

        IF v_inserted_deployment_id IS NOT NULL THEN
          v_deployments_created := v_deployments_created + 1;

          UPDATE capital_lots
          SET remaining_amount = remaining_amount - v_take,
              is_fully_consumed = (remaining_amount - v_take) <= 0,
              updated_at = now()
          WHERE id = v_lot.id;

          v_remaining := v_remaining - v_take;
        ELSE
          -- Already processed (idempotent replay) — this lot's remaining_amount
          -- already reflects this deployment, don't re-decrement it or re-count
          -- it toward v_remaining, and don't consume further lots for this entry.
          v_remaining := 0;
        END IF;
      END LOOP;
      -- If v_remaining > 0 here, this debit exceeds every currently-open lot —
      -- expected only on an account's very first ingestion run (pre-existing
      -- balance from before Capital Intelligence was deployed / before backfill
      -- ran). Not an error: there is nothing further to attribute, so the
      -- excess is simply unattributed pre-launch capital, not silently invented.
    END IF;

    UPDATE capital_intelligence_cursor
    SET last_processed_entry_id = v_entry.id,
        last_processed_entry_created_at = v_entry.created_at,
        updated_at = now()
    WHERE account_id = p_account_id;
  END LOOP;

  RETURN QUERY SELECT v_lots_created, v_deployments_created, v_entries_processed;
END;
$function$;
