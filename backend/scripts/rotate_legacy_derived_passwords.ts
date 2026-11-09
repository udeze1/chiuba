/**
 * Retires the old PIN-derived server passwords on the developer database.
 *
 * Until 2026-11-07 the app set each customer's Supabase password to "chiuba-<phone digits>-<PIN>" when they chose a PIN (POST /auth/set-pin, /auth/change-pin, /auth/change-phone).
 * That is a PIN-sized secret stored on the server. New PINs no longer do this (the server password is random). This script replaces the OLD ones with random values.
 *
 * Who is touched: ONLY accounts whose profile says a PIN was set (profiles.pin_set = true). Test fixtures and developer-tool users have their own known passwords that
 * other tools rely on; they never went through the PIN path and are never touched.
 * What it cannot break: nothing in the app, the backend or the scripts signs in with these passwords (the app signs in with the phone code and a saved session); the phone-code
 * login and device binding do not depend on the password. WHAT IT DOES DO: changing a password ENDS that user's existing sessions (observed on Chiuba-dev: 2 live sessions became 0),
 * so each affected customer signs in once more with a phone code; their PIN on the phone is kept (session expiry keeps the PIN).
 * Recovery: the old password is discarded on purpose. Anyone who needs access recovers it the normal way (phone code), exactly as for a forgotten PIN.
 *
 * Dry run is the default. Apply:  DEV_TOOLS_ENABLED=true npx ts-node --transpile-only scripts/rotate_legacy_derived_passwords.ts --apply
 * Refuses to run unless the environment guard says this is a registered developer database. Never run against production.
 */
import path from "path";
import crypto from "crypto";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { supabase } from "../src/lib/supabase";
import { developerToolsAllowed } from "../src/lib/environmentIsolation";

const ACTION = "legacy_password_rotated";

async function main() {
  process.env.DEV_TOOLS_ENABLED = "true";
  if (!developerToolsAllowed()) throw new Error("Refusing: this is not a registered Developer Edition database.");
  const apply = process.argv.includes("--apply");

  const { data: profiles, error } = await supabase.from("profiles").select("user_id, created_at").eq("pin_set", true).order("created_at", { ascending: true });
  if (error) throw error;
  const ids = (profiles ?? []).map(p => p.user_id as string);

  const { data: already } = await supabase.from("audit_logs").select("entity_id").eq("action", ACTION).in("entity_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  const done = new Set((already ?? []).map(r => r.entity_id as string));
  const todo = (profiles ?? []).filter(p => !done.has(p.user_id as string));

  console.log(`accounts with a PIN set: ${ids.length}; already rotated: ${done.size}; to rotate: ${todo.length}; mode: ${apply ? "APPLY" : "DRY RUN (nothing changes)"}`);
  for (const p of todo) console.log(`  ${String(p.user_id).slice(0, 8)}…  created ${String(p.created_at).slice(0, 10)}`);
  if (!apply) { console.log("dry run complete. Re-run with --apply to rotate."); return; }

  let rotated = 0;
  for (const p of todo) {
    const userId = p.user_id as string;
    const { error: upErr } = await supabase.auth.admin.updateUserById(userId, { password: crypto.randomBytes(32).toString("hex") });   // the value is never printed or stored
    if (upErr) { console.error(`  ${userId.slice(0, 8)}… FAILED: ${upErr.message}`); continue; }
    const { error: auditErr } = await supabase.from("audit_logs").insert({ action: ACTION, user_id: userId, entity_id: userId, entity_type: "user", metadata: { reason: "PIN-derived server password retired (Onboarding Stage)", rotatedAt: new Date().toISOString() } });
    if (auditErr) console.error(`  ${userId.slice(0, 8)}… rotated but audit row failed: ${auditErr.message}`);
    rotated++;
  }
  console.log(`rotated ${rotated} of ${todo.length}`);
}
main().catch(e => { console.error(e.message ?? e); process.exit(1); });
