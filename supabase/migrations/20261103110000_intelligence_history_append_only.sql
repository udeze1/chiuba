-- F-DB-1 (approved 2026-11-03): make the intelligence history tables GENUINELY append-only at the database level.
--
-- WHY: these tables were described as append-only, but only by convention. On the hosted development database (inspected read-only before this was written) each has
--   - row level security whose "history_no_update" / "history_no_delete" policies are neutralised by the permissive "backend_service_role" policy (FOR ALL ... USING (true)),
--   - table privileges ARWDDxtm for service_role, anon and authenticated,
--   - no mutation trigger.
-- So the backend role could rewrite or erase history. The evidence log, the group-obligation exemptions and the failure attributions already use the stronger pattern below.
--
-- WHAT (additive; nothing is dropped, no row is read or changed, no policy or existing trigger is touched):
--   1. a BEFORE UPDATE OR DELETE row trigger and a BEFORE TRUNCATE statement trigger on each table, both calling the existing public.evidence_block_mutation()
--      (raises EV002), enabled ALWAYS so they also fire under session_replication_role = replica;
--   2. REVOKE UPDATE, DELETE, TRUNCATE from PUBLIC, anon, authenticated and service_role.
-- UNCHANGED: SELECT and INSERT privileges (the history triggers on the live tables run as the invoking role and INSERT), all RLS policies (incl. history_user_read_own), the live
-- tables, the history trigger functions, owners, and the two history tables that already have their own mutation triggers (state_history, group_member_status_history).
--
-- TABLES (7): behavioral_metrics_history, behavioral_signals_history, capacity_metrics_history, group_behavior_metrics_history, trust_engine_history  (the five intelligence
-- history tables), rule_definitions_history (rule-definition versioning), financial_identity_history (its code comment already calls it an "immutable log").
--
-- CONSEQUENCES to know before applying:
--   * Legitimate application code never updates or deletes these tables (verified by reading backend/src and backend/scripts). The one exception is a manual test script,
--     backend/scripts/integration-test.ts line ~687, which deletes a test user's financial_identity_history rows during cleanup; that cleanup will now fail loudly (EV002).
--   * A future migration that must rewrite history (a backfill) has to disable the trigger explicitly and visibly (ALTER TABLE ... DISABLE TRIGGER ...), inside its own reviewed migration.
--   * DROP TABLE / ALTER TABLE by the table owner are DDL and are not blocked (the append-only guarantee is for rows).
--
-- ROLLBACK (exact; restores the previous state):
--   BEGIN;
--   DO $r$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['behavioral_metrics_history','behavioral_signals_history','capacity_metrics_history','group_behavior_metrics_history',
--       'trust_engine_history','rule_definitions_history','financial_identity_history'] LOOP
--       EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_immutable_row', t);
--       EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_no_truncate', t);
--       EXECUTE format('GRANT UPDATE, DELETE, TRUNCATE ON public.%I TO anon, authenticated, service_role', t);
--   END LOOP; END $r$;
--   COMMIT;
--
-- Depends on 20261030160000 (public.evidence_block_mutation). Tracked, 14-digit version. NOT yet applied anywhere when this file was written.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $mig$
DECLARE
  t text;
  tables text[] := ARRAY['behavioral_metrics_history','behavioral_signals_history','capacity_metrics_history','group_behavior_metrics_history','trust_engine_history','rule_definitions_history','financial_identity_history'];
BEGIN
  -- preconditions: refuse to run against a database that does not match what this migration was written for
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'evidence_block_mutation') THEN
    RAISE EXCEPTION 'intelligence_history_append_only: public.evidence_block_mutation() is missing (apply 20261030160000 first)';
  END IF;
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION 'intelligence_history_append_only: table public.% does not exist', t;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_immutable_row', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation()', 'trg_' || t || '_immutable_row', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER %I', t, 'trg_' || t || '_immutable_row');
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || t || '_no_truncate', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation()', 'trg_' || t || '_no_truncate', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER %I', t, 'trg_' || t || '_no_truncate');
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM PUBLIC, anon, authenticated, service_role', t);
  END LOOP;
END
$mig$;

COMMIT;
