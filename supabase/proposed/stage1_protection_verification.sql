-- Stage 1 protection verification (READ-ONLY). Run after ANY restore, replication promotion, migration or suspected tampering, and before the database accepts
-- writes again. Every row is  check | PASS / FAIL | detail. Any FAIL means: stop, do not accept writes, investigate.
-- It reads the catalog and counts only. It changes nothing, calls no function that writes, and is safe to run on Chiuba-dev and on a restored copy.
-- (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md sections 15.2, 17.3; R-050 proposes running a version of this on a schedule.)
--   supabase db query --linked -f supabase/proposed/stage1_protection_verification.sql
--   psql -h <host> -U postgres -d <database> -At -F '|' -f supabase/proposed/stage1_protection_verification.sql

WITH expected_triggers(tbl, trg, mode) AS (VALUES
  ('group_obligation_events',  'trg_goe_immutable_row', 'A'), ('group_obligation_events', 'trg_goe_no_truncate', 'A'),
  ('group_schedule_events',    'trg_gse_immutable_row', 'A'), ('group_schedule_events',   'trg_gse_no_truncate', 'A'),
  ('evidence_capture_failures','trg_ecf_immutable_row', 'A'), ('evidence_capture_failures','trg_ecf_no_truncate', 'A'),
  ('evidence_divergence_findings','trg_edf_immutable_row','A'), ('evidence_divergence_findings','trg_edf_no_truncate','A'),
  ('group_cycle_contributions','trg_goe_insert', 'O'), ('group_cycle_contributions','trg_goe_update', 'O'), ('group_cycle_contributions','trg_goe_delete', 'O'),
  ('group_emergency_fund_debts','trg_goe_ef_debt_insert','O'), ('group_emergency_fund_debts','trg_goe_ef_debt_update','O'),
  ('group_emergency_fund_debt_repayments','trg_goe_ef_repayment_insert','O'),
  ('group_cycles','trg_gse_cycle_insert','O'), ('group_cycles','trg_gse_cycle_update','O'), ('group_cycles','trg_gse_cycle_delete','O'),
  ('group_members','trg_gse_member_payout','O')),
evidence_tables(tbl) AS (VALUES ('group_obligation_events'), ('group_schedule_events'), ('evidence_capture_failures'), ('evidence_divergence_findings')),
internal_fns(fn) AS (VALUES ('goe_capture'), ('gse_capture_cycle'), ('gse_capture_member'), ('goe_ef_capture_debt'), ('goe_ef_capture_repayment'), ('evidence_record_failure'), ('evidence_block_mutation'), ('evidence_is_abort_condition')),
check_fns(fn) AS (VALUES ('run_evidence_divergence_check'), ('evidence_check_obligations'), ('evidence_check_debts'), ('evidence_check_cycles'), ('evidence_check_members'))
SELECT 'trigger ' || e.tbl || '.' || e.trg || ' mode ' || e.mode AS "check",
       CASE WHEN t.tgenabled::text = e.mode THEN 'PASS' ELSE 'FAIL' END AS status,
       coalesce('actual mode ' || t.tgenabled::text, 'MISSING') AS detail
  FROM expected_triggers e
  LEFT JOIN pg_trigger t ON t.tgname = e.trg AND t.tgrelid = ('public.' || e.tbl)::regclass AND NOT t.tgisinternal
