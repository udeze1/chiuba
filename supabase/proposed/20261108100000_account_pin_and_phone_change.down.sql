-- Rollback for 20261108100000_account_pin_and_phone_change.sql. Destroys server-side PIN verifiers and proof/phone-change records (customers would re-enrol their PIN).
DROP FUNCTION IF EXISTS public.complete_phone_change(uuid, uuid);
DROP TABLE IF EXISTS public.phone_change_requests;
DROP TABLE IF EXISTS public.auth_session_proofs;
DROP TABLE IF EXISTS public.account_pins;
