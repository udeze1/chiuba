-- ROLLBACK of 20261129110000_treasury_event_gaps_coverage (OW-97): removes the read-only extension only; the OW-90 detector is untouched.
BEGIN;
DROP FUNCTION IF EXISTS public.treasury_event_gaps_extended(timestamptz);
COMMIT;