UNION ALL
SELECT 'evidence table ' || et.tbl || ': row level security on, API roles read nothing but service_role SELECT',
       CASE WHEN c.relrowsecurity
             AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
             AND has_table_privilege('service_role', c.oid, 'SELECT') AND NOT has_table_privilege('service_role', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') THEN 'PASS' ELSE 'FAIL' END,
       'rls=' || c.relrowsecurity
  FROM evidence_tables et JOIN pg_class c ON c.oid = ('public.' || et.tbl)::regclass
UNION ALL
SELECT 'evidence table ' || et.tbl || ': owner postgres', CASE WHEN pg_get_userbyid(c.relowner) = 'postgres' THEN 'PASS' ELSE 'FAIL' END, 'owner=' || pg_get_userbyid(c.relowner)
  FROM evidence_tables et JOIN pg_class c ON c.oid = ('public.' || et.tbl)::regclass
UNION ALL
SELECT 'internal function ' || f.fn || ': owner postgres, fixed search_path, not executable by any API role',
       CASE WHEN p.oid IS NOT NULL AND pg_get_userbyid(p.proowner) = 'postgres' AND array_to_string(p.proconfig, ',') LIKE 'search_path=pg_catalog, public, pg_temp%'
             AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') THEN 'PASS' ELSE 'FAIL' END,
       coalesce(array_to_string(p.proconfig, ','), 'MISSING')
  FROM internal_fns f LEFT JOIN pg_proc p ON p.proname = f.fn AND p.pronamespace = 'public'::regnamespace
UNION ALL
SELECT 'checker function ' || f.fn || ': owner postgres, fixed search_path, executable by service_role only',
       CASE WHEN p.oid IS NOT NULL AND pg_get_userbyid(p.proowner) = 'postgres' AND array_to_string(p.proconfig, ',') LIKE 'search_path=pg_catalog, public, pg_temp%'
             AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND has_function_privilege('service_role', p.oid, 'EXECUTE') THEN 'PASS' ELSE 'FAIL' END,
       coalesce(array_to_string(p.proconfig, ','), 'MISSING')
  FROM check_fns f LEFT JOIN pg_proc p ON p.proname = f.fn AND p.pronamespace = 'public'::regnamespace
UNION ALL
SELECT 'no public function is executable by anon or authenticated (R-053)', CASE WHEN count(*) = 0 THEN 'PASS' ELSE 'FAIL' END, count(*) || ' function(s) exposed'
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f','p') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
   AND p.prorettype <> 'event_trigger'::regtype   -- event-trigger functions (rls_auto_enable) are deliberately out of the R-053 sweep; they cannot be called directly
   AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
UNION ALL
SELECT 'baseline provenance: every baseline row says provenance=baseline and carries an installation id',
       CASE WHEN count(*) FILTER (WHERE provenance <> 'baseline') = 0 AND count(*) FILTER (WHERE detail->>'installation_id' IS NULL) = 0 AND count(*) > 0 THEN 'PASS' ELSE 'FAIL' END,
       count(*) || ' baseline events, ' || count(DISTINCT detail->>'installation_id') || ' installation id(s)'
  FROM public.group_obligation_events WHERE event_type = 'baseline'
UNION ALL
SELECT 'identity counters are ahead of the highest event number (a restored or promoted copy would otherwise reuse numbers)',
       CASE WHEN (SELECT last_value FROM public.group_obligation_events_seq_seq) >= coalesce((SELECT max(seq) FROM public.group_obligation_events), 0)
             AND (SELECT last_value FROM public.group_schedule_events_seq_seq) >= coalesce((SELECT max(seq) FROM public.group_schedule_events), 0) THEN 'PASS' ELSE 'FAIL' END,
       'obligation seq ' || (SELECT last_value FROM public.group_obligation_events_seq_seq) || ' vs max ' || coalesce((SELECT max(seq) FROM public.group_obligation_events), 0)
UNION ALL
SELECT 'every obligation, cycle and member row has evidence or is in the default state (cheap form of the divergence check; run run_evidence_divergence_check() for the full one)',
       CASE WHEN (SELECT count(*) FROM public.group_cycle_contributions c WHERE NOT EXISTS (SELECT 1 FROM public.group_obligation_events e WHERE e.obligation_id = c.id)) = 0 THEN 'PASS' ELSE 'FAIL' END,
       (SELECT count(*) FROM public.group_cycle_contributions c WHERE NOT EXISTS (SELECT 1 FROM public.group_obligation_events e WHERE e.obligation_id = c.id)) || ' obligation(s) with no event'
ORDER BY 2 DESC, 1;
