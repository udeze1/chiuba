import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Operational Intelligence (operational_outcomes), live verification.
 *
 * Exercises the real fixes from this pass against a running backend + the
 * real dev DB:
 *   1. The 'data' operation_type_enum fix — every data-bundle purchase's
 *      recordOutcome() call had been silently failing on an invalid-enum
 *      value since the route was built (0 rows, ever, confirmed live before
 *      this pass; 21/5/1/18/2/4/2 for the other 7 operation types).
 *   2. event_id is now actually populated — before this pass, 53/53 live
 *      rows had event_id=NULL, meaning uq_outcomes_event_attempt (the
 *      "VERY IMPORTANT" idempotency index per the spec) could never catch a
 *      real duplicate (Postgres treats every NULL as distinct in a unique
 *      index).
 *   3. is_final/resolved_at are no longer unconditionally set — a
 *      pending_review outcome now correctly stays unresolved until a real
 *      resolution is recorded.
 *   4. resolved_by is now captured when an admin resolves something.
 *   5. The idempotency index actually rejects a real duplicate now that
 *      event_id is populated.
 *   6. GET /admin/operational-outcomes (new route) works end-to-end.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_operational_intelligence.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";
import { recordOutcome } from "../src/lib/outcomes";
import { emitEvent } from "../src/lib/events";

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
  const email = `${emailPrefix}-${Date.now()}@chiuba-oi-verify.test`;
  const password = `Verify!${Date.now()}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);
  return { userId: created.user.id, token: signIn.session.access_token };
}

async function api(token: string, method: string, path: string) {
  const res = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function main() {
  console.log("=== Operational Intelligence — live verification ===\n");

  const testTxId = crypto.randomUUID();

  // Real transactions row (event_id/transaction_id both carry real FKs to
  // events(id)/transactions(id) — confirmed live this pass) and a real event
  // via the actual emitEvent() function, exactly matching how every real
  // call site gets its eventId.
  await supabase.from("transactions").insert({
    id: testTxId, reference: `OIVERIFY-${Date.now()}`, transaction_type: "data",
    status: "success", total_amount: 500, currency: "NGN", initiated_by: null,
  });
  const realEvent = await emitEvent({
    eventType: "utility_confirmed", aggregateId: testTxId, aggregateType: "user",
    payload: { verify: true }, transactionId: testTxId, source: "verify_script",
  });
  const realEventId = realEvent.id!;

  // ── 1. 'data' enum fix ──────────────────────────────────────────────────
  console.log("[1] operation_type_enum 'data' fix");
  await recordOutcome({ transactionId: testTxId, eventId: realEventId, operationType: "data", product: "daily_utilities", status: "success", amount: 500 });
  const { data: dataRow } = await supabase.from("operational_outcomes").select("*").eq("transaction_id", testTxId).eq("operation_type", "data").maybeSingle();
  check("recordOutcome({ operationType: 'data' }) now inserts successfully (was silently failing before)", !!dataRow, dataRow);

  // ── 2. event_id populated ───────────────────────────────────────────────
  console.log("\n[2] event_id threading");
  check("the new row's event_id matches the real event", dataRow?.event_id === realEventId, { expected: realEventId, actual: dataRow?.event_id });

  // ── 3. is_final / resolved_at correctness for pending states ───────────
  console.log("\n[3] is_final / resolved_at correctness");
  const pendingTxId = crypto.randomUUID();
  await supabase.from("transactions").insert({ id: pendingTxId, reference: `OIVERIFY-P-${Date.now()}`, transaction_type: "withdrawal", status: "pending", total_amount: 1000, currency: "NGN" });
  await recordOutcome({ transactionId: pendingTxId, operationType: "withdrawal", product: "daily_utilities", status: "pending_review", amount: 1000, happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "verify" });
  const { data: pendingRow } = await supabase.from("operational_outcomes").select("*").eq("transaction_id", pendingTxId).maybeSingle();
  check("pending_review outcome has is_final=false", pendingRow?.is_final === false, pendingRow);
  check("pending_review outcome has resolved_at=null", pendingRow?.resolved_at === null, pendingRow);
  check("pending_review outcome still has suspense_flagged=true", pendingRow?.suspense_flagged === true, pendingRow);

  // Real admin user — needed for a real resolved_by FK (references
  // auth.users(id), confirmed live this pass) and for the HTTP route check below.
  const { data: riskRole } = await supabase.from("admin_roles").select("id").eq("name", "risk_officer").eq("org_id", ORG_ID).single();
  const admin = await createSignedInUser("oi-verify-admin");
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: admin.userId, role_id: riskRole!.id, is_active: true });

  // ── 4. resolvedBy + failureReason captured ──────────────────────────────
  console.log("\n[4] resolvedBy + failureReason capture");
  const resolvedTxId = crypto.randomUUID();
  await supabase.from("transactions").insert({ id: resolvedTxId, reference: `OIVERIFY-R-${Date.now()}`, transaction_type: "withdrawal", status: "failed", total_amount: 1000, currency: "NGN" });
  await recordOutcome({ transactionId: resolvedTxId, operationType: "withdrawal", product: "daily_utilities", status: "failed", amount: 1000, happyPath: false, frictionType: "manual_review", resolvedBy: admin.userId, failureReason: "manual_review_rejected" });
  const { data: resolvedRow } = await supabase.from("operational_outcomes").select("*").eq("transaction_id", resolvedTxId).maybeSingle();
  check("status='failed' outcome now inserts successfully (was silently failing on failure_reason_required_if_failed)", !!resolvedRow, resolvedRow);
  check("terminal outcome has resolved_by set to the real resolving admin", resolvedRow?.resolved_by === admin.userId, resolvedRow);
  check("terminal outcome has failure_reason='manual_review_rejected'", resolvedRow?.failure_reason === "manual_review_rejected", resolvedRow);
  check("terminal outcome has is_final=true and a real resolved_at", resolvedRow?.is_final === true && !!resolvedRow?.resolved_at, resolvedRow);

  // ── 5. idempotency index now actually catches a duplicate ──────────────
  console.log("\n[5] uq_outcomes_event_attempt idempotency enforcement");
  const dupeTxId1 = crypto.randomUUID();
  const dupeTxId2 = crypto.randomUUID();
  await supabase.from("transactions").insert([
    { id: dupeTxId1, reference: `OIVERIFY-D1-${Date.now()}`, transaction_type: "transfer", status: "success", total_amount: 100, currency: "NGN" },
    { id: dupeTxId2, reference: `OIVERIFY-D2-${Date.now()}`, transaction_type: "transfer", status: "success", total_amount: 100, currency: "NGN" },
  ]);
  const dupeEvent = await emitEvent({
    eventType: "transfer_completed", aggregateId: dupeTxId1, aggregateType: "user",
    payload: { verify: true }, transactionId: dupeTxId1, source: "verify_script",
  });
  const { error: firstErr } = await supabase.from("operational_outcomes").insert({
    event_id: dupeEvent.id, transaction_id: dupeTxId1, correlation_id: dupeTxId1, operation_type: "transfer",
    product: "daily_utilities", status: "success", total_amount: 100, net_amount: 100, attempt_number: 1,
  });
  check("first insert with a given (event_id, attempt_number) succeeds", !firstErr, firstErr);
  const { error: dupeErr } = await supabase.from("operational_outcomes").insert({
    event_id: dupeEvent.id, transaction_id: dupeTxId2, correlation_id: dupeTxId2, operation_type: "transfer",
    product: "daily_utilities", status: "success", total_amount: 100, net_amount: 100, attempt_number: 1,
  });
  check("a second insert with the SAME (event_id, attempt_number) is now rejected (23505) — was silently allowed when event_id was always NULL", dupeErr?.code === "23505", dupeErr);

  // ── 6. GET /admin/operational-outcomes ──────────────────────────────────
  console.log("\n[6] GET /admin/operational-outcomes");
  const listRes = await api(admin.token, "GET", "/admin/operational-outcomes?operation_type=data&limit=5");
  check("route returns 200 with the real data-bundle outcome", listRes.status === 200 && listRes.data.outcomes.some((o: { transaction_id: string }) => o.transaction_id === testTxId), listRes);

  const suspenseRes = await api(admin.token, "GET", "/admin/operational-outcomes?suspense_flagged=true&status=pending_review");
  check("suspense_flagged filter returns the pending_review row created above", suspenseRes.status === 200 && suspenseRes.data.outcomes.some((o: { transaction_id: string }) => o.transaction_id === pendingTxId), suspenseRes);

  // ── Cleanup ─────────────────────────────────────────────────────────────
  await supabase.from("operational_outcomes").delete().in("transaction_id", [testTxId, pendingTxId, resolvedTxId, dupeTxId1, dupeTxId2]);
  await supabase.from("events").delete().in("id", [realEventId, dupeEvent.id].filter(Boolean));
  // OW-60(d): transaction records are not deleted by the application credential (migration 20261117100000, proposed); the synthetic rows stay in this disposable database.
  console.log("[cleanup] synthetic transactions left in place");
  await supabase.from("admin_users").delete().eq("user_id", admin.userId);
  await supabase.auth.admin.deleteUser(admin.userId);

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
