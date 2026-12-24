-- Provider-to-internal reconciliation (statement ingestion and matching). ADDITIVE: two new append-only evidence tables and one matching function. It writes findings into the EXISTING
-- reconciliation_mismatches / reconciliation_runs / reconciliation_items tables and changes no money table, no ledger function, no balance.
--   provider_statement_batches  one row per statement the provider (or a fixture) delivered: provider, source, mode (mock / live), period, account, content hash (the same statement is never ingested twice)
--   provider_statement_lines    one row per line, exactly as received (raw kept), normalised to direction / amount / time / reference / status class; exact duplicates are ignored
--   reconcile_provider_statement(batch)   matches every line to OUR records and reports, never forces a match, never creates an adjustment:
--        provider_only_inflow / provider_only_outflow      the provider has a transaction we have no record of
--        provider_amount_mismatch                          both sides know it, the amounts differ
--        provider_status_mismatch                          provider says paid and we say failed / reversed, or provider says failed and we say success
--        provider_confirmed_internal_pending               the provider has settled it and we still say pending (late-arriving evidence we have not applied)
--        provider_not_final                                we say success but the provider shows it pending / unknown
--        provider_direction_mismatch                       an inflow that matches one of our outflows, or the reverse
--        provider_duplicate_line                           the provider shows the same reference twice in the same direction
--        internal_only_no_provider_evidence                we recorded a provider-settled movement that no statement shows (only for periods the statement covers, after a grace window)
--   Re-running is safe: a finding is created once per (type, subject) while it is open. Resolution stays with the existing audited path (resolveMismatch).
-- NOT invented: the provider's real statement format. The normalised columns are provider-neutral; the VFD adapter (lib/providerStatements.ts) maps VFD's DOCUMENTED account-transactions row
-- (transactionType INFLOW / OUTFLOW, transactionId, amount, sessionId, ...). Which provider field equals OUR reference is NOT documented, so matching tries every candidate key (see below) and
-- reports exactly which one matched. Mock fixtures are marked mode='mock' and are never evidence about the live API.
-- ROLLBACK: supabase/proposed/20261111130000_provider_reconciliation.down.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.provider_statement_batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider      text NOT NULL,
  source        text NOT NULL CHECK (source IN ('vfd_account_transactions', 'vfd_virtual_account_transactions', 'manual_import', 'test_fixture')),
  mode          text NOT NULL CHECK (mode IN ('mock', 'live')),
  account_ref   text,
  period_from   timestamptz NOT NULL,
  period_to     timestamptz NOT NULL,
  content_hash  text NOT NULL,
  line_count    integer NOT NULL DEFAULT 0,
  total_inflow  numeric(18, 2) NOT NULL DEFAULT 0,
  total_outflow numeric(18, 2) NOT NULL DEFAULT 0,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to >= period_from),
  UNIQUE (provider, content_hash)
);

CREATE TABLE IF NOT EXISTS public.provider_statement_lines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id      uuid NOT NULL REFERENCES public.provider_statement_batches(id),
  provider      text NOT NULL,
  line_key      text NOT NULL,                                   -- sha256 of provider | ref | direction | amount | time: an exact duplicate line is ignored
  provider_ref  text NOT NULL,
  session_id    text,
  direction     text NOT NULL CHECK (direction IN ('inflow', 'outflow')),
  amount        numeric(18, 2) NOT NULL CHECK (amount > 0),
  currency      text NOT NULL DEFAULT 'NGN',
  occurred_at   timestamptz NOT NULL,
  status_code   text,                                            -- exactly what the provider sent
  status_class  text NOT NULL CHECK (status_class IN ('success', 'failed', 'pending', 'unknown')),   -- the adapter's classification (never guessed here)
  counterparty  jsonb,                                           -- masked / minimal, only what the provider supplies
  raw           jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, line_key)
);
CREATE INDEX IF NOT EXISTS provider_statement_lines_batch_idx ON public.provider_statement_lines (batch_id);
CREATE INDEX IF NOT EXISTS provider_statement_lines_ref_idx ON public.provider_statement_lines (provider, provider_ref, direction);

