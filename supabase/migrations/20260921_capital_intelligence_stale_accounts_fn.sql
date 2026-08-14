-- Capital Intelligence — targeted staleness lookup for the reconciliation
-- backstop (Task 12 refinement). A blind sweep of every active user account
-- every night is correct but needlessly slow once the account base grows —
-- this returns only accounts whose ledger has moved past their cursor
-- (including accounts with no cursor row at all yet, i.e. never ingested).
-- Read-only, STABLE, uses the existing ledger_entries/accounts indexes.

CREATE OR REPLACE FUNCTION public.list_stale_capital_intelligence_accounts()
RETURNS TABLE(account_id uuid)
LANGUAGE sql
STABLE
AS $function$
  SELECT a.id
  FROM accounts a
  JOIN ledger_entries le ON le.account_id = a.id
  LEFT JOIN capital_intelligence_cursor c ON c.account_id = a.id
  WHERE a.owner_type = 'user' AND a.account_status = 'active'
  GROUP BY a.id, c.last_processed_entry_created_at
  HAVING max(le.created_at) > COALESCE(c.last_processed_entry_created_at, '-infinity'::timestamptz);
$function$;
