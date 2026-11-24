-- PROPOSED (2026-11-17, revised Day 3), financial-integrity monitor: NOT applied to Chiuba-dev or production; applied only to LOCAL DISPOSABLE databases. Rollback: 20261117150000_financial_integrity_findings.down.sql.
-- READ-ONLY and DETERMINISTIC. It reports; it never moves money, updates a balance, repairs a ledger entry, changes a status, creates an opening balance, reverses a transaction, changes a permission or hides a finding.
-- FAIL-VISIBLE: every check runs in its own exception block and is recorded as executed or failed. The verdict is 'incomplete' if ANY declared check failed to run or if the executed count differs from the declared count; a result with no findings is only
--   'clean' when every declared check actually executed. A check that cannot run becomes a critical finding of its own (MON:<check>), so a broken monitor can never read as a healthy system.
-- p_accepted_keys (finding keys) may register documented HISTORICAL exceptions for F01, F02, F04, F13, F16 and F17 only; F03, F05, F06, F07, F08, F09, F10, F14, F15, F20, R01 and MON failures can never be accepted.
-- KNOWN EXCEPTIONS STAY VISIBLE: p_accepted_accounts (account numbers) marks only the historical-data checks F01 and F02 (never F03, never a control or permission finding) disposition 'accepted_known_exception' (and category 'known_exception'); they are still returned with their severity and amounts, never filtered out.
-- SOURCES: ten direct checks (F01-F10), six lifecycle and identity checks (F13-F17, F20), and R01, which ingests the existing public.money_integrity_report() (reversed-without-compensation, overdue pending, arithmetic and hash-chain breaks, reconciliation staleness, Emergency Fund,
--   suspense) so the project's own definitions are used once, not re-implemented differently.
-- p_limit_per_check (default 200) caps the finding ROWS returned per check (ordered by finding_key); the per-check totals, the severity counts and the verdict always use the exact totals, and each check reports findings, returned and truncated.
-- Output of public.financial_integrity_report(): jsonb {generated_at, complete, declared_checks, executed_checks, failed_checks, verdict, counts, checks[{key,domain,severity,executed,error,findings,ms}], findings[...]}.
--   Each finding: finding_key, domain, severity, category, subject (never personal data: account numbers, references, hashed ids), expected, observed, amount, first_observed, detected_at, evidence, recommended_action, blocks_launch, human_approval_required, disposition.
-- public.financial_integrity_findings(p_accepted_accounts) returns the findings as rows (failed checks included as MON rows).
-- Check register (18 checks; F21 = the monitor's own run record): F01 balance vs ledger | F02 chain | F03 same-instant entries (OW-64 signature) | F04 success without ledger | F05 failed with ledger | F06 guard triggers | F07 privilege drift | F08 treasury vs events | F09 mirror opening | F10 duplicate references |
--   F13 paid group contribution without ledger-backed transaction | F14 duplicate provider references | F15 settlement batch total | F16 transfer entries inconsistent | F17 KYC tier vs verification record | F20 required unique indexes present and valid | R01 money_integrity_report.
-- Not implemented, with reason: frozen-account debits after a freeze (needs OW-66 policy and a freeze timestamp), mirror vs provider statement (needs VFD data), operating-account floor and budget (D-MF-29 not applied), Trust and Financial Identity source reproducibility (needs a per-table provenance map).
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.financial_integrity_findings(text[]);
DROP FUNCTION IF EXISTS public.financial_integrity_findings(text[], text[]);
DROP FUNCTION IF EXISTS public.financial_integrity_report(text[]);
DROP FUNCTION IF EXISTS public.financial_integrity_report(text[], integer);
CREATE OR REPLACE FUNCTION public.financial_integrity_report(p_accepted_accounts text[] DEFAULT '{}', p_limit_per_check integer DEFAULT 200, p_accepted_keys text[] DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE
  c record; v_sql text; v_t0 timestamptz; v_n int; v_checks jsonb := '[]'; v_findings jsonb := '[]'; v_err text; v_declared int := 0; v_executed int := 0; v_failed int := 0;
  v_arr jsonb; v_c bigint; v_h bigint; v_m bigint; v_a bigint; v_crit bigint := 0; v_high bigint := 0; v_med bigint := 0; v_acc bigint := 0; v_total bigint := 0;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('F01','ledger','critical','critical_integrity',true,true, $q$
      SELECT 'F01:' || a.id AS finding_key, a.account_number AS subject, 'balance equals credits minus debits of the account''s ledger entries' AS expected, 'balance ' || a.balance || ', ledger-derived ' || d.derived AS observed,
             abs(a.balance - d.derived)::numeric AS amount, a.updated_at AS first_observed, 'accounts vs ledger_entries' AS evidence, 'Investigate the movement that left the difference; never edit the balance: correct only with a compensating entry through the authorised workflow' AS recommended_action, NULL::text AS sev
      FROM public.accounts a CROSS JOIN LATERAL (SELECT coalesce(sum(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END), 0) AS derived FROM public.ledger_entries e WHERE e.account_id = a.id) d WHERE a.balance <> d.derived $q$),
    ('F02','ledger','critical','critical_integrity',true,true, $q$
      SELECT 'F02:' || s.id, s.account_number, 'each entry starts from the previous entry''s balance_after', 'entry ' || s.id || ' starts from ' || s.balance_before || ' but the previous entry ended at ' || s.prev_after, abs(s.balance_before - s.prev_after)::numeric, s.created_at, 'ledger_entries chain', 'Investigate how a posting read a stale balance (OW-64); compare with F01 and the hash-chain check', NULL::text
      FROM (SELECT e.id, a.account_number, e.balance_before, e.created_at, lag(e.balance_after) OVER (PARTITION BY e.account_id ORDER BY e.created_at, e.id) AS prev_after FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id) s
      WHERE s.prev_after IS NOT NULL AND s.balance_before <> s.prev_after $q$),
    ('F03','ledger','critical','critical_integrity',true,true, $q$
      SELECT 'F03:' || g.transaction_id || ':' || g.account_id, a.account_number, 'a transaction posts to one account from one consistent balance', g.n || ' entries of transaction ' || g.transaction_id || ' were written to this account at the same instant', 0::numeric, g.created_at, 'ledger_entries', 'The self-transfer / equal-account signature (OW-64): treat as possible money creation and investigate immediately', NULL::text
      FROM (SELECT transaction_id, account_id, created_at, count(*) AS n FROM public.ledger_entries GROUP BY transaction_id, account_id, created_at HAVING count(*) > 1) g JOIN public.accounts a ON a.id = g.account_id $q$),
    ('F04','transactions','high','reconciliation',true,true, $q$
      SELECT 'F04:' || t.id, t.reference, 'a successful transaction has ledger entries', 'status success, amount ' || t.total_amount || ', no ledger entry', t.total_amount::numeric, t.created_at, 'transactions vs ledger_entries', 'Establish whether money moved; if not, close it as failed through the recovery workflow', NULL::text
      FROM public.transactions t WHERE t.status = 'success' AND t.total_amount > 0 AND NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = t.id) $q$),
    ('F05','transactions','critical','critical_integrity',true,true, $q$
      SELECT 'F05:' || t.id, t.reference, 'a failed transaction moved no money', 'status failed but ' || c.n || ' ledger entries exist', t.total_amount::numeric, t.created_at, 'transactions vs ledger_entries', 'Money moved under a failed status: confirm whether it was reversed; correct the status only through the authorised workflow', NULL::text
      FROM public.transactions t CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.ledger_entries e WHERE e.transaction_id = t.id) c WHERE t.status = 'failed' AND c.n > 0 $q$),
    ('F06','database controls','critical','security_authorisation',true,true, $q$
      SELECT 'F06:' || r.tbl || '.' || r.trg, r.tbl || '.' || r.trg, 'guard trigger present and enabled', CASE WHEN x.tgname IS NULL THEN 'missing' ELSE 'disabled (' || x.tgenabled::text || ')' END, 0::numeric, NULL::timestamptz, 'pg_trigger', 'Restore the guard (Launch Trigger Register); find who disabled it', NULL::text
      FROM (VALUES ('accounts','trg_accounts_balance_matches_ledger'), ('accounts','trg_accounts_born_empty'), ('accounts','trg_accounts_no_truncate'), ('ledger_entries','trg_ledger_no_truncate'), ('ledger_entries','trg_prevent_ledger_mutation'),
                   ('ledger_entries','trg_enforce_ledger_entry_integrity'), ('transactions','trg_guard_success_requires_ledger'), ('audit_logs','trg_audit_logs_append_only')) AS r(tbl, trg)
      LEFT JOIN pg_trigger x ON x.tgname = r.trg AND x.tgrelid = ('public.' || r.tbl)::regclass AND NOT x.tgisinternal WHERE x.tgname IS NULL OR x.tgenabled NOT IN ('O', 'A') $q$),
    ('F07','permissions','critical','security_authorisation',true,true, $q$
      SELECT 'F07:' || p.what, p.what, 'service_role does not hold this privilege', 'service_role holds it', 0::numeric, NULL::timestamptz, 'has_table_privilege / has_column_privilege', 'Revoke it (migration 20261116120000 removed it); find what re-granted it', NULL::text
      FROM (VALUES ('UPDATE accounts.balance', has_column_privilege('service_role','public.accounts','balance','UPDATE')), ('INSERT accounts', has_table_privilege('service_role','public.accounts','INSERT')), ('DELETE accounts', has_table_privilege('service_role','public.accounts','DELETE')),
                   ('TRUNCATE accounts', has_table_privilege('service_role','public.accounts','TRUNCATE')), ('INSERT ledger_entries', has_table_privilege('service_role','public.ledger_entries','INSERT')), ('UPDATE ledger_entries', has_table_privilege('service_role','public.ledger_entries','UPDATE')),
                   ('DELETE ledger_entries', has_table_privilege('service_role','public.ledger_entries','DELETE')), ('TRUNCATE ledger_entries', has_table_privilege('service_role','public.ledger_entries','TRUNCATE')), ('UPDATE audit_logs', has_table_privilege('service_role','public.audit_logs','UPDATE')),
                   ('DELETE audit_logs', has_table_privilege('service_role','public.audit_logs','DELETE')), ('anon table privilege on profiles', has_table_privilege('anon','public.profiles','UPDATE')), ('authenticated UPDATE profiles.kyc_tier', has_column_privilege('authenticated','public.profiles','kyc_tier','UPDATE'))) AS p(what, held) WHERE p.held
      UNION ALL
      SELECT 'F07:EXECUTE ' || pr.proname, pr.oid::regprocedure::text, 'anon and authenticated cannot execute a SECURITY DEFINER function in public', 'executable by ' || concat_ws(',', CASE WHEN has_function_privilege('anon', pr.oid, 'EXECUTE') THEN 'anon' END, CASE WHEN has_function_privilege('authenticated', pr.oid, 'EXECUTE') THEN 'authenticated' END),
             0::numeric, NULL::timestamptz, 'has_function_privilege', 'Re-run the R-053 restriction; rls_auto_enable is the one documented exception', NULL::text
      FROM pg_proc pr JOIN pg_namespace n ON n.oid = pr.pronamespace WHERE n.nspname = 'public' AND pr.prosecdef AND pr.proname <> 'rls_auto_enable' AND (has_function_privilege('anon', pr.oid, 'EXECUTE') OR has_function_privilege('authenticated', pr.oid, 'EXECUTE')) $q$),
    ('F08','treasury','high','reconciliation',true,true, $q$
      SELECT 'F08:' || ta.id, ta.account_type, 'stored balance equals the net of its liquidity events', 'stored ' || ta.balance || ', events net ' || ev.net, abs(ta.balance - ev.net)::numeric, NULL::timestamptz, 'treasury_float_vs_events.sql', 'Do not adjust the balance: trace the event window (OW-63); open balances only through the approved opening-balance procedure', NULL::text
      FROM public.treasury_accounts ta CROSS JOIN LATERAL (SELECT coalesce(sum(CASE WHEN e.event_type IN ('deposit_received','reversal_credit','reserve_funded','settlement_received','provider_charge_reversal','opening_balance','manual_adjustment_credit') THEN e.amount WHEN e.event_type IN ('withdrawal_processed','utility_payment_processed','reserve_released','settlement_sent','provider_charge','manual_adjustment_debit') THEN -e.amount ELSE 0 END), 0) AS net
                        FROM public.liquidity_events e WHERE e.treasury_account_id = ta.id) ev WHERE ta.balance <> ev.net $q$),
    ('F09','mfb_mirror','medium','reconciliation',false,true, $q$
      SELECT 'F09:mfb_mirror', a.account_number, 'a verified opening balance entry exists once the mirror holds entries', 'mirror holds ' || (SELECT count(*) FROM public.ledger_entries WHERE account_id = a.id) || ' entries and no mirror_opening_balance entry', a.balance::numeric, NULL::timestamptz, 'ledger_entries metadata mirror_opening_balance', 'Establish the opening balance through the authorised, evidenced procedure (OW-65); never invent it', NULL::text
      FROM public.accounts a WHERE a.account_type = 'mfb_mirror' AND EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = a.id) AND NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.metadata ->> 'mirror_opening_balance' = 'true') $q$),
    ('F10','transactions','medium','reconciliation',false,false, $q$
      SELECT 'F10:' || d.reference, d.reference, 'a transaction reference is unique', d.n || ' transactions share this reference', 0::numeric, NULL::timestamptz, 'transactions', 'Establish whether a movement was duplicated', NULL::text
      FROM (SELECT reference, count(*) AS n FROM public.transactions WHERE reference IS NOT NULL GROUP BY reference HAVING count(*) > 1) d $q$),
    ('F13','group savings','high','reconciliation',true,true, $q$
      SELECT 'F13:' || g.id, 'group ' || left(md5(g.group_id::text), 8) || ' cycle ' || g.cycle_number, 'a paid contribution is backed by a transaction with ledger entries', 'paid_at set; transaction ' || coalesce(g.transaction_id::text, 'none') || ' has no ledger entries', coalesce((SELECT total_amount FROM public.transactions WHERE id = g.transaction_id), 0)::numeric, g.paid_at, 'group_cycle_contributions vs ledger_entries', 'Establish whether the contribution moved money; pool and obligations may be inconsistent', NULL::text
      FROM public.group_cycle_contributions g WHERE g.paid_at IS NOT NULL AND (g.transaction_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = g.transaction_id)) $q$),
    ('F14','provider callbacks','high','reconciliation',true,true, $q$
      SELECT 'F14:' || d.provider || ':' || d.provider_reference, d.provider || ' ' || d.provider_reference, 'one provider reference maps to one payment record', d.n || ' payment records (' || d.tx || ' transactions) share this provider reference', 0::numeric, d.first_seen, 'payment_references', 'A duplicated provider callback may have credited twice: compare the ledger entries of the transactions', NULL::text
      FROM (SELECT provider, provider_reference, count(*) AS n, count(DISTINCT transaction_id) AS tx, min(created_at) AS first_seen FROM public.payment_references WHERE provider_reference IS NOT NULL GROUP BY provider, provider_reference HAVING count(*) > 1) d $q$),
    ('F15','settlement','medium','reconciliation',false,false, $q$
      SELECT 'F15:' || b.id, 'batch ' || b.batch_date, 'a settlement batch total equals the sum of its transactions', 'batch total ' || b.total_amount || ', transactions sum ' || s.total, abs(b.total_amount - s.total)::numeric, b.created_at, 'settlement_batches vs transactions', 'Investigate before the batch is reported as settled', NULL::text
      FROM public.settlement_batches b CROSS JOIN LATERAL (SELECT coalesce(sum(t.total_amount), 0) AS total FROM public.transactions t WHERE t.settlement_batch_id = b.id) s WHERE b.total_amount <> s.total $q$),
    ('F16','transactions','high','critical_integrity',true,true, $q$
      SELECT 'F16:' || z.id, z.reference, 'a successful transfer debits and credits its full amount', 'debits ' || z.d || ', credits ' || z.c || ', amount ' || z.total_amount, abs(z.d - z.c)::numeric, z.created_at, 'transactions vs ledger_entries', 'Unbalanced transfer: investigate which leg is missing or wrong', NULL::text
      FROM (SELECT t.id, t.reference, t.total_amount, t.created_at, sum(CASE WHEN e.entry_type = 'debit' THEN e.amount ELSE 0 END) AS d, sum(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE 0 END) AS c
            FROM public.transactions t JOIN public.ledger_entries e ON e.transaction_id = t.id WHERE t.transaction_type = 'transfer' AND t.status = 'success' GROUP BY t.id, t.reference, t.total_amount, t.created_at) z WHERE z.d <> z.c OR z.d <> z.total_amount $q$),
    ('F17','identity','medium','security_authorisation',false,true, $q$
      SELECT 'F17:' || left(md5(p.user_id::text), 12), 'user ' || left(md5(p.user_id::text), 12), 'profiles.kyc_tier equals the tier of the verification record (kyc_profiles)', 'profiles tier ' || p.kyc_tier || ', verification record tier ' || k.kyc_tier || ' (' || k.kyc_status || ')', 0::numeric, NULL::timestamptz,
             'profiles vs kyc_profiles', 'Two sources of truth disagree. A tier above the verified record is an authorisation question; a tier below it locks out a verified user. Both need the authorised workflow, never a direct edit', NULL::text
      FROM public.profiles p JOIN public.kyc_profiles k ON k.user_id = p.user_id WHERE p.kyc_tier IS DISTINCT FROM k.kyc_tier $q$),
    ('F20','database controls','critical','security_authorisation',true,true, $q$
      SELECT 'F20:' || r.idx, r.idx, 'required uniqueness index present and valid', CASE WHEN i.indexrelid IS NULL THEN 'missing' ELSE 'invalid' END, 0::numeric, NULL::timestamptz, 'pg_index', 'Restore the index; without it duplicate postings, keys or reversals are possible', NULL::text
      FROM (VALUES ('transactions_idempotency_key_key'), ('ledger_entries_no_duplicate_posting'), ('ledger_entries_movement_key_uniq'), ('transaction_reversals_transaction_id_unique')) r(idx)
      LEFT JOIN pg_class cl ON cl.relname = r.idx AND cl.relnamespace = 'public'::regnamespace LEFT JOIN pg_index i ON i.indexrelid = cl.oid AND i.indisvalid WHERE i.indexrelid IS NULL $q$),
    ('F21','monitor','medium','reconciliation',true,false, $q$
      SELECT 'F21:monitor_run', 'financial_integrity', 'a completed financial_integrity run is recorded in the last 36 hours', 'no completed run is recorded in the last 36 hours (the monitor is not scheduled, or its scheduled job is failing)', 0::numeric, NULL::timestamptz, 'reconciliation_runs', 'Check the scheduled job and the reconciliation coverage watchdog: a monitor that leaves no run record is not an operating control', NULL::text
      WHERE NOT EXISTS (SELECT 1 FROM public.reconciliation_runs r WHERE r.run_type = 'financial_integrity' AND r.status = 'completed' AND r.completed_at > now() - interval '36 hours') $q$),
    ('R01','reconciliation','high','reconciliation',true,true, $q$
      SELECT 'R01:' || k.v, 'money_integrity_report', 'money_integrity_report has nothing needing attention', 'money_integrity_report flags ' || k.v, 0::numeric, NULL::timestamptz, 'public.money_integrity_report', 'See the report section for this key (existing definitions)',
             CASE WHEN k.v IN ('balance_differs_from_ledger','entry_arithmetic_broken','hash_chain_broken','balance_differs_from_last_entry') THEN 'critical' WHEN k.v IN ('reconciliation_not_run_in_36h') THEN 'medium' ELSE NULL END AS sev
      FROM jsonb_array_elements_text(public.money_integrity_report(1440, 3, false) -> 'needs_attention') k(v) $q$)
  ) AS x(key, domain, severity, category, blocks_launch, approval, q)
  LOOP
    v_declared := v_declared + 1; v_t0 := clock_timestamp(); v_n := 0; v_err := NULL; v_arr := '[]'::jsonb;
    BEGIN
      -- one SQL statement per check: findings are aggregated in the database (no per-row appends, which were quadratic), severities are counted BEFORE the row limit, and at most p_limit_per_check rows are returned (ordered by finding_key; the totals stay exact)
      v_sql := $dyn1$WITH q AS (SELECT t.*, coalesce(t.sev, $3) AS sv, (($6 AND t.subject = ANY ($5)) OR ($10 AND t.finding_key = ANY ($11))) AS acc FROM ($dyn1$ || c.q || $dyn2$) AS t(finding_key, subject, expected, observed, amount, first_observed, evidence, recommended_action, sev))
        SELECT coalesce((SELECT jsonb_agg(o) FROM (SELECT jsonb_build_object('finding_key', finding_key, 'check', $1, 'domain', $2, 'severity', sv, 'category', CASE WHEN acc THEN 'known_exception' ELSE $4 END, 'subject', subject, 'expected', expected, 'observed', observed,
                 'amount', amount, 'first_observed', first_observed, 'detected_at', clock_timestamp(), 'evidence', evidence, 'recommended_action', recommended_action, 'blocks_launch', ($7 AND NOT acc), 'human_approval_required', $8,
                 'disposition', CASE WHEN acc THEN 'accepted_known_exception' ELSE 'open' END) AS o FROM q ORDER BY finding_key LIMIT $9) z), '[]'::jsonb),
               (SELECT count(*) FROM q), (SELECT count(*) FROM q WHERE sv = 'critical' AND NOT acc), (SELECT count(*) FROM q WHERE sv = 'high' AND NOT acc), (SELECT count(*) FROM q WHERE sv = 'medium' AND NOT acc), (SELECT count(*) FROM q WHERE acc)$dyn2$;
      EXECUTE v_sql INTO v_arr, v_n, v_c, v_h, v_m, v_a USING c.key, c.domain, c.severity, c.category, p_accepted_accounts, (c.key IN ('F01', 'F02')), c.blocks_launch, c.approval, p_limit_per_check, (c.key IN ('F01', 'F02', 'F04', 'F13', 'F16', 'F17')), p_accepted_keys;
      v_executed := v_executed + 1; v_crit := v_crit + v_c; v_high := v_high + v_h; v_med := v_med + v_m; v_acc := v_acc + v_a; v_total := v_total + v_n; v_findings := v_findings || v_arr;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT; v_err := SQLSTATE || ': ' || v_err; v_failed := v_failed + 1; v_crit := v_crit + 1; v_total := v_total + 1;
      v_findings := v_findings || jsonb_build_object('finding_key', 'MON:' || c.key, 'check', c.key, 'domain', 'monitor', 'severity', 'critical', 'category', 'critical_integrity', 'subject', 'check ' || c.key, 'expected', 'the check executes',
        'observed', 'the check could not run: ' || v_err, 'amount', 0, 'first_observed', NULL, 'detected_at', clock_timestamp(), 'evidence', 'financial_integrity_report', 'recommended_action', 'Fix the cause; until this check runs the system must NOT be considered verified', 'blocks_launch', true, 'human_approval_required', true, 'disposition', 'open');
    END;
    v_checks := v_checks || jsonb_build_object('key', c.key, 'domain', c.domain, 'severity', c.severity, 'executed', v_err IS NULL, 'error', v_err, 'findings', CASE WHEN v_err IS NULL THEN v_n ELSE NULL END, 'returned', CASE WHEN v_err IS NULL THEN jsonb_array_length(v_arr) ELSE NULL END,
      'truncated', CASE WHEN v_err IS NULL THEN v_n > jsonb_array_length(v_arr) ELSE NULL END, 'ms', round(extract(epoch FROM clock_timestamp() - v_t0) * 1000));
  END LOOP;
  RETURN jsonb_build_object('generated_at', now(), 'complete', (v_failed = 0 AND v_executed = v_declared), 'declared_checks', v_declared, 'executed_checks', v_executed, 'failed_checks', v_failed,
    'verdict', CASE WHEN v_failed > 0 OR v_executed <> v_declared THEN 'incomplete' WHEN v_crit > 0 THEN 'critical' WHEN v_high > 0 OR v_med > 0 THEN 'attention' WHEN v_total > 0 THEN 'known_exceptions_only' ELSE 'clean' END,
    'limit_per_check', p_limit_per_check, 'counts', jsonb_build_object('open_critical', v_crit, 'open_high', v_high, 'open_medium', v_med, 'accepted_known_exceptions', v_acc, 'total', v_total),
    'checks', v_checks, 'findings', v_findings);
