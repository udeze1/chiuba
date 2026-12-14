import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Maintenance Mode System (Layer 21), live verification.
 *
 * Exercises the real fixes from this pass against a running backend + the
 * real dev DB:
 *   1. The NORMAL/MAINTENANCE/DEGRADED/EMERGENCY casing fix — transitionState()
 *      had been failing every single call since built (wrong value set
 *      entirely: lowercase "active" etc. vs the live, real uppercase CHECK
 *      constraint). Confirmed live before this pass: system_state held only
 *      its original 2026-06-20 seed row, state_history/state_events both had
 *      ZERO rows, ever.
 *   2. A real transition now actually writes system_state, state_history,
 *      and state_events.
 *   3. blockDuringMaintenance now actually blocks a real money-movement route
 *      (POST /wallet/deposit) while the platform is not NORMAL, and stops
 *      blocking it once back to NORMAL.
 *   4. The new manage_system_state permission gate rejects an admin who
 *      doesn't hold it, even one with several OTHER real permissions.
 *   5. state_history's new immutability trigger rejects UPDATE/DELETE even
 *      from the service-role connection (RLS's own no-update/no-delete
 *      policies don't bind service_role at all, since it bypasses RLS).
 *
 * This test transitions the REAL live system_state (dev DB only) and always
 * restores it to NORMAL in a finally block, even on failure.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_maintenance_mode.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}`);
    if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
  }
}

async function createSignedInUser(emailPrefix: string) {
  const email = `${emailPrefix}-${Date.now()}@chiuba-mm-verify.test`;
  const password = `Verify!${Date.now()}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);
  return { userId: created.user.id, token: signIn.session.access_token };
}

async function api(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function main() {
  console.log("=== Maintenance Mode System (Layer 21) — live verification ===\n");

  // ── Admin setup: Superadmin (real transition), and a bare-permission admin
  const { data: superRole } = await supabase.from("admin_roles").select("id").eq("name", "Superadmin").eq("org_id", ORG_ID).single();
  if (!superRole) throw new Error("Superadmin role not found");
  const superAdmin = await createSignedInUser("mm-verify-super");
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: superAdmin.userId, role_id: superRole.id, is_active: true });

  const { data: riskRole } = await supabase.from("admin_roles").select("id").eq("name", "risk_officer").eq("org_id", ORG_ID).single();
  const riskAdmin = await createSignedInUser("mm-verify-risk");
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: riskAdmin.userId, role_id: riskRole!.id, is_active: true });

  const testUser = await createSignedInUser("mm-verify-user");
  const cleanupIds: string[] = [superAdmin.userId, riskAdmin.userId, testUser.userId];

  try {
    // ── 1/2. A real transition actually succeeds and writes all 3 tables ────
    console.log("[1] Real transition NORMAL -> MAINTENANCE");
    const toMaint = await api(superAdmin.token, "POST", "/maintenance/transition", { to: "MAINTENANCE", reason: "verify script — scheduled test" });
    check("transition to MAINTENANCE succeeds (was failing on every call before this pass's casing fix)", toMaint.status === 200 && toMaint.data.to === "MAINTENANCE", toMaint);

    const { data: stateRow } = await supabase.from("system_state").select("*").order("created_at", { ascending: false }).limit(1).single();
    check("system_state.current_state is now 'MAINTENANCE'", stateRow?.current_state === "MAINTENANCE", stateRow);

    const { data: historyRows } = await supabase.from("state_history").select("*").order("created_at", { ascending: false }).limit(1);
    check("state_history got a real row (from_state=NORMAL, to_state=MAINTENANCE) — table had 0 rows, ever, before this pass", historyRows?.[0]?.from_state === "NORMAL" && historyRows?.[0]?.to_state === "MAINTENANCE", historyRows?.[0]);

    const { data: eventRows } = await supabase.from("state_events").select("*").order("created_at", { ascending: false }).limit(1);
    check("state_events got a real row for the transition — table had 0 rows, ever, before this pass", eventRows?.[0]?.event_type === "state_changed_to_MAINTENANCE", eventRows?.[0]);

    // ── 3. blockDuringMaintenance actually blocks a real money-movement route
    console.log("\n[2] blockDuringMaintenance enforcement");
    const depositBlocked = await api(testUser.token, "POST", "/wallet/deposit", { amount: 100 });
    check("POST /wallet/deposit returns 503 SYSTEM_UNAVAILABLE while in MAINTENANCE", depositBlocked.status === 503 && depositBlocked.data.code === "SYSTEM_UNAVAILABLE", depositBlocked);

    // ── Transition back to NORMAL ─────────────────────────────────────────
    console.log("\n[3] Real transition MAINTENANCE -> NORMAL");
    const toNormal = await api(superAdmin.token, "POST", "/maintenance/transition", { to: "NORMAL", reason: "verify script — restoring" });
    check("transition back to NORMAL succeeds", toNormal.status === 200 && toNormal.data.to === "NORMAL", toNormal);

    const depositUnblocked = await api(testUser.token, "POST", "/wallet/deposit", { amount: 100 });
    check("POST /wallet/deposit no longer returns SYSTEM_UNAVAILABLE once back to NORMAL (may still fail for an unrelated reason, e.g. no account)", depositUnblocked.data.code !== "SYSTEM_UNAVAILABLE", depositUnblocked);

    // ── 4. Same-state transition correctly rejected ─────────────────────
    const sameState = await api(superAdmin.token, "POST", "/maintenance/transition", { to: "NORMAL", reason: "should fail" });
    check("transitioning to the current state is correctly rejected (409)", sameState.status === 409, sameState);

    // ── 5. manage_system_state permission gate ──────────────────────────
    console.log("\n[4] manage_system_state permission gate");
    const bareAttempt = await api(riskAdmin.token, "POST", "/maintenance/transition", { to: "MAINTENANCE", reason: "should be rejected" });
    check("risk_officer (holds several OTHER real permissions, but not manage_system_state) gets 403", bareAttempt.status === 403, bareAttempt);

    const { data: stillNormal } = await supabase.from("system_state").select("current_state").order("created_at", { ascending: false }).limit(1).single();
    check("the rejected attempt did not actually change system_state", stillNormal?.current_state === "NORMAL", stillNormal);

    // ── 6. state_history immutability trigger ───────────────────────────
    console.log("\n[5] state_history immutability trigger");
    const { data: anyHistoryRow } = await supabase.from("state_history").select("id").limit(1).single();
    const { error: updateErr } = await supabase.from("state_history").update({ reason: "tampered" }).eq("id", anyHistoryRow!.id);
    check("UPDATE on state_history is rejected even via the service-role connection (RLS alone doesn't bind service_role)", !!updateErr, updateErr);
    const { error: deleteErr } = await supabase.from("state_history").delete().eq("id", anyHistoryRow!.id);
    check("DELETE on state_history is rejected even via the service-role connection", !!deleteErr, deleteErr);
  } finally {
    // ── Always restore NORMAL, even on failure ──────────────────────────
    const { data: finalState } = await supabase.from("system_state").select("current_state").order("created_at", { ascending: false }).limit(1).single();
    if (finalState?.current_state !== "NORMAL") {
      console.log("\n[cleanup] Restoring NORMAL state...");
      await api(superAdmin.token, "POST", "/maintenance/transition", { to: "NORMAL", reason: "verify script cleanup" }).catch(() => {});
    }
    await supabase.from("admin_users").delete().in("user_id", cleanupIds);
    for (const id of cleanupIds) await supabase.auth.admin.deleteUser(id);
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
