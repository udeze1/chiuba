-- READ-ONLY PREVIEW of the triage resolution (writes nothing).
--
-- Reconciliation triage, classes A B C D E F and the test-only subset of N1-N5 (approved 2026-10-26, conditional on this preview).
-- NEVER touches: ledger_entries, accounts (balances), transactions, or any customer funds.
-- Writes ONLY: reconciliation_mismatches.resolved (false -> true) and one audit_logs row per resolved finding (reason in metadata).
-- Kept OPEN by design: class G (the 2026-07-12 orphan deposit, 7 findings), N6 bank-mirror (12), N7 mock-mode external partner (22),
-- the 6 non-test-named groups of N2, and the 74 N3 debts whose group row no longer exists.
-- The statement is ONE atomic SQL statement: if anything errors, nothing is written. A guard CTE also writes nothing
-- unless EVERY class count equals its approved count (drift => 0 rows updated, the report shows guard_ok=false).
WITH
-- ---- SELECTION (shared, byte-for-byte, by the read-only preview and the executable statement) ----
-- Only OPEN findings. Classes are mutually exclusive; the first matching class wins. G (the orphan deposit) is never selected.
tx_linked AS (
  SELECT m.id AS mid, m.issue_type, m.severity, m.transaction_id AS tid,
         t.transaction_type::text AS tt, t.reference, t.initiated_by, t.total_amount, t.metadata, t.idempotency_key, t.created_at AS tx_created,
         m.description,
         (SELECT p.full_name FROM profiles p WHERE p.user_id = t.initiated_by) AS fn,
         EXISTS (SELECT 1 FROM ledger_entries le WHERE le.transaction_id = t.id) AS has_ledger
    FROM reconciliation_mismatches m JOIN transactions t ON t.id = m.transaction_id
   WHERE m.resolved = false
     AND t.reference IS DISTINCT FROM 'DEP-1783885801933-GSAD1X'
     -- universal guard: no ledger entry of the transaction sits on a customer wallet that is not test/fixture-named
     AND NOT EXISTS (
           SELECT 1 FROM ledger_entries le JOIN accounts a ON a.id = le.account_id
             LEFT JOIN profiles p2 ON p2.user_id = a.owner_id
            WHERE le.transaction_id = t.id AND a.account_type = 'user_main'
              AND NOT (coalesce(p2.full_name,'') LIKE 'ZZ\_TEST%' OR coalesce(p2.full_name,'') LIKE 'DEV · %' OR coalesce(p2.full_name,'') LIKE 'Real % Fixture %'))
), tx_classed AS (
  SELECT x.*, CASE
    -- E: raised by the superseded payout check; the payout is balanced and has the two credits the current check expects
    WHEN issue_type = 'unbalanced_transaction' AND tt = 'payout'
         AND description LIKE '%expected exactly 1 debit + 1 credit for a payout%'
         AND (metadata->>'deducted_for_debt') IS NOT NULL
         AND (SELECT count(*) FROM ledger_entries le WHERE le.transaction_id = x.tid AND le.entry_type::text = 'debit') = 1
         AND (SELECT count(*) FROM ledger_entries le WHERE le.transaction_id = x.tid AND le.entry_type::text = 'credit') = 2
         AND (SELECT sum(amount) FROM ledger_entries le WHERE le.transaction_id = x.tid AND le.entry_type::text = 'debit')
           = (SELECT sum(amount) FROM ledger_entries le WHERE le.transaction_id = x.tid AND le.entry_type::text = 'credit')
         AND (SELECT sum(amount) FROM ledger_entries le JOIN accounts a ON a.id = le.account_id
               WHERE le.transaction_id = x.tid AND le.entry_type::text = 'credit' AND a.account_type = 'group_emergency_fund')
           = (metadata->>'deducted_for_debt')::numeric                                          THEN 'E'
    -- A: initiated by a test or development-persona user
    WHEN fn LIKE 'ZZ\_TEST%' OR fn LIKE 'DEV · %'                                               THEN 'A'
    -- B: Emergency Fund disbursement fixtures, no initiator, no ledger entries, one of three provable shapes
    WHEN tt = 'emergency_fund_disbursement' AND initiated_by IS NULL AND NOT has_ledger AND (
           (reference IS NULL AND total_amount = 30 AND metadata = '{}'::jsonb)
        OR reference ~ '^ZZEFD-'
        OR (metadata->>'test') IN ('ownership-attribution-forfeiture','ownership-attribution-regression'))   THEN 'B'
    -- C: the 2026-09-21 synthetic run: named fixture users with REAL-REF references, or the null-user 30 / 777 rows of that day
    WHEN tx_created::date = DATE '2026-09-21' AND (
           (fn LIKE 'Real % Fixture %' AND reference LIKE 'REAL-REF-%')
        OR (initiated_by IS NULL AND reference IS NULL AND total_amount IN (30, 777)))          THEN 'C'
    -- D: test references, each prefix accepted ONLY with independent proof (the prefix alone selects nothing):
    --   ZZEFR-  : the idempotency key the verify script writes, and no ledger entries
    --   ZZPAY-  : its group_id names no existing group (the verify script invents one), and no ledger entries
    --   TEST-   : reference = TEST- + first 8 characters of its own id (scripts/integration-test.ts) AND its own metadata
    --             records it as a synthetic integration-test fixture that never went through the API or ledger, and no ledger entries
    --   INTEGRITY-TEST- : its own metadata records purpose ledger_hash_reproducibility_test
    WHEN (reference ~ '^ZZEFR-' AND idempotency_key LIKE 'zz-efrepay-test-%' AND NOT has_ledger)
      OR (reference ~ '^ZZPAY-' AND NOT has_ledger AND NOT EXISTS (SELECT 1 FROM groups g WHERE g.id::text = metadata->>'group_id'))
      OR (reference = 'TEST-' || left(tid::text, 8) AND (metadata->>'data_integrity_note') LIKE 'synthetic integration-test fixture%' AND NOT has_ledger)
      OR (reference ~ '^INTEGRITY-TEST-' AND (metadata->>'purpose') = 'ledger_hash_reproducibility_test')   THEN 'D'
    -- F: other null-initiator deposit fixtures (30 naira, empty metadata, no ledger; or the flagged treasury regression test)
    WHEN tt = 'deposit' AND initiated_by IS NULL AND reference IS NULL AND (
           (total_amount = 30 AND metadata = '{}'::jsonb AND NOT has_ledger)
        OR (metadata->>'test') = 'treasury-float-account-types-regression')                      THEN 'F'
    END AS cls
  FROM tx_linked x
), non_tx AS (
  SELECT m.id AS mid, m.issue_type, m.severity, m.description,
         (regexp_match(m.description, '^Group "([^"]*)"'))[1] AS gname,
         (SELECT g.name FROM group_emergency_fund_debts d JOIN groups g ON g.id = d.group_id
           WHERE d.id::text = (regexp_match(m.description, '^Debt ([0-9a-f-]{36})'))[1]) AS debt_group
    FROM reconciliation_mismatches m
   WHERE m.resolved = false AND m.transaction_id IS NULL
), non_tx_classed AS (
  SELECT n.*, CASE
    WHEN issue_type = 'missing_pool_account'            AND gname ~ '^ZZ'                         THEN 'N1'
    WHEN issue_type = 'missing_emergency_fund_account'  AND gname ~ '^ZZ'                         THEN 'N2'
    WHEN issue_type = 'emergency_fund_debt_repayment_log_mismatch' AND debt_group ~ '^ZZ'         THEN 'N3'
    WHEN issue_type = 'emergency_fund_balance_mismatch' AND (gname ~ '^ZZ' OR gname LIKE 'DEV · %') THEN 'N4'
    WHEN issue_type = 'pool_balance_mismatch'           AND gname ~ '^ZZ'                         THEN 'N5'
    END AS cls
  FROM non_tx n
), sel AS (
  SELECT mid, cls, issue_type, severity, tid FROM tx_classed WHERE cls IS NOT NULL
  UNION ALL
  SELECT mid, cls, issue_type, severity, NULL::uuid FROM non_tx_classed WHERE cls IS NOT NULL
), reasons(cls, expected, reason) AS (
  VALUES
   ('A', 1054, 'Created by a test or development-persona user (ZZ_TEST / DEV): not customer money'),
   ('B', 2287, 'Test fixture row inserted directly into transactions (no initiator, no ledger entries; 30-naira bulk fixture, ZZEFD reference or test-flagged): not customer money'),
   ('C',   15, 'Synthetic rows from the 2026-09-21 test run, written outside the ledger functions: not customer money'),
   ('D',   35, 'Test row proven by more than its reference prefix (script-generated idempotency key or fake group, integration-test or integrity-test metadata, id-matching reference): not customer money'),
   ('E',   23, 'Raised by a superseded version of the payout check; the payout is balanced and carries the two credits (member and Emergency Fund debt repayment) the current check expects'),
   ('F',   61, 'Null-initiator deposit test fixtures (30-naira bulk fixture or the flagged treasury regression test): not customer money'),
   ('N1',  452, 'Test group (ZZ-prefixed name) that never had a pool account: not customer money'),
   ('N2',    3, 'Test group (ZZ-prefixed name) created before the Emergency Fund account was created with the group: not customer money'),
   ('N3',  287, 'Emergency Fund debt belonging to a test group (ZZ-prefixed name): not customer money'),
   ('N4',   14, 'Test or development-persona group funded directly in a test, not through contributions: not customer money'),
   ('N5',   11, 'Test group (ZZ-prefixed name) balance mismatch from the 2026-08-04 hardening test run: not customer money')
)