END $f$;
REVOKE ALL ON FUNCTION public.financial_integrity_report(text[], integer, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.financial_integrity_report(text[], integer, text[]) TO service_role;

CREATE OR REPLACE FUNCTION public.financial_integrity_findings(p_accepted_accounts text[] DEFAULT '{}', p_accepted_keys text[] DEFAULT '{}')
RETURNS TABLE (finding_key text, domain text, severity text, category text, subject text, expected text, observed text, amount numeric, first_observed timestamptz, detected_at timestamptz, evidence text, recommended_action text, blocks_launch boolean, human_approval_required boolean, disposition text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT f ->> 'finding_key', f ->> 'domain', f ->> 'severity', f ->> 'category', f ->> 'subject', f ->> 'expected', f ->> 'observed', (f ->> 'amount')::numeric, (f ->> 'first_observed')::timestamptz, (f ->> 'detected_at')::timestamptz, f ->> 'evidence', f ->> 'recommended_action',
         (f ->> 'blocks_launch')::boolean, (f ->> 'human_approval_required')::boolean, f ->> 'disposition'
  FROM jsonb_array_elements(public.financial_integrity_report(p_accepted_accounts, 1000000, p_accepted_keys) -> 'findings') f
$f$;
REVOKE ALL ON FUNCTION public.financial_integrity_findings(text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.financial_integrity_findings(text[], text[]) TO service_role;
COMMIT;
