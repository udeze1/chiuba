-- PROPOSED (2026-11-22, Day 73, W0-C), OW-66 PREPARATION "M6a": ACCOUNT STATUS AUTHORITY AND ATOMIC FREEZE. NOT applied to Chiuba-dev or production; installed ONLY on the local disposable database opfund_verify_v. Rollback: 20261125120000_account_status_authority.down.sql.
-- THIS FILE DECIDES NO POLICY. It prepares the two mechanisms the proposed authority model needs, for the founder to approve or reject (decisions B6 "accounts.account_status is the single truth" and D-MF-35 item 4 "freeze as one atomic write" are NOT made here):
--   1. DERIVATION: accounts.account_status is the authoritative state; profiles.account_status is kept as a derived copy by ONE AFTER UPDATE trigger on accounts (user_main only). The profile column is NOT removed (the freeze state machine, admin list and filters, analytics and the broadcast
--      audience still read it). The trigger covers every writer: the atomic function below, delete_user_account (closure) and any future one. It changes NO existing row: the six historical mismatches are untouched (a separate, evidence-based repair proposal is required).
--   2. ATOMIC FREEZE: set_account_status(user, frozen|active, actor, reason, org) changes accounts.account_status (under the account row lock, so it serialises with every posting), user_admin_state and the admin_actions audit row in ONE transaction. Why: the route today runs
--      three independent writes (Promise.all) and IGNORES their errors, and its upsert onConflict user_id has no unique index to match (user_admin_state has only a primary key on id: Chiuba-dev and the disposable database, read-only check Day 73), so the admin-state write can never succeed and
--      the freeze can report success with parts missing. This function does not depend on ON CONFLICT; a unique index on user_id is added for the existing upsert (the table is empty on Chiuba-dev). It refuses closed accounts (CG052: closure is account deletion and closed is terminal until the founder approves a
--      recovery procedure), an unchanged status (CG053) and anything but frozen or active (CG050). It does not emit events, notify, or check WHO the actor is: the route keeps the freeze_user permission check, events and notifications. It must replace the route's own logAdminAction call to avoid a duplicate audit row.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_admin_state_user_id ON public.user_admin_state (user_id);

CREATE OR REPLACE FUNCTION public.sync_profile_account_status() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
BEGIN
  UPDATE public.profiles SET account_status = NEW.account_status, updated_at = now() WHERE user_id = NEW.owner_id AND account_status IS DISTINCT FROM NEW.account_status;
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.sync_profile_account_status() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_accounts_sync_profile_status ON public.accounts;
CREATE TRIGGER trg_accounts_sync_profile_status AFTER UPDATE OF account_status ON public.accounts FOR EACH ROW
  WHEN (OLD.account_status IS DISTINCT FROM NEW.account_status AND NEW.account_type = 'user_main' AND NEW.owner_type = 'user') EXECUTE FUNCTION public.sync_profile_account_status();

CREATE OR REPLACE FUNCTION public.set_account_status(p_user_id uuid, p_new_status text, p_actor uuid, p_reason text, p_org uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE a public.accounts%ROWTYPE; v_before text;
BEGIN
  IF p_new_status IS NULL OR p_new_status NOT IN ('frozen', 'active') THEN RAISE EXCEPTION 'only frozen or active can be set here (closure is account deletion)' USING ERRCODE = 'CG050'; END IF;
  IF p_user_id IS NULL OR p_actor IS NULL OR p_org IS NULL THEN RAISE EXCEPTION 'user, actor and organisation are required' USING ERRCODE = '22023'; END IF;
  IF p_new_status = 'frozen' AND (p_reason IS NULL OR length(btrim(p_reason)) < 3) THEN RAISE EXCEPTION 'a freeze needs a reason' USING ERRCODE = '22023'; END IF;
  SELECT * INTO a FROM public.accounts WHERE owner_id = p_user_id AND owner_type = 'user' AND account_type = 'user_main' FOR UPDATE;     -- the same row lock every posting takes: serialises a freeze with money movement
  IF NOT FOUND THEN RAISE EXCEPTION 'the user has no customer account' USING ERRCODE = 'CG051'; END IF;
  v_before := a.account_status::text;
  IF v_before = 'closed' THEN RAISE EXCEPTION 'a closed account is terminal and is not changed here' USING ERRCODE = 'CG052'; END IF;
  IF v_before = p_new_status THEN RAISE EXCEPTION 'the account is already %', v_before USING ERRCODE = 'CG053'; END IF;
  UPDATE public.accounts SET account_status = p_new_status::public.account_status, updated_at = now() WHERE id = a.id;                      -- profiles.account_status follows by trigger
  UPDATE public.user_admin_state SET status = p_new_status, freeze_reason = CASE WHEN p_new_status = 'frozen' THEN p_reason ELSE NULL END, updated_at = now(), updated_by = p_actor WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    INSERT INTO public.user_admin_state (org_id, user_id, status, freeze_reason, updated_at, updated_by) VALUES (p_org, p_user_id, p_new_status, CASE WHEN p_new_status = 'frozen' THEN p_reason ELSE NULL END, now(), p_actor);
  END IF;
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (p_org, p_actor, CASE p_new_status WHEN 'frozen' THEN 'freeze_account' ELSE 'unfreeze_account' END, 'user', p_user_id,
          jsonb_build_object('account_status', v_before), CASE WHEN p_new_status = 'frozen' THEN jsonb_build_object('account_status', 'frozen', 'freeze_reason', p_reason) ELSE jsonb_build_object('account_status', 'active') END, p_reason);
  RETURN jsonb_build_object('account_id', a.id, 'before', v_before, 'after', p_new_status);
END $f$;
REVOKE ALL ON FUNCTION public.set_account_status(uuid, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_account_status(uuid, text, uuid, text, uuid) TO service_role;
COMMIT;