ALTER TABLE public.provider_statement_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_statement_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_statement_batches, public.provider_statement_lines FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.provider_statement_batches, public.provider_statement_lines TO service_role;
DROP TRIGGER IF EXISTS trg_provider_statement_batches_append_only ON public.provider_statement_batches;
CREATE TRIGGER trg_provider_statement_batches_append_only BEFORE UPDATE OR DELETE ON public.provider_statement_batches FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation();
DROP TRIGGER IF EXISTS trg_provider_statement_lines_append_only ON public.provider_statement_lines;
CREATE TRIGGER trg_provider_statement_lines_append_only BEFORE UPDATE OR DELETE ON public.provider_statement_lines FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation();
DROP TRIGGER IF EXISTS trg_provider_statement_batches_no_truncate ON public.provider_statement_batches;
CREATE TRIGGER trg_provider_statement_batches_no_truncate BEFORE TRUNCATE ON public.provider_statement_batches FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation();
DROP TRIGGER IF EXISTS trg_provider_statement_lines_no_truncate ON public.provider_statement_lines;
CREATE TRIGGER trg_provider_statement_lines_no_truncate BEFORE TRUNCATE ON public.provider_statement_lines FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation();

CREATE OR REPLACE FUNCTION public.reconcile_provider_statement(p_batch_id uuid, p_grace interval DEFAULT interval '2 hours')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
DECLARE
  b public.provider_statement_batches%ROWTYPE; run_id uuid; n_lines integer; n_matched integer; n_new bigint := 0; k bigint;
