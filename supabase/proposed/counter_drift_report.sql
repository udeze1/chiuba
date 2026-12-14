-- COUNTER versus AUTHORITATIVE EVIDENCE drift report (register D-S2-08c). READ-ONLY: it changes nothing and recomputes nothing. Run with
--   supabase db query --linked -f supabase/proposed/counter_drift_report.sql        (or psql -At -f ...)
-- Compares each active/historical group member's stored counters (group_members.total_contributions_made / total_contributions_missed / total_amount_contributed)
-- with the best authoritative evidence that exists TODAY:
--   made / amount : contribution transactions of that member in that group that are 'success' AND have their complete 3-entry ledger movement (the ledger decides).
--                   A 'success' transaction with no ledger entries is reported separately and is NOT counted as a contribution.
--   missed        : obligation rows (group_cycle_contributions) of that member whose status is 'missed' or 'recovered' (a recovered row WAS a miss; recovery overwrites the
--                   status, so this is a lower bound of misses that left a trace in current state; the immutable obligation log holds only the baseline plus live events since
--                   installation and cannot yet reconstruct older misses).
-- A difference is a FINDING, not a correction: nothing here says which side is right for a decision; Stage 3 decides. Test identities (zz-test emails) are shown apart.
WITH contrib AS (
  SELECT gm.id AS member_id, gm.user_id, gm.group_id,
         coalesce(gm.total_contributions_made, 0) AS c_made, coalesce(gm.total_contributions_missed, 0) AS c_missed, coalesce(gm.total_amount_contributed, 0) AS c_amount,
         (SELECT count(*) FROM transactions t WHERE t.initiated_by = gm.user_id AND t.transaction_type = 'contribution' AND t.status = 'success' AND t.metadata ->> 'group_id' = gm.group_id::text
             AND (SELECT count(*) FROM ledger_entries le WHERE le.transaction_id = t.id) = 3) AS e_made,
         (SELECT coalesce(sum(t.total_amount), 0) FROM transactions t WHERE t.initiated_by = gm.user_id AND t.transaction_type = 'contribution' AND t.status = 'success' AND t.metadata ->> 'group_id' = gm.group_id::text
             AND (SELECT count(*) FROM ledger_entries le WHERE le.transaction_id = t.id) = 3) AS e_amount,
         (SELECT count(*) FROM transactions t WHERE t.initiated_by = gm.user_id AND t.transaction_type = 'contribution' AND t.status = 'success' AND t.metadata ->> 'group_id' = gm.group_id::text
             AND NOT EXISTS (SELECT 1 FROM ledger_entries le WHERE le.transaction_id = t.id)) AS success_without_ledger,
         (SELECT count(*) FROM group_cycle_contributions o WHERE o.member_id = gm.id AND o.status IN ('missed', 'recovered')) AS e_missed,
         (u.email ~ '^zz-test') AS is_test
    FROM group_members gm LEFT JOIN users u ON u.id = gm.user_id
), d AS (
  SELECT *, e_made - c_made AS made_delta, e_amount - c_amount AS amount_delta, e_missed - c_missed AS missed_delta FROM contrib
)
SELECT 'summary|members compared' AS k, count(*)::text AS v FROM d
UNION ALL SELECT 'summary|made counter below ledger-backed evidence (under-count)', count(*) FILTER (WHERE made_delta > 0)::text FROM d
UNION ALL SELECT 'summary|made counter above ledger-backed evidence (over-count)', count(*) FILTER (WHERE made_delta < 0)::text FROM d
UNION ALL SELECT 'summary|net contributions difference (evidence - counter)', coalesce(sum(made_delta), 0)::text FROM d
UNION ALL SELECT 'summary|amount counter differs from ledger-backed amount', count(*) FILTER (WHERE amount_delta <> 0)::text FROM d
UNION ALL SELECT 'summary|net amount difference (evidence - counter)', coalesce(sum(amount_delta), 0)::text FROM d
UNION ALL SELECT 'summary|missed counter above traced obligation rows', count(*) FILTER (WHERE missed_delta < 0)::text FROM d
UNION ALL SELECT 'summary|missed counter below traced obligation rows', count(*) FILTER (WHERE missed_delta > 0)::text FROM d
UNION ALL SELECT 'summary|members with success contributions that have NO ledger entry (not counted as evidence)', count(*) FILTER (WHERE success_without_ledger > 0)::text FROM d
UNION ALL SELECT 'summary|ghost success contributions (no ledger entry)', coalesce(sum(success_without_ledger), 0)::text FROM d
UNION ALL SELECT 'by_identity|made drift, test identities', count(*) FILTER (WHERE made_delta <> 0 AND is_test)::text FROM d
UNION ALL SELECT 'by_identity|made drift, non-test identities', count(*) FILTER (WHERE made_delta <> 0 AND coalesce(NOT is_test, true))::text FROM d
UNION ALL SELECT 'by_identity|missed drift, test identities', count(*) FILTER (WHERE missed_delta <> 0 AND is_test)::text FROM d
UNION ALL SELECT 'by_identity|missed drift, non-test identities', count(*) FILTER (WHERE missed_delta <> 0 AND coalesce(NOT is_test, true))::text FROM d
UNION ALL SELECT 'largest_made_drift|member ' || x.member_id || ' group ' || x.group_id, 'counter=' || x.c_made || ' evidence=' || x.e_made || ' delta=' || x.made_delta || ' test=' || coalesce(x.is_test::text, 'unknown')
  FROM (SELECT * FROM d WHERE made_delta <> 0 ORDER BY abs(made_delta) DESC, member_id LIMIT 10) x
UNION ALL SELECT 'largest_missed_drift|member ' || x.member_id || ' group ' || x.group_id, 'counter=' || x.c_missed || ' traced=' || x.e_missed || ' delta=' || x.missed_delta || ' test=' || coalesce(x.is_test::text, 'unknown')
  FROM (SELECT * FROM d WHERE missed_delta <> 0 ORDER BY abs(missed_delta) DESC, member_id LIMIT 10) x
ORDER BY 1, 2;
