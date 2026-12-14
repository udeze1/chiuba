/**
 * Creates (or resets the password of) the Developer Edition dashboard admin.
 * Refuses to run unless the environment guard says developer tools are allowed,
 * i.e. only against a registered developer database with APP_ENV=development.
 *
 * Run: DEV_TOOLS_ENABLED=true npx ts-node --transpile-only scripts/dev_edition_admin.ts
 * Prints the email and a fresh random password. Nothing here touches ledger data.
 */
import path from "path";
import crypto from "crypto";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { supabase } from "../src/lib/supabase";
import { developerToolsAllowed } from "../src/lib/environmentIsolation";

const EMAIL = "dev-admin@chiuba.dev";
const ROLE = "dev_edition_super_admin";

async function main() {
  process.env.DEV_TOOLS_ENABLED = "true";
  if (!developerToolsAllowed()) throw new Error("Refusing: this is not a Developer Edition environment.");
  const orgId = process.env.CHIUBA_ORG_ID;
  if (!orgId) throw new Error("CHIUBA_ORG_ID missing");
  const password = "Dev-" + crypto.randomBytes(9).toString("base64url");

  let userId: string | undefined;
  for (let page = 1; page < 20 && !userId; page++) {
    const { data } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    userId = data?.users.find((u) => u.email === EMAIL)?.id;
    if (!data?.users.length) break;
  }
  if (userId) {
    const { error } = await supabase.auth.admin.updateUserById(userId, { password, email_confirm: true });
    if (error) throw error;
  } else {
    const { data, error } = await supabase.auth.admin.createUser({ email: EMAIL, password, email_confirm: true });
    if (error || !data.user) throw error ?? new Error("create failed");
    userId = data.user.id;
  }

  let { data: role } = await supabase.from("admin_roles").select("id").eq("org_id", orgId).eq("name", ROLE).maybeSingle();
  if (!role) {
    const r = await supabase.from("admin_roles").insert({ org_id: orgId, name: ROLE, permissions: { "*": true } }).select("id").single();
    if (r.error) throw r.error;
    role = r.data;
  }
  const { data: existing } = await supabase.from("admin_users").select("id").eq("user_id", userId).maybeSingle();
  if (existing) {
    await supabase.from("admin_users").update({ role_id: role!.id, is_active: true }).eq("id", existing.id);
  } else {
    const r = await supabase.from("admin_users").insert({ org_id: orgId, user_id: userId, role_id: role!.id, is_active: true });
    if (r.error) throw r.error;
  }
  console.log(JSON.stringify({ email: EMAIL, password }, null, 2));
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
