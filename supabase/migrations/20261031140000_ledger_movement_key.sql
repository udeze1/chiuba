-- Stage 1 final remediation, Work Package 4: ledger movement key + report-only repeated-movement check. ADDITIVE.
-- 1. A partial UNIQUE index on ledger_entries over (metadata->>'movement_key', account_id, entry_type), only for rows that carry a movement_key.
--    The frozen ledger functions already store p_metadata, so NO ledger function changes: a caller that wants "this exact movement at most once"
--    passes metadata.movement_key. A second identical movement then fails with a unique violation inside the SAME atomic function call (balance
--    update and entry roll back together). Rows without a key (every existing row; every legitimate multi-leg or repeated movement) are untouched.
--    This is NOT a blanket unique index on (transaction, account, direction).
-- 2. report_repeated_ledger_movements(): read-only; lists (transaction, account, direction) groups with more than one entry, flagging the two
--    historic, already-investigated cases as known so they are not re-reported as new. Writes nothing, deletes nothing.
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_movement_key_uniq
  ON public.ledger_entries ((metadata ->> 'movement_key'), account_id, entry_type)
  WHERE metadata ? 'movement_key';

CREATE OR REPLACE FUNCTION public.report_repeated_ledger_movements()
RETURNS TABLE(transaction_id uuid, account_id uuid, account_type text, entry_type text, entries bigint, amounts text, first_at timestamptz, last_at timestamptz, has_movement_key boolean, known_historic_case boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
  SELECT le.transaction_id, le.account_id, a.account_type::text, le.entry_type::text, count(*), string_agg(le.amount::text, ',' ORDER BY le.created_at, le.id),
         min(le.created_at), max(le.created_at), bool_or(le.metadata ? 'movement_key'),
         -- The three investigated 2026-08-05 test cases (docs/stage1-review/FINAL_REMEDIATION_REPORT.md): a double mfb_mirror credit and a hand-tested fee transaction.
         (le.transaction_id IN ('448a4ebe-50bb-4705-8b09-641869fc9355', '970df537-d84c-4383-a0e7-0624408cee7a'))
    FROM public.ledger_entries le JOIN public.accounts a ON a.id = le.account_id
   GROUP BY le.transaction_id, le.account_id, a.account_type, le.entry_type
  HAVING count(*) > 1
   ORDER BY min(le.created_at);
$$;
REVOKE ALL ON FUNCTION public.report_repeated_ledger_movements() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_repeated_ledger_movements() TO service_role;

COMMIT;
