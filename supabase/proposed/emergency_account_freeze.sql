-- PROPOSED, NOT APPLIED, NEVER EXECUTED (Wave 8). Narrow emergency freeze for when the ordinary freeze cannot write its administrator-action row.
-- Needs migration 20261125120000 (profile status follows the account by trigger) and the backup-first gate plus founder approval before it is applied anywhere.
-- It freezes ONE account and writes ONE append-only evidence row in the same transaction. If the evidence cannot be written, nothing is frozen and the caller is told so. There is no release function.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.emergency_account_freezes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL,
  account_id  uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('fraud', 'sanctions')),
  reason      text NOT NULL CHECK (length(btrim(reason)) >= 10),
  evidence    text NOT NULL CHECK (length(btrim(evidence)) >= 10),
  actor_id    uuid NOT NULL,
  status_before text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.emergency_account_freezes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.emergency_account_freezes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.emergency_account_freezes TO service_role;

CREATE FUNCTION public.refuse_emergency_freeze_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
BEGIN RAISE EXCEPTION 'emergency freeze records are append-only'; END $f$;
CREATE TRIGGER trg_emergency_freeze_append_only BEFORE UPDATE OR DELETE ON public.emergency_account_freezes FOR EACH ROW EXECUTE FUNCTION public.refuse_emergency_freeze_change();
CREATE TRIGGER trg_emergency_freeze_no_truncate BEFORE TRUNCATE ON public.emergency_account_freezes FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_emergency_freeze_change();

CREATE FUNCTION public.emergency_freeze_account(p_user_id uuid, p_kind text, p_actor uuid, p_reason text, p_evidence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE a public.accounts%ROWTYPE; v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_actor AND is_active) THEN RAISE EXCEPTION 'the actor is not an active administrator' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM public.accounts WHERE owner_id = p_user_id AND owner_type = 'user' AND account_type = 'user_main' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'the user has no customer account' USING ERRCODE = 'CG051'; END IF;
  IF a.account_status::text = 'closed' THEN RAISE EXCEPTION 'a closed account is not changed here' USING ERRCODE = 'CG052'; END IF;
  INSERT INTO public.emergency_account_freezes (user_id, account_id, kind, reason, evidence, actor_id, status_before)
  VALUES (p_user_id, a.id, p_kind, p_reason, p_evidence, p_actor, a.account_status::text) RETURNING id INTO v_id;
  IF a.account_status::text <> 'frozen' THEN UPDATE public.accounts SET account_status = 'frozen'::public.account_status, updated_at = now() WHERE id = a.id; END IF;
  RETURN jsonb_build_object('freeze_id', v_id, 'already_frozen', a.account_status::text = 'frozen');
END $f$;
REVOKE ALL ON FUNCTION public.emergency_freeze_account(uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emergency_freeze_account(uuid, text, uuid, text, text) TO service_role;
COMMIT;
