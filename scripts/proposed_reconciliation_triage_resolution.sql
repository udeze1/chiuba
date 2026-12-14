-- PROPOSED, NOT RUN. Needs explicit approval before any part is executed.
--
-- Resolves unresolved reconciliation findings that triage (docs/RECONCILIATION_TRIAGE_AND_OPERATIONS.md) showed to be
-- test or synthetic data, or findings the check itself no longer raises. It changes ONLY
-- reconciliation_mismatches.resolved and adds audit_logs rows. It never touches ledger_entries, transactions or
-- accounts. Every class is derived from the data, not typed in, and each class is a separate statement so they can be
-- approved one at a time. Step 0 is read-only and shows what each class would resolve.
--
-- Note: for findings tied to a transaction, resolving one also makes future runs record the same finding as an
-- "accepted exception" (reconciliation.ts writeMismatch). Findings NOT tied to a transaction (pool / Emergency Fund /
-- mirror / external-partner / balance findings) are raised again on every run; resolving them only clears today's rows.

-- ── Step 0 (read-only): what each class contains ─────────────────────────────────────────────────────────────
WITH j AS (
  SELECT m.id mid, m.issue_type, m.description, t.transaction_type::text tt, t.reference, t.initiated_by, t.created_at, t.metadata,
         (SELECT full_name FROM profiles p WHERE p.user_id = t.initiated_by) fn
    FROM reconciliation_mismatches m JOIN transactions t ON t.id = m.transaction_id
   WHERE m.resolved = false
)
SELECT CASE
         WHEN fn ILIKE 'ZZ_TEST%' OR fn ILIKE 'DEV%'                                  THEN 'A_test_user'
         WHEN initiated_by IS NULL AND tt = 'emergency_fund_disbursement'             THEN 'B_null_user_EF_fixture'
         WHEN reference ~* '^REAL-REF|^ZZFAKE|^SUS-|^REF-17' OR created_at::date = '2026-09-21' THEN 'C_synthetic_2026_09_21'
         WHEN reference ~* '^ZZ|TEST'                                                 THEN 'D_test_reference'
         WHEN initiated_by IS NULL                                                    THEN 'F_null_user_other'
         ELSE 'G_other' END AS class, issue_type, count(*) AS findings
  FROM j GROUP BY 1, 2 ORDER BY 1, 2;

-- ── Class A-D, F (transaction-linked test / synthetic data) ──────────────────────────────────────────────────
-- Run after approval. Same predicate as step 0.
-- WITH j AS ( ... as above ... ),
-- resolved AS (UPDATE reconciliation_mismatches m SET resolved = true FROM j
--               WHERE m.id = j.mid AND (class predicate for A, B, C, D or F) RETURNING m.id, m.issue_type)
-- INSERT INTO audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
-- SELECT 'reconciliation_mismatch_resolved', NULL, r.id, 'reconciliation_mismatch',
--        jsonb_build_object('resolved_by', 'launch-readiness triage', 'issue_type', r.issue_type,
--                           'reason', '<the class reason from the triage document>'), now() FROM resolved r;

-- ── The self-documented orphan (2026-07-12 deposit DEP-1783885801933-GSAD1X) ─────────────────────────────────
-- Its own transactions.metadata.data_integrity_note records that the owning account and user were hard-deleted before the
-- immutability trigger existed. Resolve with that reason (2 findings: success_without_ledger and unbalanced_transaction).

-- ── Stale findings the check no longer raises ───────────────────────────────────────────────────────────────
-- 23 findings on 9 payouts that repaid Emergency Fund debt were raised by an older version of the check that expected
-- exactly 1 credit. The current check expects 2 when metadata.deducted_for_debt > 0. Resolve with that reason.
--   WHERE issue_type = 'unbalanced_transaction' AND description LIKE '%expected exactly 1 debit + 1 credit for a payout%'
--     AND t.metadata->>'deducted_for_debt' IS NOT NULL

-- ── Findings NOT tied to a transaction (881): resolve by type, test groups only ──────────────────────────────
--   missing_pool_account / missing_emergency_fund_account: 461, of which 452 name a ZZ_TEST group
--   emergency_fund_debt_repayment_log_mismatch (361): debts of ZZ_TEST groups or with no group row
--   emergency_fund_balance_mismatch (14), pool_balance_mismatch (11): ZZ_TEST_EFD / DEV groups funded directly
--   external_partner_balance_mismatch (22, severity low) and mfb_mirror_balance_mismatch (12): mock-mode / directly funded
--     development data. They will be raised again on every run until the data is separated; do not bulk-resolve them
--     now, keep one open as the standing "mock mode" notice.
