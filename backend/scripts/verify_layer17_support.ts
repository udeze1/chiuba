import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Layer 17 Customer Support System, live end-to-end verification.
 *
 * Exercises the real HTTP routes (not just the underlying functions) against
 * a running backend + the real dev DB: creates a real Supabase-auth customer
 * and a real support_admin, then runs the full lifecycle — create ticket,
 * assign, reply, escalate, status transitions, attachment upload against the
 * real ticket-attachments bucket, open + resolve a chargeback (denied) — and
 * confirms every fix from this pass actually took effect: permission gating,
 * the four previously-missing events, the CHARGEBACK_DENIED signal, and
 * signed-URL attachment reads.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_layer17_support.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID!;

// signInWithPassword on a shared client mutates that client's own session
// state for every subsequent call — reusing the service-role `supabase`
// import for sign-in would silently downgrade every later query in this
// script to run as that signed-in user (RLS-blocked) instead of service
// role. Each sign-in gets its own throwaway client instance instead.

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
  const email = `${emailPrefix}-${Date.now()}@chiuba-l17-verify.test`;
  const password = `Verify!${Date.now()}`;
  const { data: created, error } = await supabase.auth.admin.createUser({
    email, password, email_confirm: true,
  });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);

  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);

  return { userId: created.user.id, token: signIn.session.access_token };
}

async function api(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  return { status: res.status, data };
}

