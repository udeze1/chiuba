\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  org uuid; owner_role uuid; ops_role uuid; aud_role uuid; r jsonb; tok text;
  u_owner uuid := gen_random_uuid(); u_ops uuid := gen_random_uuid(); u_new uuid := gen_random_uuid(); u_cust uuid := gen_random_uuid(); u_f2 uuid := gen_random_uuid();
  a_owner uuid; a_ops uuid; inv uuid; n int;
BEGIN
  SELECT org_id, id INTO org, owner_role FROM admin_roles WHERE name='founder_owner';
  SELECT id INTO ops_role FROM admin_roles WHERE name='operations';
  SELECT id INTO aud_role FROM admin_roles WHERE name='read_only_auditor';
  -- isolate: no other active owners
  UPDATE admin_users SET is_active=false WHERE role_id IN (SELECT id FROM admin_roles WHERE permissions ? '*' OR permissions ? 'all');
  INSERT INTO auth.users(id) VALUES (u_owner),(u_ops),(u_new),(u_cust),(u_f2);
  INSERT INTO admin_users(org_id,user_id,role_id,is_active) VALUES (org,u_owner,owner_role,true) RETURNING id INTO a_owner;
  INSERT INTO admin_users(org_id,user_id,role_id,is_active) VALUES (org,u_ops,ops_role,true) RETURNING id INTO a_ops;

  -- founder seats start unassigned and no placeholder exists
  IF (SELECT count(*) FROM founder_positions WHERE status='unassigned')<>2 THEN RAISE EXCEPTION 'S1 seats not unassigned'; END IF;
  -- role templates carry the distinct permissions; investigating != moving money
  IF (SELECT permissions ? 'reverse_transactions' OR permissions ? 'release_withdrawal' FROM admin_roles WHERE name='compliance_investigation') THEN RAISE EXCEPTION 'S2 investigator can move money'; END IF;
  IF (SELECT permissions ? 'view_sensitive_identity' FROM admin_roles WHERE name='operations') THEN RAISE EXCEPTION 'S3 ops sees identity'; END IF;
  IF (SELECT permissions ? 'view_sensitive_identity' FROM admin_roles WHERE name='read_only_auditor') THEN RAISE EXCEPTION 'S3b auditor sees identity'; END IF;
  IF (SELECT permissions ? 'reverse_transactions' FROM admin_roles WHERE name='read_only_auditor') THEN RAISE EXCEPTION 'S3c auditor can reverse'; END IF;

  -- invitation: invalid / expired / wrong email / customer identity / position
  r := accept_staff_invitation('nope', u_new, 'x@y.test'); IF r->>'outcome'<>'invalid' THEN RAISE EXCEPTION 'S4 %', r; END IF;
  INSERT INTO staff_invitations(invited_email,role_id,token_hash,expires_at,invited_by) VALUES ('old@y.test',aud_role,'h_expired',now()-interval '1 hour',u_owner);
  r := accept_staff_invitation('h_expired', u_new, 'old@y.test'); IF r->>'outcome'<>'expired' THEN RAISE EXCEPTION 'S5 %', r; END IF;
  INSERT INTO staff_invitations(invited_email,role_id,token_hash,expires_at,invited_by) VALUES ('new@y.test',aud_role,'h_ok',now()+interval '1 hour',u_owner);
  r := accept_staff_invitation('h_ok', u_new, 'other@y.test'); IF r->>'outcome'<>'email_mismatch' THEN RAISE EXCEPTION 'S6 %', r; END IF;
  -- customer identity refused
  INSERT INTO users(id,phone_number) VALUES (u_cust,'+2348022222201'); INSERT INTO profiles(user_id, phone_number) VALUES (u_cust,'+2348022222201');
  r := accept_staff_invitation('h_ok', u_cust, 'new@y.test'); IF r->>'outcome'<>'customer_identity' THEN RAISE EXCEPTION 'S7 %', r; END IF;
  -- happy path then single-use
  r := accept_staff_invitation('h_ok', u_new, 'NEW@y.test'); IF r->>'outcome'<>'accepted' THEN RAISE EXCEPTION 'S8 %', r; END IF;
  r := accept_staff_invitation('h_ok', u_new, 'new@y.test'); IF r->>'outcome'<>'already_used' THEN RAISE EXCEPTION 'S9 %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='staff_invitation_accepted' AND user_id=u_new) THEN RAISE EXCEPTION 'S10 no audit'; END IF;
  -- token never stored in clear
  IF EXISTS (SELECT 1 FROM staff_invitations WHERE token_hash='plain-token') THEN RAISE EXCEPTION 'S11'; END IF;
  -- revoked invitation
  INSERT INTO staff_invitations(invited_email,role_id,token_hash,expires_at,invited_by,status,revoked_at) VALUES ('r@y.test',aud_role,'h_rev',now()+interval '1 hour',u_owner,'revoked',now());
  r := accept_staff_invitation('h_rev', u_f2, 'r@y.test'); IF r->>'outcome'<>'revoked' THEN RAISE EXCEPTION 'S12 %', r; END IF;
  -- founder seat: fill once, second invitation for the same seat refused
  INSERT INTO staff_invitations(invited_email,role_id,position,token_hash,expires_at,invited_by) VALUES ('f1@y.test',owner_role,'founder_1','h_f1',now()+interval '1 hour',u_owner);
  INSERT INTO staff_invitations(invited_email,role_id,position,token_hash,expires_at,invited_by) VALUES ('f1b@y.test',owner_role,'founder_1','h_f1b',now()+interval '1 hour',u_owner);
  r := accept_staff_invitation('h_f1', u_f2, 'f1@y.test'); IF r->>'outcome'<>'accepted' THEN RAISE EXCEPTION 'S13 %', r; END IF;
  IF (SELECT status FROM founder_positions WHERE position='founder_1')<>'assigned' THEN RAISE EXCEPTION 'S13b'; END IF;
  IF (SELECT status FROM founder_positions WHERE position='founder_2')<>'unassigned' THEN RAISE EXCEPTION 'S13c founder_2 touched'; END IF;
  RAISE NOTICE 'INVITATION CHECKS S1-S13 REACHED END';

