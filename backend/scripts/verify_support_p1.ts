import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Support P1 fixes, technical verification (NOT real-device verification).
 *
 *   A. Duplicate tickets are impossible across TWO real backend instances
 *      (Server A = :3000, Server B = :3001, separate processes, separate memory).
 *   B. A push notification's payload carries the notification id, and
 *      GET /notifications/:id/deep-link resolves it to the exact ticket
 *      (scoped to the owner).
 *
 * Needs two backends running:
 *   npx ts-node --transpile-only src/index.ts                 (port 3000)
 *   PORT=3001 npx ts-node --transpile-only src/index.ts       (port 3001)
 * Run: npx ts-node --transpile-only scripts/verify_support_p1.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";
import { notificationProviders } from "../src/lib/notificationProviders";
import { sendViaChannel } from "../src/lib/notificationQueue";

const A = "http://localhost:3000";
const B = "http://localhost:3001";
const ORG_ID = process.env.CHIUBA_ORG_ID!;

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function createSignedInUser(prefix: string) {
  const email = `${prefix}-${Date.now()}@chiuba-supportp1-verify.test`;
  const password = `Verify!${Date.now()}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);
  return { userId: created.user.id, token: signIn.session.access_token };
}

async function api(base: string, token: string, method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function main() {
  console.log("CHiUBA — Support P1 fixes, technical verification\n==================================================");

  for (const [name, base] of [["Server A", A], ["Server B", B]] as const) {
    const up = await fetch(`${base}/health`).then(r => r.ok).catch(() => false);
    if (!up) throw new Error(`${name} (${base}) is not running — start both backends first`);
  }

  const customer = await createSignedInUser("p1-customer");
  const other = await createSignedInUser("p1-other");
  const agent = await createSignedInUser("p1-agent");
  const { data: supportRole } = await supabase.from("admin_roles").select("id").eq("name", "support_admin").eq("org_id", ORG_ID).single();
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: agent.userId, role_id: supportRole!.id, is_active: true });

  // ── A. Two backend instances ─────────────────────────────────────────────
  console.log("\n[A] Duplicate protection across two backend instances");
  const body = (extra: object = {}) => ({ topic: "Transactions & Payments", issue: "Failed transaction", description: `ZZ_TEST_P1 two-instance probe ${Date.now()}`, ...extra });

  // A1: same clientRequestId, 12 requests alternating between Server A and Server B at once.
  const b1 = body();
  const reqId = `zz-p1-req-${Date.now()}`;
  const burst = await Promise.all(
    Array.from({ length: 12 }, (_, i) => api(i % 2 === 0 ? A : B, customer.token, "POST", "/support/tickets", { ...b1, clientRequestId: reqId })),
  );
  const created = burst.filter(r => r.status === 201);
  const dupes = burst.filter(r => r.status === 200 && r.data.duplicate === true);
  check("12 simultaneous requests split across Server A and B: exactly one 201", created.length === 1, burst.map(r => r.status));
  check("every other request returned 200 + duplicate:true (no errors, no 409s)", dupes.length === 11, burst.map(r => r.status));
  const ids = new Set(burst.map(r => r.data.ticketId));
  check("all 12 responses point at the same ticket id", ids.size === 1, [...ids]);
  const rows1 = await supabase.from("support_tickets").select("id", { count: "exact", head: true }).eq("user_id", customer.userId).eq("idempotency_key", `c:${reqId}`);
  check("exactly one ticket row in the database for that submission", rows1.count === 1, rows1.count);
  const evCount = await supabase.from("events").select("id", { count: "exact", head: true }).eq("event_type", "support_ticket_created").eq("aggregate_id", customer.userId).contains("payload", { ticketId: [...ids][0] });
  check("side effects ran once only (one support_ticket_created event)", evCount.count === 1, evCount.count);

  // A2: no clientRequestId (older app build) — derived key, still safe across instances.
  const b2 = body({ description: `ZZ_TEST_P1 derived-key probe ${Date.now()}` });
  const burst2 = await Promise.all(Array.from({ length: 10 }, (_, i) => api(i % 2 === 0 ? A : B, customer.token, "POST", "/support/tickets", b2)));
  check("without a client id: still exactly one 201 across A and B", burst2.filter(r => r.status === 201).length === 1, burst2.map(r => r.status));
  check("the rest returned the existing ticket", burst2.filter(r => r.status === 200 && r.data.duplicate === true).length === 9, burst2.map(r => r.status));

  // A3: genuinely different tickets still work, on either server.
  const d1 = await api(A, customer.token, "POST", "/support/tickets", { ...body({ description: `ZZ_TEST_P1 different one ${Date.now()}` }), clientRequestId: `zz-p1-d1-${Date.now()}` });
  const d2 = await api(B, customer.token, "POST", "/support/tickets", { ...body({ description: `ZZ_TEST_P1 different two ${Date.now()}` }), clientRequestId: `zz-p1-d2-${Date.now()}` });
  check("two different tickets (one per server) are both created normally", d1.status === 201 && d2.status === 201 && d1.data.ticketId !== d2.data.ticketId, [d1.status, d2.status]);
  const badId = await api(A, customer.token, "POST", "/support/tickets", { ...body({ description: `ZZ_TEST_P1 bad id ${Date.now()}` }), clientRequestId: "x" });
  check("a malformed clientRequestId is ignored safely (falls back to the derived key)", badId.status === 201, badId);

  // ── B. Push payload + deep link ──────────────────────────────────────────
  console.log("\n[B] Push notification → exact ticket");
  const ticketId: string = created[0].data.ticketId;
  await api(A, agent.token, "POST", `/support/admin/tickets/${ticketId}/messages`, { message: "ZZ_TEST_P1 reply" });
  const { data: replyEvent } = await supabase.from("events").select("id").eq("event_type", "support_ticket_replied").eq("aggregate_id", customer.userId).contains("payload", { ticketId }).order("created_at", { ascending: false }).limit(1).maybeSingle();
  check("agent reply produced a support_ticket_replied event carrying the ticket id", !!replyEvent);

  const notif = await supabase.from("notifications").insert({
    user_id: customer.userId, event_id: replyEvent!.id, event_type: "SC-02", category: "support_updates", priority: "high", template_id: "SC-02",
    rendered_copy: "ZZ_TEST_P1 agent replied", status: "completed", dedup_key: `zz-p1-${Date.now()}`,
  }).select("id").single();
  check("notification row linked to that event created", !notif.error, notif.error);
  const nid = notif.data!.id;

  const dl = await api(B, customer.token, "GET", `/notifications/${nid}/deep-link`);
  check("deep-link resolves to TicketDetail with the exact ticketId", dl.status === 200 && dl.data.deepLink?.screen === "TicketDetail" && dl.data.deepLink?.params?.ticketId === ticketId, dl.data);
  const dlOther = await api(A, other.token, "GET", `/notifications/${nid}/deep-link`);
  check("another user cannot resolve someone else's notification (404)", dlOther.status === 404, dlOther);
  const unauth = await fetch(`${A}/notifications/${nid}/deep-link`);
  check("unauthenticated request is rejected (401)", unauth.status === 401, unauth.status);
  const bare = await supabase.from("notifications").insert({
    user_id: customer.userId, event_type: "RL-04", category: "support_updates", priority: "normal", template_id: "RL-04",
    rendered_copy: "ZZ_TEST_P1 no source event", status: "completed", dedup_key: `zz-p1b-${Date.now()}`,
  }).select("id").single();
  const dlBare = await api(A, customer.token, "GET", `/notifications/${bare.data!.id}/deep-link`);
  check("a notification with no destination returns deepLink:null (app falls back to the inbox)", dlBare.status === 200 && dlBare.data.deepLink === null, dlBare.data);

  // The real push send path: what the queue hands the provider.
  let captured: { deviceToken?: string; body?: string; data?: Record<string, unknown> } | null = null;
  const realSendPush = notificationProviders.sendPush;
  notificationProviders.sendPush = async (payload) => { captured = payload; return { success: true, providerReference: "ZZ-CAPTURED", status: "sent", failedReason: null }; };
  try {
    const result = await sendViaChannel("push", "ExponentPushToken[zz-captured]", "ZZ_TEST_P1 agent replied", nid);
    check("queue's push send succeeds through the provider", result.success === true, result);
    check("push payload carries data.notificationId (and no raw ticket id)", (captured as any)?.data?.notificationId === nid && !JSON.stringify((captured as any)?.data).includes(ticketId), captured);
  } finally {
    notificationProviders.sendPush = realSendPush;
  }

  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => { console.error("SCRIPT ERROR:", err); process.exit(2); });