SELECT 'class' AS k, s.cls||' | '||s.issue_type||' | '||s.severity||' | findings='||count(*)||' | txs='||count(DISTINCT s.tid) AS v FROM sel s GROUP BY s.cls, s.issue_type, s.severity
UNION ALL
SELECT 'check', r.cls||' expected='||r.expected||' actual='||coalesce(c.n,0)||CASE WHEN coalesce(c.n,0)=r.expected THEN ' OK' ELSE ' MISMATCH' END
  FROM reasons r LEFT JOIN (SELECT cls, count(*) n FROM sel GROUP BY cls) c ON c.cls=r.cls
UNION ALL
SELECT 'total_selected', count(*)::text FROM sel
UNION ALL
SELECT 'stays_open_total', count(*)::text FROM reconciliation_mismatches m WHERE m.resolved=false AND m.id NOT IN (SELECT mid FROM sel)
UNION ALL
SELECT 'stays_open_by_type', m.issue_type||' | n='||count(*) FROM reconciliation_mismatches m WHERE m.resolved=false AND m.id NOT IN (SELECT mid FROM sel) GROUP BY m.issue_type
UNION ALL
SELECT 'orphan_G_untouched', count(*)::text FROM reconciliation_mismatches m JOIN transactions t ON t.id=m.transaction_id WHERE m.resolved=false AND t.reference='DEP-1783885801933-GSAD1X' AND m.id NOT IN (SELECT mid FROM sel)
UNION ALL
SELECT 'selected_with_ledger_entries_on_customer_wallets_outside_test', count(*)::text FROM sel s WHERE s.tid IS NOT NULL AND EXISTS (SELECT 1 FROM ledger_entries le JOIN accounts a ON a.id=le.account_id LEFT JOIN profiles p2 ON p2.user_id=a.owner_id WHERE le.transaction_id=s.tid AND a.account_type='user_main' AND NOT (coalesce(p2.full_name,'') LIKE 'ZZ_TEST%' OR coalesce(p2.full_name,'') LIKE 'DEV · %' OR coalesce(p2.full_name,'') LIKE 'Real % Fixture %'))
UNION ALL
SELECT 'selected_tx_with_ledger_entries', count(DISTINCT s.tid)::text FROM sel s WHERE s.tid IS NOT NULL AND EXISTS (SELECT 1 FROM ledger_entries le WHERE le.transaction_id=s.tid)
ORDER BY 1,2;
