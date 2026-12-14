-- PROPOSED (2026-11-28, revised Stage 1 of the closure programme), Pillar 3: NOT applied to Chiuba-dev or production. Rollback: 20261130100000_contribution_paid_requires_transaction.down.sql.
-- WHY: group_cycle_contributions lets a row carry a paid status (paid_early, paid_on_time, paid_late, recovered) with no transaction, or with an unrelated one. Only the application path guarantees the link.
-- WHY A TRIGGER AND NOT A "NOT VALID" CHECK (measured on a disposable database, see PILLAR3_CONTRIBUTION_GUARD_REPORT.md): PostgreSQL evaluates a NOT VALID check on EVERY updated row, so any unrelated update of a legacy
-- violating row (touching updated_at, ef_coverage_claimed_at, ...) would fail, and it could never be validated. This trigger checks only inserts and updates that change status or transaction_id, so legacy rows stay untouched.
-- THE LINK IS CHECKED, NOT JUST ITS PRESENCE. A paid row must reference a transaction that (1) exists, (2) is a 'contribution', (3) was initiated by the row's own user, (4) records the row's group and cycle in its metadata
-- (both real writers, routes/groups.ts contribute and lib/devEdition/simulation.ts, always write transaction_type 'contribution', initiated_by = the paying user and metadata group_id and cycle), and (5) is not already claimed by another
-- contribution row. The transaction's STATUS is deliberately not checked: the route writes the paid row in parallel with the transaction's success mark, so a status test would race.
-- BLOCKS: a paid insert or a status/transaction change leaving a paid status with no transaction or a transaction that fails (1) to (5), including releasing the claim of a paid row.
-- ALLOWS: pending and missed rows with or without a claim; claim then pay; the recovery jobs that mark a claimed row paid; legacy rows left untouched.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.group_cycle_contributions_paid_requires_transaction() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
DECLARE t record;
BEGIN
  IF NEW.status IN ('paid_early','paid_on_time','paid_late','recovered')
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.transaction_id IS DISTINCT FROM NEW.transaction_id) THEN
    IF NEW.transaction_id IS NULL THEN
      RAISE EXCEPTION 'a paid contribution requires its transaction (contribution %, status %)', NEW.id, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.transaction_type, x.initiated_by, x.metadata INTO t FROM public.transactions x WHERE x.id = NEW.transaction_id;
    IF NOT FOUND OR t.transaction_type IS DISTINCT FROM 'contribution' OR t.initiated_by IS DISTINCT FROM NEW.user_id
       OR (t.metadata ->> 'group_id') IS DISTINCT FROM NEW.group_id::text OR (t.metadata ->> 'cycle') IS DISTINCT FROM NEW.cycle_number::text THEN
      RAISE EXCEPTION 'a paid contribution must reference its own contribution transaction (contribution %, transaction %)', NEW.id, NEW.transaction_id USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.group_cycle_contributions o WHERE o.transaction_id = NEW.transaction_id AND o.id <> NEW.id) THEN
      RAISE EXCEPTION 'transaction % already belongs to another contribution', NEW.transaction_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_contribution_paid_requires_transaction ON public.group_cycle_contributions;
CREATE TRIGGER trg_contribution_paid_requires_transaction BEFORE INSERT OR UPDATE ON public.group_cycle_contributions FOR EACH ROW EXECUTE FUNCTION public.group_cycle_contributions_paid_requires_transaction();
COMMIT;
