import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Notification Inbox, live end-to-end verification.
 *
 * Exercises the real HTTP routes against a running backend + the real dev
 * DB: creates a real Supabase-auth user, generates real notifications via
 * real actions (a support ticket + reply), and verifies the full chain —
 * event → notification → GET /notifications → read state → deep link.
 * Also unit-verifies the MM-19 vs MM-07 admin-reversal mapping fix directly,
 * since setting up a full reversible transaction is out of scope for this
 * check.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_notification_inbox.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";
import { mapEventToNotification } from "../src/lib/notificationEventMapping";

const API = "http://localhost:3000";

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
  const email = `${emailPrefix}-${Date.now()}@chiuba-ninbox-verify.test`;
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
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  return { status: res.status, data };
}

// Both event_processing and notification_dispatch are every-minute cron
// jobs — worst case, an event created just after a tick has to wait almost
// a full minute for the next one, then processing itself takes a few
// seconds under real job contention (confirmed live: 3-8s per run). 130s
// comfortably spans two full cycles rather than racing a single one.
async function waitForPipeline(ms = 130000): Promise<void> {
  console.log(`  (waiting ${ms / 1000}s for the every-minute event_processing job to pick up the new events)`);
  await new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log("CHiUBA — Notification Inbox, live verification");
  console.log("========================================================");

  // ── 0. withdrawal_reversed mapping — confirms the documented, deliberate
  // behavior (WHAT_NOT_DONE_YET.md's MM-19 row: "already covered by the
  // existing MM-07 mapping, no separate event or fix needed") still holds.
  // A distinct MM-19 branch was considered and reverted during this pass
  // after finding that prior decision — this check guards against
  // accidentally reintroducing it later.
  console.log("\n[0] withdrawal_reversed mapping — both provider-failure and admin reversals map to MM-07 (deliberate, documented)");
  const providerFailureMapped = await mapEventToNotification({
    id: "test", event_type: "withdrawal_reversed", aggregate_id: "test-user",
    payload: { transactionId: "tx1", reversalId: "r1", amount: 1000, reason: "provider_failure" },
    amount: 1000, initiated_by: "system",
  });
  check("provider-failure reversal maps to MM-07", providerFailureMapped?.canonicalEventId === "MM-07", providerFailureMapped);

  const adminReversalMapped = await mapEventToNotification({
    id: "test", event_type: "withdrawal_reversed", aggregate_id: "test-user",
    payload: { originalTransactionId: "tx1", reversalTransactionId: "tx2", amount: 1000, reason: "customer complaint", reversedBy: "admin-user-id" },
    amount: 1000, initiated_by: "admin-user-id",
  });
  check("admin-initiated reversal also maps to MM-07 (MM-19 is deliberately not a separate path)", adminReversalMapped?.canonicalEventId === "MM-07", adminReversalMapped);

  // ── Setup: real user, real ticket, real reply ──────────────────────────────
  console.log("\n[Setup] Creating real test user + real support ticket + reply");
  const user = await createSignedInUser("ninbox");

  const ticketRes = await api(user.token, "POST", "/support/tickets", {
    topic: "Transactions & Payments", issue: "Failed transaction", description: "Notification inbox live verification ticket",
  });
  check("ticket created", ticketRes.status === 201, ticketRes.data);
  const ticketId: string = ticketRes.data.ticketId;

  // Need an admin to reply. Reuse the support_admin role, same pattern as the Layer 17 script.
  const agent = await createSignedInUser("ninbox-agent");
  const { data: supportRole } = await supabase.from("admin_roles").select("id").eq("name", "support_admin").eq("org_id", process.env.CHIUBA_ORG_ID!).single();
  await supabase.from("admin_users").insert({ org_id: process.env.CHIUBA_ORG_ID!, user_id: agent.userId, role_id: supportRole!.id, is_active: true });

  const replyRes = await api(agent.token, "POST", `/support/admin/tickets/${ticketId}/messages`, { message: "Live verification reply — checking the notification inbox pipeline." });
  check("agent reply sent", replyRes.status === 201, replyRes.data);

  // ── Wait for event_processing + notification_dispatch (every-minute cron) ──
  await waitForPipeline();

  // ── 1. GET /notifications — real data, correct shape ───────────────────────
  console.log("\n[1] GET /notifications");
  const listRes = await api(user.token, "GET", "/notifications?page=1&limit=20");
  check("list succeeds (200)", listRes.status === 200, listRes.data);

  const created = (listRes.data.notifications ?? []).find((n: any) => n.canonicalEventId === "SC-01");
  const replied = (listRes.data.notifications ?? []).find((n: any) => n.canonicalEventId === "SC-02");

  check("SC-01 (ticket created) notification exists with real title+body", !!created && created.title && created.body, created);
  check("SC-02 (agent replied) notification exists", !!replied, replied);
  check("notifications start unread", created?.read === false && replied?.read === false, { created, replied });
  check("SC-02 deep-links to the real ticket via TicketDetail", replied?.deepLink?.screen === "TicketDetail" && replied?.deepLink?.params?.ticketId === ticketId, replied?.deepLink);

  // ── 2. Unread count ─────────────────────────────────────────────────────────
  console.log("\n[2] GET /notifications/unread-count");
  const countRes = await api(user.token, "GET", "/notifications/unread-count");
  check("unread count includes both new notifications", countRes.data.unreadCount >= 2, countRes.data);

  // ── 3. Mark one read ─────────────────────────────────────────────────────────
  console.log("\n[3] POST /notifications/:id/read");
  if (!created) {
    console.log("  SKIP  no SC-01 notification found — see [1] above");
  } else {
    const readRes = await api(user.token, "POST", `/notifications/${created.id}/read`, {});
    check("mark-read succeeds", readRes.status === 200 && readRes.data.alreadyRead === false, readRes.data);

    const idempotentRes = await api(user.token, "POST", `/notifications/${created.id}/read`, {});
    check("mark-read is idempotent on a second call", idempotentRes.status === 200 && idempotentRes.data.alreadyRead === true, idempotentRes.data);

    const afterReadList = await api(user.token, "GET", "/notifications?page=1&limit=20");
    const createdAfter = (afterReadList.data.notifications ?? []).find((n: any) => n.id === created.id);
    check("notification now shows read:true", createdAfter?.read === true, createdAfter);
  }

  // ── 4. Mark all read ─────────────────────────────────────────────────────────
  console.log("\n[4] POST /notifications/read-all");
  const readAllRes = await api(user.token, "POST", "/notifications/read-all", {});
  check("mark-all-read succeeds", readAllRes.status === 200 && readAllRes.data.markedCount >= 1, readAllRes.data);

  const finalCount = await api(user.token, "GET", "/notifications/unread-count");
  check("unread count is 0 after mark-all-read", finalCount.data.unreadCount === 0, finalCount.data);

  // ── 5. Ownership isolation — another user can't read or mark this one ──────
  console.log("\n[5] Cross-user isolation");
  const otherUser = await createSignedInUser("ninbox-other");
  const otherList = await api(otherUser.token, "GET", "/notifications?page=1&limit=20");
  const leaked = created ? (otherList.data.notifications ?? []).some((n: any) => n.id === created.id) : false;
  check("a different user's notification list never contains this user's rows", !leaked, { leaked });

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