BEGIN
  SELECT * INTO b FROM public.provider_statement_batches WHERE id = p_batch_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'batch_not_found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('provider_statement:' || p_batch_id::text));              -- one run per batch at a time

  INSERT INTO public.reconciliation_runs (run_type, status, started_at, metadata) VALUES ('provider_statement', 'running', now(), jsonb_build_object('batch_id', b.id, 'provider', b.provider, 'mode', b.mode)) RETURNING id INTO run_id;

  DROP TABLE IF EXISTS _ps_match; DROP TABLE IF EXISTS _ps_find;       -- re-runnable inside one transaction
  CREATE TEMP TABLE _ps_match ON COMMIT DROP AS
  SELECT l.id AS line_id, l.provider, l.provider_ref, l.session_id, l.direction, l.amount AS p_amount, l.status_class, l.occurred_at,
         x.tx_id, x.matched_by, t.transaction_type AS t_type, t.status::text AS t_status, t.total_amount AS t_total,
         COALESCE((SELECT sum(e.amount) FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id WHERE e.transaction_id = x.tx_id AND e.entry_type = 'credit' AND a.account_type <> 'mfb_mirror'), 0) AS credited
    FROM public.provider_statement_lines l
    LEFT JOIN LATERAL (
      SELECT c.tx_id, c.matched_by FROM (
        SELECT pr.transaction_id AS tx_id, 'payment_reference' AS matched_by, 1 AS pri FROM public.payment_references pr WHERE pr.provider = l.provider AND pr.provider_reference = l.provider_ref
        UNION ALL SELECT t1.id, 'transaction_reference', 2 FROM public.transactions t1 WHERE t1.reference = l.provider_ref
        UNION ALL SELECT t2.id, 'metadata_providerReference', 3 FROM public.transactions t2 WHERE t2.metadata->>'providerReference' = l.provider_ref
        UNION ALL SELECT t3.id, 'metadata_sessionId', 4 FROM public.transactions t3 WHERE l.session_id IS NOT NULL AND t3.metadata->>'sessionId' = l.session_id
      ) c ORDER BY c.pri LIMIT 1) x ON true
    LEFT JOIN public.transactions t ON t.id = x.tx_id
   WHERE l.batch_id = p_batch_id;

  SELECT count(*), count(*) FILTER (WHERE tx_id IS NOT NULL) INTO n_lines, n_matched FROM _ps_match;

  -- classify each line into at most one finding (the most serious applicable)
  CREATE TEMP TABLE _ps_find ON COMMIT DROP AS
  SELECT m.*, f.kind, f.severity, f.detail FROM _ps_match m
  CROSS JOIN LATERAL (SELECT
    CASE
      WHEN m.tx_id IS NULL AND m.direction = 'inflow'  THEN 'provider_only_inflow'
      WHEN m.tx_id IS NULL AND m.direction = 'outflow' THEN 'provider_only_outflow'
      WHEN m.direction = 'inflow'  AND m.t_type NOT IN ('deposit', 'suspense_credit') THEN 'provider_direction_mismatch'
      WHEN m.direction = 'outflow' AND m.t_type NOT IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer') THEN 'provider_direction_mismatch'
      WHEN m.direction = 'inflow'  AND m.p_amount <> (CASE WHEN m.credited > 0 THEN m.credited ELSE m.t_total END) THEN 'provider_amount_mismatch'
      WHEN m.direction = 'outflow' AND m.p_amount <> m.t_total THEN 'provider_amount_mismatch'
      WHEN m.status_class = 'success' AND m.t_status IN ('failed', 'reversed') THEN 'provider_status_mismatch'
      WHEN m.status_class = 'failed'  AND m.t_status = 'success' THEN 'provider_status_mismatch'
      WHEN m.status_class = 'success' AND m.t_status IN ('pending', 'processing') THEN 'provider_confirmed_internal_pending'
      WHEN m.status_class IN ('pending', 'unknown') AND m.t_status = 'success' THEN 'provider_not_final'
      ELSE NULL END AS kind,
    CASE
      WHEN m.tx_id IS NULL AND m.direction = 'inflow' THEN 'critical' WHEN m.tx_id IS NULL THEN 'high'
      WHEN m.direction = 'inflow'  AND m.t_type NOT IN ('deposit', 'suspense_credit') THEN 'high'
      WHEN m.direction = 'outflow' AND m.t_type NOT IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer') THEN 'high'
      WHEN m.direction = 'inflow'  AND m.p_amount <> (CASE WHEN m.credited > 0 THEN m.credited ELSE m.t_total END) THEN 'critical'
      WHEN m.direction = 'outflow' AND m.p_amount <> m.t_total THEN 'critical'
      WHEN m.status_class IN ('success', 'failed') AND ((m.status_class = 'success' AND m.t_status IN ('failed', 'reversed')) OR (m.status_class = 'failed' AND m.t_status = 'success')) THEN 'critical'
      WHEN m.status_class = 'success' AND m.t_status IN ('pending', 'processing') THEN 'high'
      WHEN m.status_class IN ('pending', 'unknown') AND m.t_status = 'success' THEN 'medium'
      ELSE NULL END AS severity,
    format('%s %s of %s on %s (provider status %s) vs ours: %s', m.direction, m.provider_ref, m.p_amount, m.occurred_at::date, m.status_class,
           CASE WHEN m.tx_id IS NULL THEN 'no record' ELSE format('%s %s %s (credited %s), matched by %s', m.t_type, m.t_total, m.t_status, m.credited, m.matched_by) END) AS detail
  ) f;

  -- duplicate provider lines: the same reference twice in the same direction (within the batch or already seen in another batch)
  INSERT INTO _ps_find (line_id, provider, provider_ref, session_id, direction, p_amount, status_class, occurred_at, tx_id, matched_by, t_type, t_status, t_total, credited, kind, severity, detail)
  SELECT DISTINCT ON (l.provider, l.provider_ref, l.direction) l.id, l.provider, l.provider_ref, l.session_id, l.direction, l.amount, l.status_class, l.occurred_at, NULL, NULL, NULL, NULL, NULL, 0,
         'provider_duplicate_line', 'high', format('%s %s appears %s times in the provider statements', l.direction, l.provider_ref, d.n)
    FROM public.provider_statement_lines l
    JOIN (SELECT provider, provider_ref, direction, count(*) n FROM public.provider_statement_lines GROUP BY 1, 2, 3 HAVING count(*) > 1) d USING (provider, provider_ref, direction)
   WHERE l.batch_id = p_batch_id ORDER BY l.provider, l.provider_ref, l.direction, l.id;

  -- OUR side with no provider evidence: only inside the period this statement covers, and only after the grace window (a late statement is not a finding)
  INSERT INTO _ps_find (line_id, provider, provider_ref, session_id, direction, p_amount, status_class, occurred_at, tx_id, matched_by, t_type, t_status, t_total, credited, kind, severity, detail)
  SELECT NULL, b.provider, COALESCE(t.reference, t.id::text), NULL, CASE WHEN t.transaction_type IN ('deposit', 'suspense_credit') THEN 'inflow' ELSE 'outflow' END, 0, 'unknown', t.created_at, t.id, NULL, t.transaction_type, t.status::text, t.total_amount, 0,
         'internal_only_no_provider_evidence', 'high',
         format('our %s %s of %s on %s is marked success and appears in no provider statement for %s..%s', t.transaction_type, COALESCE(t.reference, t.id::text), t.total_amount, t.created_at::date, b.period_from::date, b.period_to::date)
    FROM public.transactions t
   WHERE b.mode = 'live' AND t.status = 'success' AND t.created_at >= b.period_from AND t.created_at <= b.period_to - p_grace
     AND t.transaction_type IN ('deposit', 'suspense_credit', 'withdrawal', 'airtime', 'data', 'bill')
     AND (t.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill') OR EXISTS (SELECT 1 FROM public.payment_references pr WHERE pr.transaction_id = t.id AND pr.provider = b.provider))
     AND NOT EXISTS (SELECT 1 FROM public.provider_statement_lines l WHERE l.provider = b.provider AND (l.provider_ref = t.reference OR l.provider_ref IN (SELECT pr.provider_reference FROM public.payment_references pr WHERE pr.transaction_id = t.id) OR l.provider_ref = t.metadata->>'providerReference'));

  -- one item per provider line (the match picture), one finding per (type, subject), ever
  -- the match picture: one item per provider line (matched, or the kind of finding), plus one per internal-only finding
  INSERT INTO public.reconciliation_items (run_id, transaction_id, match_status, variance_amount, notes)
  SELECT run_id, m.tx_id, COALESCE(f.kind, 'matched'), CASE WHEN m.tx_id IS NOT NULL THEN (m.p_amount - CASE WHEN m.direction = 'inflow' AND m.credited > 0 THEN m.credited ELSE m.t_total END)::bigint END,
         left(COALESCE(f.detail, format('%s %s matched by %s', m.direction, m.provider_ref, m.matched_by)), 400)
    FROM _ps_match m LEFT JOIN _ps_find f ON f.line_id = m.line_id AND f.kind IS NOT NULL
  UNION ALL
  SELECT run_id, f.tx_id, f.kind, NULL, left(f.detail, 400) FROM _ps_find f WHERE f.line_id IS NULL AND f.kind IS NOT NULL;

  INSERT INTO public.reconciliation_mismatches (run_id, transaction_id, issue_type, severity, description, resolved)
  SELECT run_id, f.tx_id, f.kind, f.severity, left('[' || b.mode || ' ' || b.provider || '] ' || f.detail, 900) || ' [subject=pstmt:' || f.kind || ':' || f.direction || ':' || f.provider_ref || ']', false
    FROM _ps_find f
   WHERE f.kind IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.reconciliation_mismatches x WHERE x.issue_type = f.kind AND strpos(x.description, '[subject=pstmt:' || f.kind || ':' || f.direction || ':' || f.provider_ref || ']') > 0);
  GET DIAGNOSTICS n_new = ROW_COUNT;

  UPDATE public.reconciliation_runs SET status = 'completed', completed_at = now(),
         metadata = metadata || jsonb_build_object('lines', n_lines, 'matched', n_matched, 'new_findings', n_new, 'findings_by_kind', COALESCE((SELECT jsonb_object_agg(kind, c) FROM (SELECT kind, count(*) c FROM _ps_find WHERE kind IS NOT NULL GROUP BY 1) q), '{}'::jsonb))
   WHERE id = run_id;
  RETURN jsonb_build_object('outcome', 'completed', 'run_id', run_id, 'lines', n_lines, 'matched', n_matched, 'new_findings', n_new,
    'findings_by_kind', COALESCE((SELECT jsonb_object_agg(kind, c) FROM (SELECT kind, count(*) c FROM _ps_find WHERE kind IS NOT NULL GROUP BY 1) q), '{}'::jsonb), 'mode', b.mode);
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_provider_statement(uuid, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_provider_statement(uuid, interval) TO service_role;

COMMIT;