async function main() {
  console.log("CHiUBA — Layer 17 Support System, live verification");
  console.log("========================================================");

  console.log("\n[Setup] Creating real test customer + support_admin");
  const customer = await createSignedInUser("l17-customer");
  const agent = await createSignedInUser("l17-agent");

  const { data: supportRole } = await supabase
    .from("admin_roles").select("id, permissions").eq("name", "support_admin").eq("org_id", ORG_ID).single();
  if (!supportRole) throw new Error("support_admin role not found — did the migration apply?");
  check("support_admin role has manage_support + resolve_chargebacks", supportRole.permissions.manage_support === true && supportRole.permissions.resolve_chargebacks === true, supportRole.permissions);

  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: agent.userId, role_id: supportRole.id, is_active: true });

  // Also create a NO-PERMISSION admin to prove the gate actually rejects.
  const bareAdmin = await createSignedInUser("l17-bare-admin");
  const { data: bareRole } = await supabase
    .from("admin_roles").insert({ org_id: ORG_ID, name: `l17_bare_${Date.now()}`, permissions: {} }).select("id").single();
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: bareAdmin.userId, role_id: bareRole!.id, is_active: true });

  // ── 1. Create ticket ──────────────────────────────────────────────────────
  console.log("\n[1] Ticket creation");
  const createRes = await api(customer.token, "POST", "/support/tickets", {
    topic: "Transactions & Payments", issue: "Failed transaction", description: "Live verification test ticket",
  });
  check("ticket created (201)", createRes.status === 201, createRes.data);
  const ticketId: string = createRes.data.ticketId;

  const { data: createdEvent } = await supabase.from("events").select("id").eq("event_type", "support_ticket_created").eq("aggregate_id", customer.userId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  check("support_ticket_created event emitted", !!createdEvent);

  // ── 2. Permission gate rejects a no-permission admin ────────────────────────
  console.log("\n[2] Permission gating");
  const rejected = await api(bareAdmin.token, "PATCH", `/support/admin/tickets/${ticketId}/status`, { status: "in_progress" });
  check("bare admin (no manage_support) is rejected with 403", rejected.status === 403, rejected.data);

  // ── 3. Assign (real admin) — was missing an event entirely ─────────────────
  console.log("\n[3] Assign");
  const assignRes = await api(agent.token, "PATCH", `/support/admin/tickets/${ticketId}/assign`, { agentId: agent.userId });
  check("assign succeeds (200)", assignRes.status === 200, assignRes.data);
  const { data: assignedEvent } = await supabase.from("events").select("id").eq("event_type", "support_ticket_assigned").eq("aggregate_id", customer.userId).contains("payload", { ticketId }).maybeSingle();
  check("support_ticket_assigned event emitted (was completely missing before this pass)", !!assignedEvent);

  // ── 4. Escalate — was missing an event entirely ─────────────────────────────
  console.log("\n[4] Escalate");
  const escalateRes = await api(agent.token, "POST", `/support/admin/tickets/${ticketId}/escalate`, { reason: "Live verification escalation", toTeam: "fraud-team" });
  check("escalate succeeds (201)", escalateRes.status === 201, escalateRes.data);
  const { data: escalatedEvent } = await supabase.from("events").select("id").eq("event_type", "support_ticket_escalated").eq("aggregate_id", customer.userId).contains("payload", { ticketId }).maybeSingle();
  check("support_ticket_escalated event emitted (was completely missing before this pass)", !!escalatedEvent);

  // ── 5. Agent reply ───────────────────────────────────────────────────────
  console.log("\n[5] Agent reply");
  const replyRes = await api(agent.token, "POST", `/support/admin/tickets/${ticketId}/messages`, { message: "We're looking into this." });
  check("agent reply succeeds (201)", replyRes.status === 201, replyRes.data);

  // ── 6. Attachment upload — bucket previously didn't exist at all ───────────
  console.log("\n[6] Attachment upload");
  const uploadUrlRes = await api(customer.token, "GET", "/support/upload-url?contentType=image/png");
  check("GET /support/upload-url succeeds (bucket now provisioned)", uploadUrlRes.status === 200, uploadUrlRes.data);
  if (uploadUrlRes.status === 200) {
    const putRes = await fetch(uploadUrlRes.data.uploadUrl, {
      method: "PUT", headers: { "Content-Type": "image/png" }, body: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    });
    check("PUT to signed upload URL succeeds", putRes.ok, { status: putRes.status });

    const attachRes = await api(customer.token, "POST", `/support/tickets/${ticketId}/attachments`, { fileUrl: uploadUrlRes.data.path, fileType: "image/png" });
    check("POST attachment record succeeds (201)", attachRes.status === 201, attachRes.data);

    const detailRes = await api(customer.token, "GET", `/support/tickets/${ticketId}`);
    const att = detailRes.data.attachments?.[0];
    check("ticket detail returns a signed read URL, not a raw path", !!att?.signedUrl && att.signedUrl.startsWith("http"), att);
  }

  // ── 7. Status transition ────────────────────────────────────────────────
  // Ticket is already "in_progress" — the assign step (3) moves it there,
  // same as a real agent picking up a ticket. Test the next real transition.
  console.log("\n[7] Status transition");
  const statusRes = await api(agent.token, "PATCH", `/support/admin/tickets/${ticketId}/status`, { status: "resolved" });
  check("status transition in_progress->resolved succeeds", statusRes.status === 200, statusRes.data);
  const trulyInvalid = await api(agent.token, "PATCH", `/support/admin/tickets/${ticketId}/status`, { status: "bogus_status" });
  check("invalid status value rejected (400)", trulyInvalid.status === 400, trulyInvalid.data);
  // Re-open for the chargeback step below, which expects to resolve it itself.
  await api(agent.token, "PATCH", `/support/admin/tickets/${ticketId}/status`, { status: "open" });

  // ── 8. Chargeback — open + resolve as denied ────────────────────────────
  console.log("\n[8] Chargeback open + resolve (denied)");
  const { data: candidateTxs } = await supabase.from("transactions").select("id").eq("status", "success").limit(200);
  const { data: existingChargebacks } = await supabase.from("chargeback_cases").select("transaction_id");
  const chargedTxIds = new Set((existingChargebacks ?? []).map((c) => c.transaction_id));
  const txRow = (candidateTxs ?? []).find((t) => !chargedTxIds.has(t.id));

  if (!txRow) {
    console.log("  SKIP  no real transaction without an existing chargeback found in dev DB");
  } else {
    const beforeResolve = new Date().toISOString();
    const openRes = await api(agent.token, "POST", "/support/admin/chargebacks", { transactionId: txRow.id, ticketId, notes: "Opened for live verification" });
    check("chargeback opened (201)", openRes.status === 201, openRes.data);
    const caseId = openRes.data.chargeback?.id;

    const resolveRes = await api(agent.token, "PATCH", `/support/admin/chargebacks/${caseId}/resolve`, { resolution: "denied", notes: "Claim found unfounded — live verification" });
    check("chargeback resolved (200)", resolveRes.status === 200, resolveRes.data);

    // This was the core bug: resolution cascaded to the ticket via a raw
    // update() that never called emitEvent() — SC-05 never fired. Filtered
    // to strictly after this resolve call so it can't be satisfied by step
    // 7's own status-transition-to-resolved event instead.
    const { data: resolvedEvent } = await supabase.from("events").select("id, created_at").eq("event_type", "support_ticket_resolved").eq("aggregate_id", customer.userId).gt("created_at", beforeResolve).order("created_at", { ascending: false }).limit(1).maybeSingle();
    check("support_ticket_resolved event fires on chargeback cascade (previously silently skipped)", !!resolvedEvent, { beforeResolve, resolvedEvent });

    // emitSignal() is fire-and-forget in the route (never awaited, only
    // .catch()'d) — same "must never block the primary response" contract
    // every signal emission in this codebase follows. Poll briefly rather
    // than assume it landed the instant the HTTP response returned.
    let signalRow: { id: string; signal_direction: string } | null = null;
    for (let attempt = 0; attempt < 10 && !signalRow; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 300));
      const { data } = await supabase.from("behavioral_signals").select("id, signal_direction").eq("user_id", customer.userId).eq("signal_core", "reliability").order("created_at", { ascending: false }).limit(1).maybeSingle();
      signalRow = data;
    }
    check("CHARGEBACK_DENIED signal emitted (reliability, negative)", !!signalRow && signalRow.signal_direction === "negative", signalRow);
  }

  // ── 9. SLA breach detection job runs cleanly ────────────────────────────
  console.log("\n[9] SLA breach scheduler job");
  const { runSLABreachDetection } = await import("../src/lib/supportIntelligence");
  const slaResult = await runSLABreachDetection();
  check("runSLABreachDetection completes without error", slaResult.success, slaResult);

  console.log("\n========================================================");
  if (failures === 0) {
    console.log("ALL CHECKS PASSED.");
    process.exit(0);
  } else {
    console.log(`${failures} CHECK(S) FAILED — see above.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