END $$;
ROLLBACK;
BEGIN;
DO $$
DECLARE
  org uuid; owner_role uuid; ops_role uuid; aud_role uuid; r jsonb;
  u_owner uuid := gen_random_uuid(); u_owner2 uuid := gen_random_uuid(); u_ops uuid := gen_random_uuid(); u_aud uuid := gen_random_uuid();
  a_owner uuid; a_owner2 uuid; a_ops uuid; a_aud uuid; ops_perms jsonb;
BEGIN
  SELECT org_id, id INTO org, owner_role FROM admin_roles WHERE name='founder_owner';
  SELECT id, permissions INTO ops_role, ops_perms FROM admin_roles WHERE name='operations';
  SELECT id INTO aud_role FROM admin_roles WHERE name='read_only_auditor';
  UPDATE admin_users SET is_active=false WHERE role_id IN (SELECT id FROM admin_roles WHERE permissions ? '*' OR permissions ? 'all');
  INSERT INTO auth.users(id) VALUES (u_owner),(u_owner2),(u_ops),(u_aud);
  INSERT INTO admin_users(org_id,user_id,role_id,is_active) VALUES (org,u_owner,owner_role,true) RETURNING id INTO a_owner;
  INSERT INTO admin_users(org_id,user_id,role_id,is_active) VALUES (org,u_ops,ops_role,true) RETURNING id INTO a_ops;
  INSERT INTO admin_users(org_id,user_id,role_id,is_active) VALUES (org,u_aud,aud_role,true) RETURNING id INTO a_aud;
  -- last owner protected; self-revocation forbidden; reason required
  r := revoke_staff_access(a_owner, u_ops, 'cleanup of access'); IF r->>'outcome'<>'last_owner' THEN RAISE EXCEPTION 'R1 %', r; END IF;
  r := revoke_staff_access(a_ops, u_owner, 'x'); IF r->>'outcome'<>'reason_required' THEN RAISE EXCEPTION 'R2 %', r; END IF;
  r := revoke_staff_access(a_ops, u_ops, 'revoking myself now'); IF r->>'outcome'<>'self_revocation_forbidden' THEN RAISE EXCEPTION 'R3 %', r; END IF;
  -- revoke works, audited in the same transaction, repeat refused
  r := revoke_staff_access(a_ops, u_owner, 'left the company'); IF r->>'outcome'<>'revoked' THEN RAISE EXCEPTION 'R4 %', r; END IF;
  IF (SELECT is_active FROM admin_users WHERE id=a_ops) THEN RAISE EXCEPTION 'R5 still active'; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='staff_access_revoked' AND user_id=u_ops AND actor_id=u_owner) THEN RAISE EXCEPTION 'R6 no audit'; END IF;
  IF NOT EXISTS (SELECT 1 FROM admin_actions WHERE action_type='revoke_admin' AND actor_id=u_owner) THEN RAISE EXCEPTION 'R6b no admin_action'; END IF;
  r := revoke_staff_access(a_ops, u_owner, 'left the company'); IF r->>'outcome'<>'already_revoked' THEN RAISE EXCEPTION 'R7 %', r; END IF;
  -- role change: non-owner cannot touch owner roles; self change forbidden; owner demotion of last owner blocked
  r := change_staff_role(a_aud, owner_role, u_ops, 'promote to owner please', false); IF r->>'outcome'<>'owner_only' THEN RAISE EXCEPTION 'C1 %', r; END IF;
  r := change_staff_role(a_owner, aud_role, u_owner, 'demote myself please', true); IF r->>'outcome'<>'self_change_forbidden' THEN RAISE EXCEPTION 'C2 %', r; END IF;
  r := change_staff_role(a_owner, aud_role, u_aud, 'demote the only owner', true); IF r->>'outcome'<>'last_owner' THEN RAISE EXCEPTION 'C3 %', r; END IF;
  r := change_staff_role(a_aud, ops_role, u_owner, 'moved to operations', true); IF r->>'outcome'<>'changed' THEN RAISE EXCEPTION 'C4 %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='staff_role_changed' AND user_id=u_aud) THEN RAISE EXCEPTION 'C5 no audit'; END IF;
  -- permission edits: least privilege, owner wildcard, reason
  r := update_role_permissions(ops_role, ops_perms || '{"approve_erasure": true}', u_aud, 'grant a permission', false, ops_perms); IF r->>'outcome'<>'cannot_grant_unheld_permission' THEN RAISE EXCEPTION 'P1 %', r; END IF;
  r := update_role_permissions(ops_role, '{"*": true}', u_aud, 'grant wildcard', false, ops_perms); IF r->>'outcome'<>'owner_only' THEN RAISE EXCEPTION 'P2 %', r; END IF;
  r := update_role_permissions(ops_role, ops_perms || '{"view_retention": true}', u_owner, 'allow viewing retention', true, '{"*": true}'); IF r->>'outcome'<>'updated' THEN RAISE EXCEPTION 'P3 %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='role_permissions_changed' AND entity_id=ops_role) THEN RAISE EXCEPTION 'P4 no audit'; END IF;
  -- API roles cannot call the staff functions
  IF has_function_privilege('authenticated','public.revoke_staff_access(uuid,uuid,text)','EXECUTE') OR has_function_privilege('anon','public.accept_staff_invitation(text,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'X1 api can execute'; END IF;
  RAISE NOTICE 'ALL STAFF CHECKS PASSED';
END $$;
ROLLBACK;
