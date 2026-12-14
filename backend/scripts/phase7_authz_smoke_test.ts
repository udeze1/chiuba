import "../tests/guard/assertScriptTarget";
// Phase 7 — live route-level authorization smoke test. Same pattern as the
// Phase 5/6 live smoke tests (raw fetch against the real running server) —
// deliberately not a new committed supertest suite, matching this
// codebase's explicit "no HTTP layer in this test suite" convention.
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { supabase } from "../src/lib/supabase";

const API = "http://localhost:3000";
const SUPPORT_ADMIN_ROLE_ID = "bcae875f-9228-4c90-8851-27b3797844f5"; // no migrate_group, no "*"
const SUPERADMIN_ROLE_ID = "4c2c716e-40bd-4856-8c20-9ef2b1d57476";
const ORG_ID = "94b405cd-2136-4a48-8535-5128f681dd0c";

async function call(path: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(`${API}${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function makeUser(label: string, adminRoleId?: string) {
  const email = `zz-test-phase7-${label}-${Date.now()}@chiuba.test`;
  const password = "TestPass123!";
  const { data: authData, error } = await supabase.auth.admin.createUser({
    email, password, email_confirm: true, phone: "+2347" + Date.now().toString().slice(-9), phone_confirm: true,
  });
  if (error || !authData.user) throw new Error(`createUser failed: ${error?.message}`);
  const userId = authData.user.id;
  const accountNumber = Date.now().toString().slice(-10);
  const { error: onboardErr } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: authData.user.phone, p_email: email,
    p_full_name: `ZZ_TEST_PHASE7_${label.toUpperCase()}`, p_account_number: accountNumber,
    p_referral_code: `ZZT-${Date.now().toString().slice(-6)}`,
  });
  if (onboardErr) throw new Error(`onboarding failed: ${onboardErr.message}`);
  if (adminRoleId) {
    await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: userId, role_id: adminRoleId, is_active: true });
  }
  return { userId, email, password };
}

async function login(email: string, password: string) {
  const res = await call("/auth/login", { method: "POST", body: { email, password } });
  return res.data.token as string;
}

async function main() {
  const results: Record<string, { status: number; expected: number; pass: boolean }> = {};

  // 1. No token at all.
  const noToken = await call("/admin/groups/migrate/checkpoints");
  results["no_token"] = { status: noToken.status, expected: 401, pass: noToken.status === 401 };

  // 2. Valid, real, non-admin user (registered, no admin_users row at all).
  const plainUser = await makeUser("plainuser");
  const plainToken = await login(plainUser.email, plainUser.password);
  const nonAdmin = await call("/admin/groups/migrate/checkpoints", { token: plainToken });
  results["non_admin_user"] = { status: nonAdmin.status, expected: 403, pass: nonAdmin.status === 403 };

  // 3. Real admin, but WITHOUT migrate_group permission (support_admin role).
  const supportAdmin = await makeUser("supportadmin", SUPPORT_ADMIN_ROLE_ID);
  const supportToken = await login(supportAdmin.email, supportAdmin.password);
  const noMigratePermission = await call("/admin/groups/migrate/checkpoints", { token: supportToken });
  results["admin_without_migrate_group"] = { status: noMigratePermission.status, expected: 403, pass: noMigratePermission.status === 403 };
  // Sanity: this same admin SHOULD be able to access something support_admin genuinely has permission for (freeze_group), to prove this is a real permission-key check, not a blanket admin-role rejection.
  const supportAdminCanListGroups = await call("/admin/groups?limit=1", { token: supportToken });
  results["support_admin_can_access_own_scope"] = { status: supportAdminCanListGroups.status, expected: 200, pass: supportAdminCanListGroups.status === 200 };

  // 4. Real admin WITH migrate_group (via Superadmin's "*" wildcard).
  const superAdmin = await makeUser("superadmin", SUPERADMIN_ROLE_ID);
  const superToken = await login(superAdmin.email, superAdmin.password);
  const hasPermission = await call("/admin/groups/migrate/checkpoints", { token: superToken });
  results["admin_with_migrate_group"] = { status: hasPermission.status, expected: 200, pass: hasPermission.status === 200 };

  // Also verify a member-facing route rejects a mismatched/nonexistent checkpoint cleanly for a real, ordinary user (no admin role needed).
  const memberScoped = await call("/groups/migration-confirmation/00000000-0000-0000-0000-000000000000", { token: plainToken });
  results["member_route_no_claim_found"] = { status: memberScoped.status, expected: 404, pass: memberScoped.status === 404 };

  console.log(JSON.stringify(results, null, 2));
  const allPass = Object.values(results).every(r => r.pass);
  console.log(allPass ? "\nALL AUTHORIZATION CHECKS PASSED" : "\nSOME AUTHORIZATION CHECKS FAILED");

  // Cleanup — deactivate the two admin grants created for this smoke test.
  await supabase.from("admin_users").update({ is_active: false }).in("user_id", [supportAdmin.userId, superAdmin.userId]);

  process.exit(allPass ? 0 : 1);
}
main().catch(err => { console.error(err); process.exit(1); });
