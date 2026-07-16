-- Make ledger immutability a database guarantee, not an RLS/app-discipline
-- convention. RLS's ledger_no_update/ledger_no_delete policies only bind the
-- `public` role (anon/authenticated) — the backend_service_role policy grants
-- ALL (including UPDATE/DELETE) to service_role, which is the role the
-- backend actually authenticates as. A BEFORE trigger fires regardless of
-- role or RLS policy, so this closes that gap unconditionally: no session,
-- including service_role and the table owner, can UPDATE or DELETE a ledger
-- row through normal SQL without first dropping this trigger (which requires
-- table ownership, not just service_role).

CREATE OR REPLACE FUNCTION public.prevent_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is immutable — % is not permitted on any row (attempted on id=%)',
    TG_OP, COALESCE(OLD.id, NULL);
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_ledger_mutation ON public.ledger_entries;

CREATE TRIGGER trg_prevent_ledger_mutation
  BEFORE UPDATE OR DELETE ON public.ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_ledger_mutation();
