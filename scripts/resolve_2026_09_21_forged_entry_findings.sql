-- Resolves the reconciliation findings raised for the 13 accounts that carry synthetic ledger rows written by a test
-- run on 2026-09-21 (test references such as ZZFAKE-*, REAL-REF-*, REF-*, SUS-*, or none; each row is a debit of 777
-- with balance_before 0 and balance_after 777, which cannot happen through the ledger functions, and the stored
-- balance is 0).
-- Approved 2026-10-26. Run once against the development project. It changes ONLY reconciliation_mismatches.resolved and
-- adds audit_logs rows. It never touches ledger_entries, transactions or accounts.
-- The scope is derived, not typed in: an account qualifies only if EVERY ledger entry it has is a 2026-09-21 debit of
-- 777 starting from 0 and ending at 777, and its stored balance is 0.
WITH qualifying AS (
  SELECT e.account_id
    FROM ledger_entries e JOIN accounts a ON a.id = e.account_id
   GROUP BY e.account_id, a.balance
  HAVING a.balance = 0 AND bool_and(e.entry_type = 'debit' AND e.amount = 777 AND e.balance_before = 0 AND e.balance_after = 777
                  AND e.created_at >= TIMESTAMPTZ '2026-09-21 00:00:00+00' AND e.created_at < TIMESTAMPTZ '2026-09-22 00:00:00+00')
),
resolved AS (
  UPDATE reconciliation_mismatches m
     SET resolved = true
   WHERE m.resolved = false
     AND m.issue_type IN ('balance_mismatch', 'hash_chain_broken')
     AND EXISTS (SELECT 1 FROM qualifying q WHERE m.description LIKE 'Account ' || q.account_id::text || ' %')
  RETURNING m.id, m.issue_type
)
INSERT INTO audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
SELECT 'reconciliation_mismatch_resolved', NULL, r.id, 'reconciliation_mismatch',
       jsonb_build_object('resolved_by', 'launch-readiness review', 'resolved_at', now(), 'issue_type', r.issue_type,
         'reason', 'Synthetic test ledger rows (2026-09-21): a debit of 777 that starts from 0 and ends at 777, written outside the ledger functions. Stored balance is 0, no customer money involved. Ledger history and balances deliberately left unchanged.'),
       now()
  FROM resolved r;
