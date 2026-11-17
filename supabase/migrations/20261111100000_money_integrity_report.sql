-- Money-integrity visibility (read-only). Two functions, no table, no trigger, no money function touched, no data written.
--   canonical_transaction_outcome(transaction_id)   derives one of the nine outcomes (initiated, authorised, submitted, pending, succeeded, failed, reversed, unknown; `rejected` exists only in the audit
--                                                    trail because a rejected request never creates a transaction) from the evidence that already exists, and lists anomalies. The database enum
--                                                    transactions.status is NOT changed (frozen Transaction Engine).
--   money_integrity_report(overdue_minutes, sample, exclude_test_fixtures)
--                                                    the conservation / accounting / ageing invariants in one jsonb document: balances against the ledger, entry arithmetic, hash-chain continuity,
--                                                    duplicate postings, success without ledger, money that moved on a failed or reversed transaction, overdue and unknown pending transactions, Emergency Fund
--                                                    debts against their disbursements and repayments, Suspense ageing, reconciliation freshness and open findings.
-- Both are STABLE, SECURITY DEFINER with a fixed search_path, and executable by service_role only (the backend, behind the admin guard). They only SELECT: no temporary table, no write.
-- p_exclude_test_fixtures narrows the report to rows not owned by the ZZ_TEST fixtures (the reconciliation engine's own convention) for noisy development databases; production leaves it false.
-- Scale: the ledger-wide checks read every ledger entry once. That is fine for a pilot; revisit with incremental snapshots before the ledger reaches millions of rows.
-- ROLLBACK: supabase/proposed/20261111100000_money_integrity_report.down.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.canonical_transaction_outcome(p_transaction_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  t public.transactions%ROWTYPE;
  ne integer; deb integer; cre integer; net bigint;
  pref integer; pref_status text[]; attempts text[]; auth_status text; audit_outcome text;
  unknown_marker boolean; outcome text; anomalies text[] := ARRAY[]::text[]; comp bigint := 0;
BEGIN
  SELECT * INTO t FROM public.transactions WHERE id = p_transaction_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false); END IF;

  SELECT count(*), count(*) FILTER (WHERE entry_type = 'debit'), count(*) FILTER (WHERE entry_type = 'credit'),
         COALESCE(sum(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END), 0)
    INTO ne, deb, cre, net FROM public.ledger_entries WHERE transaction_id = t.id;
  SELECT count(*), COALESCE(array_agg(DISTINCT status), ARRAY[]::text[]) INTO pref, pref_status FROM public.payment_references WHERE transaction_id = t.id;
  SELECT COALESCE(array_agg(status::text ORDER BY attempt_number), ARRAY[]::text[]) INTO attempts FROM public.transaction_attempts WHERE transaction_id = t.id;
  SELECT a.status INTO auth_status FROM public.transaction_authorisations a WHERE t.idempotency_key IS NOT NULL AND t.idempotency_key = a.user_id::text || ':' || a.idempotency_key ORDER BY a.created_at DESC LIMIT 1;
  SELECT o.outcome INTO audit_outcome FROM public.audit_logs o WHERE o.transaction_id = t.id AND o.action IN ('payment_outcome', 'system_payment_outcome') ORDER BY o.created_at DESC LIMIT 1;
  unknown_marker := COALESCE(t.metadata->>'providerOutcome', '') = 'unknown';
  -- a reversal does not edit the original: the compensating credit is posted on a separate 'reversal' transaction that points back at the original (reference_id, metadata.originalTransactionId)
  IF t.status::text = 'reversed' THEN
    SELECT COALESCE(sum(e.amount), 0) INTO comp FROM public.ledger_entries e WHERE e.entry_type = 'credit' AND (e.reference_id = t.id OR e.transaction_id IN (SELECT x.id FROM public.transactions x WHERE x.metadata->>'originalTransactionId' = t.id::text));
  END IF;

  IF t.status::text = 'reversed' THEN outcome := 'reversed';
  ELSIF t.status::text = 'failed' THEN outcome := 'failed';
  ELSIF t.status::text = 'success' THEN
    IF ne > 0 THEN outcome := 'succeeded'; ELSE outcome := 'unknown'; anomalies := array_append(anomalies, 'success_without_ledger'); END IF;
  ELSIF unknown_marker THEN outcome := 'unknown';
  ELSIF t.status::text = 'processing' THEN outcome := 'pending';
  ELSIF pref > 0 OR array_length(attempts, 1) > 0 THEN outcome := 'submitted';
  ELSIF ne > 0 THEN outcome := 'pending';
  ELSIF auth_status = 'consumed' THEN outcome := 'authorised';
  ELSE outcome := 'initiated';
  END IF;

  IF t.status::text = 'failed' AND ne > 0 AND net <> 0 THEN anomalies := array_append(anomalies, 'failed_with_net_movement'); END IF;
  IF t.status::text = 'reversed' AND net + comp < 0 THEN anomalies := array_append(anomalies, 'reversed_not_compensated'); END IF;
  IF t.status::text IN ('pending', 'processing') AND ne > 0 THEN anomalies := array_append(anomalies, 'pending_with_ledger_entries'); END IF;
  IF audit_outcome IS NOT NULL AND ((audit_outcome = 'succeeded' AND outcome IN ('failed', 'reversed')) OR (audit_outcome IN ('failed', 'reversed') AND outcome = 'succeeded')) THEN anomalies := array_append(anomalies, 'audit_outcome_disagrees'); END IF;

  RETURN jsonb_build_object('found', true, 'transaction_id', t.id, 'type', t.transaction_type, 'status', t.status::text, 'outcome', outcome, 'amount', t.total_amount,
    'ledger', jsonb_build_object('entries', ne, 'debits', deb, 'credits', cre, 'net', net, 'compensating_credits', comp),
    'evidence', jsonb_build_object('payment_references', pref, 'payment_reference_status', to_jsonb(pref_status), 'attempts', to_jsonb(attempts), 'authorisation', auth_status, 'audit_outcome', audit_outcome, 'provider_outcome_unknown', unknown_marker),
    'anomalies', to_jsonb(anomalies));
END;
$$;

CREATE OR REPLACE FUNCTION public.money_integrity_report(p_overdue_minutes integer DEFAULT 60, p_sample integer DEFAULT 10, p_exclude_test_fixtures boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  overdue interval := make_interval(mins => GREATEST(p_overdue_minutes, 1));
  lim integer := LEAST(GREATEST(p_sample, 0), 50);
  r jsonb := '{}'::jsonb;
  v_bal jsonb; v_arith bigint; v_chain bigint; v_dup bigint; v_orphan bigint; v_last bigint;
  v_swl jsonb; v_fnm jsonb; v_rnc jsonb; v_pwl jsonb; v_overdue jsonb; v_unknown bigint; v_dupkey bigint; v_dupref bigint;
  v_ef jsonb; v_susp jsonb; v_rec jsonb; v_by_status jsonb; blocking text[] := ARRAY[]::text[];
  n bigint;
BEGIN
  -- ledger against balances
  WITH net AS (SELECT account_id, sum(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END) n FROM public.ledger_entries GROUP BY account_id),
       d AS (SELECT a.id, a.account_type::text AS t, a.balance, COALESCE(n.n, 0) AS ledger_net FROM public.accounts a LEFT JOIN net n ON n.account_id = a.id WHERE (NOT p_exclude_test_fixtures OR (a.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%') AND a.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) AND a.balance <> COALESCE(n.n, 0))
  SELECT jsonb_build_object('accounts_diverging', count(*), 'total_difference', COALESCE(sum(balance - ledger_net), 0),
           'sample', COALESCE((SELECT jsonb_agg(jsonb_build_object('account_id', id, 'type', t, 'balance', balance, 'ledger_net', ledger_net)) FROM (SELECT * FROM d ORDER BY abs(balance - ledger_net) DESC LIMIT lim) x), '[]'::jsonb))
    INTO v_bal FROM d;
  SELECT count(*) INTO v_last FROM (SELECT DISTINCT ON (e.account_id) e.account_id, e.balance_after FROM public.ledger_entries e ORDER BY e.account_id, e.created_at DESC, e.id DESC) l JOIN public.accounts a ON a.id = l.account_id WHERE (NOT p_exclude_test_fixtures OR (a.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%') AND a.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) AND a.balance <> l.balance_after;
  SELECT count(*) INTO v_arith FROM public.ledger_entries e JOIN public.accounts sa ON sa.id = e.account_id WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%') AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) AND e.balance_after <> e.balance_before + CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END;
  SELECT count(*) INTO v_chain FROM (SELECT x.previous_hash, lag(x.entry_hash) OVER (PARTITION BY x.account_id ORDER BY x.created_at, x.id) ph, row_number() OVER (PARTITION BY x.account_id ORDER BY x.created_at, x.id) rn FROM public.ledger_entries x JOIN public.accounts sa ON sa.id = x.account_id WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%') AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%')))) c WHERE c.rn > 1 AND c.previous_hash IS DISTINCT FROM c.ph;
  SELECT count(*) INTO v_dup FROM (SELECT e.transaction_id, e.account_id, e.entry_type FROM public.ledger_entries e JOIN public.accounts sa ON sa.id = e.account_id WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%') AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) GROUP BY 1, 2, 3 HAVING count(*) > 1) d;
  SELECT count(*) INTO v_orphan FROM public.ledger_entries e LEFT JOIN public.transactions t ON t.id = e.transaction_id WHERE t.id IS NULL;

  -- transactions against the ledger
  WITH tl AS (SELECT t.id, t.transaction_type tt, t.status::text st, t.total_amount amt, t.created_at,
                     (SELECT count(*) FROM public.ledger_entries e WHERE e.transaction_id = t.id) ne,
                     (SELECT COALESCE(sum(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END), 0) FROM public.ledger_entries e WHERE e.transaction_id = t.id) net,
                     t.metadata
                FROM public.transactions t WHERE NOT p_exclude_test_fixtures OR t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%'))
  SELECT
    (SELECT jsonb_build_object('count', COALESCE(sum(c), 0), 'by_type', COALESCE(jsonb_object_agg(tt, c) FILTER (WHERE tt IS NOT NULL), '{}'::jsonb), 'sample', COALESCE((SELECT jsonb_agg(id) FROM (SELECT id FROM tl WHERE st IN ('success') AND ne = 0 ORDER BY created_at DESC LIMIT lim) q), '[]'::jsonb)) FROM (SELECT tt, count(*) c FROM tl WHERE st = 'success' AND ne = 0 GROUP BY tt) g),
    (SELECT jsonb_build_object('count', count(*), 'sample', COALESCE(jsonb_agg(id) FILTER (WHERE rn <= lim), '[]'::jsonb)) FROM (SELECT id, row_number() OVER (ORDER BY created_at DESC) rn FROM tl WHERE st = 'failed' AND ne > 0 AND net <> 0) q),
    (SELECT jsonb_build_object('count', count(*), 'amount', COALESCE(sum(-net), 0), 'sample', COALESCE(jsonb_agg(id) FILTER (WHERE rn <= lim), '[]'::jsonb)) FROM (SELECT id, net, row_number() OVER (ORDER BY created_at DESC) rn FROM tl WHERE st = 'reversed' AND net < 0 AND net + (SELECT COALESCE(sum(e.amount), 0) FROM public.ledger_entries e WHERE e.entry_type = 'credit' AND (e.reference_id = tl.id OR e.transaction_id IN (SELECT x.id FROM public.transactions x WHERE x.metadata->>'originalTransactionId' = tl.id::text))) < 0) q),
    (SELECT jsonb_build_object('count', count(*), 'amount', COALESCE(sum(amt), 0), 'sample', COALESCE(jsonb_agg(id) FILTER (WHERE rn <= lim), '[]'::jsonb)) FROM (SELECT id, amt, row_number() OVER (ORDER BY created_at) rn FROM tl WHERE st IN ('pending', 'processing') AND ne > 0 AND created_at < now() - overdue) q),
    (SELECT jsonb_build_object('count', count(*), 'oldest_minutes', COALESCE(floor(extract(epoch FROM (now() - min(created_at))) / 60), 0), 'by_type', COALESCE((SELECT jsonb_object_agg(tt, c) FROM (SELECT tt, count(*) c FROM tl WHERE st IN ('pending', 'processing') AND created_at < now() - overdue GROUP BY tt) g), '{}'::jsonb)) FROM tl WHERE st IN ('pending', 'processing') AND created_at < now() - overdue),
    (SELECT count(*) FROM tl WHERE st IN ('pending', 'processing') AND COALESCE(metadata->>'providerOutcome', '') = 'unknown'),
    (SELECT COALESCE(jsonb_object_agg(st, c), '{}'::jsonb) FROM (SELECT st, count(*) c FROM tl GROUP BY st) g)
  INTO v_swl, v_fnm, v_rnc, v_pwl, v_overdue, v_unknown, v_by_status;
  SELECT count(*) INTO v_dupkey FROM (SELECT idempotency_key FROM public.transactions WHERE idempotency_key IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d;
  SELECT count(*) INTO v_dupref FROM (SELECT provider, provider_reference FROM public.payment_references WHERE provider_reference IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1) d;

  -- Emergency Fund debts must be backed by a real disbursement and agree with their repayments
  SELECT jsonb_build_object(
    'debts', (SELECT count(*) FROM public.group_emergency_fund_debts),
    'unproven_disbursement', (SELECT count(*) FROM public.group_emergency_fund_debts d WHERE d.disbursement_transaction_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = d.disbursement_transaction_id)),
    'repaid_vs_repayments_mismatch', (SELECT count(*) FROM (SELECT d.id FROM public.group_emergency_fund_debts d LEFT JOIN public.group_emergency_fund_debt_repayments r ON r.debt_id = d.id GROUP BY d.id, d.repaid_amount HAVING d.repaid_amount <> COALESCE(sum(r.amount), 0)) x),
    'repayments_without_ledger', (SELECT count(*) FROM public.group_emergency_fund_debt_repayments r WHERE r.transaction_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = r.transaction_id)))
  INTO v_ef;

  -- Suspense: money held for a sender nobody has matched
  SELECT jsonb_build_object('balance', COALESCE((SELECT sum(balance) FROM public.accounts WHERE account_type = 'suspense'), 0),
    'held_credits', (SELECT count(*) FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id AND a.account_type = 'suspense' WHERE e.entry_type = 'credit'),
    'oldest_credit_hours', (SELECT COALESCE(floor(extract(epoch FROM (now() - min(e.created_at))) / 3600), 0) FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id AND a.account_type = 'suspense' WHERE e.entry_type = 'credit'))
  INTO v_susp;

  -- reconciliation: has it run recently and what is open
  SELECT jsonb_build_object('last_completed_run', (SELECT max(completed_at) FROM public.reconciliation_runs WHERE status = 'completed'),
    'hours_since_last_completed_run', (SELECT floor(extract(epoch FROM (now() - max(completed_at))) / 3600) FROM public.reconciliation_runs WHERE status = 'completed'),
    'open_findings', (SELECT count(*) FROM public.reconciliation_mismatches WHERE NOT resolved),
    'open_by_severity', COALESCE((SELECT jsonb_object_agg(severity, c) FROM (SELECT severity, count(*) c FROM public.reconciliation_mismatches WHERE NOT resolved GROUP BY 1) g), '{}'::jsonb),
    'oldest_open_finding_days', (SELECT floor(extract(epoch FROM (now() - min(created_at))) / 86400) FROM public.reconciliation_mismatches WHERE NOT resolved))
  INTO v_rec;

  -- what needs a person (a non-zero count on any of these)
  IF (v_bal->>'accounts_diverging')::bigint > 0 THEN blocking := array_append(blocking, 'balance_differs_from_ledger'); END IF;
  IF v_last > 0 THEN blocking := array_append(blocking, 'balance_differs_from_last_entry'); END IF;
  IF v_arith > 0 THEN blocking := array_append(blocking, 'entry_arithmetic_broken'); END IF;
  IF v_chain > 0 THEN blocking := array_append(blocking, 'hash_chain_broken'); END IF;
  IF v_dup > 0 THEN blocking := array_append(blocking, 'duplicate_ledger_postings'); END IF;
  IF v_orphan > 0 THEN blocking := array_append(blocking, 'ledger_entry_without_transaction'); END IF;
  IF (v_swl->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'success_without_ledger'); END IF;
  IF (v_fnm->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'failed_transaction_with_net_movement'); END IF;
  IF (v_rnc->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'reversed_without_full_compensation'); END IF;
  IF (v_pwl->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'overdue_pending_with_ledger_entries'); END IF;
  IF (v_overdue->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'overdue_pending_transactions'); END IF;
  IF v_unknown > 0 THEN blocking := array_append(blocking, 'unknown_provider_outcomes'); END IF;
  IF v_dupkey > 0 THEN blocking := array_append(blocking, 'duplicate_idempotency_keys'); END IF;
  IF v_dupref > 0 THEN blocking := array_append(blocking, 'duplicate_provider_references'); END IF;
  IF (v_ef->>'unproven_disbursement')::bigint > 0 THEN blocking := array_append(blocking, 'ef_debt_without_proven_disbursement'); END IF;
  IF (v_ef->>'repaid_vs_repayments_mismatch')::bigint > 0 THEN blocking := array_append(blocking, 'ef_repaid_amount_differs_from_repayments'); END IF;
  IF (v_ef->>'repayments_without_ledger')::bigint > 0 THEN blocking := array_append(blocking, 'ef_repayment_without_ledger'); END IF;
  IF (v_susp->>'balance')::bigint <> 0 THEN blocking := array_append(blocking, 'suspense_balance_held'); END IF;
  IF v_rec->>'hours_since_last_completed_run' IS NULL OR (v_rec->>'hours_since_last_completed_run')::numeric > 36 THEN blocking := array_append(blocking, 'reconciliation_not_run_in_36h'); END IF;
  IF (v_rec->>'open_findings')::bigint > 0 THEN blocking := array_append(blocking, 'open_reconciliation_findings'); END IF;

  SELECT count(*) INTO n FROM public.ledger_entries;
  RETURN jsonb_build_object('generated_at', now(), 'scope', jsonb_build_object('exclude_test_fixtures', p_exclude_test_fixtures, 'overdue_minutes', p_overdue_minutes),
    'ledger', jsonb_build_object('entries', n, 'accounts_checked', (SELECT count(*) FROM public.accounts sa WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%') AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%')))), 'balance_vs_ledger', v_bal, 'balance_vs_last_entry', v_last, 'entry_arithmetic_breaks', v_arith, 'hash_chain_breaks', v_chain, 'duplicate_postings', v_dup, 'entries_without_transaction', v_orphan),
    'transactions', jsonb_build_object('by_status', v_by_status, 'success_without_ledger', v_swl, 'failed_with_net_movement', v_fnm, 'reversed_not_compensated', v_rnc, 'pending_with_ledger_entries_overdue', v_pwl, 'overdue_pending', v_overdue, 'unknown_provider_outcome', v_unknown, 'duplicate_idempotency_keys', v_dupkey, 'duplicate_provider_references', v_dupref),
    'emergency_fund', v_ef, 'suspense', v_susp, 'reconciliation', v_rec,
    'needs_attention', to_jsonb(blocking), 'verdict', CASE WHEN cardinality(blocking) = 0 THEN 'clean' ELSE 'attention' END);
END;
$$;

REVOKE ALL ON FUNCTION public.canonical_transaction_outcome(uuid), public.money_integrity_report(integer, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_transaction_outcome(uuid), public.money_integrity_report(integer, integer, boolean) TO service_role;

COMMIT;
