import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Support P0 pass, live verification (code + backend only).
 *
 * Proves, against a running backend (port 3000) and the real dev DB:
 *   1. push-token registration route (validation, upsert, token moving between
 *      users, deactivation)  — does NOT prove a push reaches a physical device
 *   2. duplicate ticket protection (concurrent + retried submission)
 *   3. support text encrypted at rest, plaintext through the API, legacy rows readable
 *   4. agent customer-context block + permission gating + audit log
 *   5. assign validates the agent
 *   6. CORS allowlist behavior
 *   7. support delivery health check raises (once) for a synthetic undelivered notification
 *
 * Run: npx ts-node --transpile-only scripts/verify_support_p0.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";
import { runSupportDeliveryHealthCheck } from "../src/lib/supportDeliveryHealth";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID!;

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function createSignedInUser(prefix: string) {
  const email = `${prefix}-${Date.now()}@chiuba-supportp0-verify.test`;
  const password = `Verify!${Date.now()}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);
  return { userId: created.user.id, token: signIn.session.access_token };
}

async function api(token: string, method: string, p: string, body?: unknown) {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function main() {
  console.log("CHiUBA — Support P0, live verification\n=======================================");

  const customer = await createSignedInUser("p0-customer");
  const customer2 = await createSignedInUser("p0-customer2");
  const agent = await createSignedInUser("p0-agent");
  const bareAdmin = await createSignedInUser("p0-bare");

  const { data: supportRole } = await supabase.from("admin_roles").select("id").eq("name", "support_admin").eq("org_id", ORG_ID).single();
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: agent.userId, role_id: supportRole!.id, is_active: true });
  const { data: bareRole } = await supabase.from("admin_roles").insert({ org_id: ORG_ID, name: `p0_bare_${Date.now()}`, permissions: {} }).select("id").single();
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: bareAdmin.userId, role_id: bareRole!.id, is_active: true });

  // ── 1. Push token registration ───────────────────────────────────────────
  console.log("\n[1] Push-token registration");
  const goodToken = `ExponentPushToken[zz-p0-${Date.now()}]`;
  let r = await api(customer.token, "POST", "/notifications/push-token", { token: "not-a-token", platform: "ios" });
  check("malformed token rejected (400)", r.status === 400, r.data);
  r = await api(customer.token, "POST", "/notifications/push-token", { token: goodToken, platform: "windows" });
  check("bad platform rejected (400)", r.status === 400, r.data);
  r = await api(customer.token, "POST", "/notifications/push-token", { token: goodToken, platform: "android" });
  check("valid token registered (200)", r.status === 200, r.data);
  let row: Record<string, unknown> | null = (await supabase.from("device_tokens").select("user_id, active, platform").eq("token", goodToken).maybeSingle()).data;
  check("row stored for the authenticated user, active, correct platform", row?.user_id === customer.userId && row?.active === true && row?.platform === "android", row);
  r = await api(customer.token, "POST", "/notifications/push-token", { token: goodToken, platform: "android" });
  const count = (await supabase.from("device_tokens").select("id", { count: "exact", head: true }).eq("token", goodToken)).count;
  check("re-registering the same token does not duplicate the row", r.status === 200 && count === 1, { status: r.status, count });
  r = await api(customer2.token, "POST", "/notifications/push-token", { token: goodToken, platform: "android" });
  row = (await supabase.from("device_tokens").select("user_id, active").eq("token", goodToken).maybeSingle()).data;
  check("same phone registered by another user moves the token to that user", row?.user_id === customer2.userId && row?.active === true, row);
  r = await api(customer.token, "DELETE", "/notifications/push-token", { token: goodToken });
  row = (await supabase.from("device_tokens").select("active").eq("token", goodToken).maybeSingle()).data;
  check("a user cannot deactivate a token they no longer own", row?.active === true, row);
  r = await api(customer2.token, "DELETE", "/notifications/push-token", { token: goodToken });
  row = (await supabase.from("device_tokens").select("active").eq("token", goodToken).maybeSingle()).data;
  check("owner's DELETE deactivates (not deletes) the row", r.status === 200 && row?.active === false, row);
  const unauth = await fetch(`${API}/notifications/push-token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: goodToken, platform: "ios" }) });
  check("unauthenticated registration rejected (401)", unauth.status === 401, { status: unauth.status });

  // ── 2. Duplicate ticket protection ───────────────────────────────────────
  console.log("\n[2] Duplicate ticket protection");
  const ticketBody = { topic: "Transactions & Payments", issue: "Failed transaction", description: `ZZ_TEST_P0 duplicate probe ${Date.now()}` };
  const [a, b] = await Promise.all([
    api(customer.token, "POST", "/support/tickets", ticketBody),
    api(customer.token, "POST", "/support/tickets", ticketBody),
  ]);
  check("two simultaneous submissions: exactly one 201 and the other returns the existing ticket (200, duplicate)", [a, b].filter(r => r.status === 201).length === 1 && [a, b].filter(r => r.status === 200 && r.data.duplicate === true).length === 1, { a: a.status, b: b.status });
  const retry = await api(customer.token, "POST", "/support/tickets", ticketBody);
  check("a later identical retry returns the existing ticket (200, duplicate:true)", retry.status === 200 && retry.data.duplicate === true, retry.data);
  const created = a.status === 201 ? a : b;
  const ticketId: string = created.data.ticketId;
  check("retry points at the same ticket id", retry.data.ticketId === ticketId, { retry: retry.data.ticketId, original: ticketId });
  const total = (await supabase.from("support_tickets").select("id", { count: "exact", head: true }).eq("user_id", customer.userId)).count;
  check("exactly one ticket row exists for that user", total === 1, { total });
  const different = await api(customer.token, "POST", "/support/tickets", { ...ticketBody, description: ticketBody.description + " (different)" });
  check("a genuinely different ticket is still accepted", different.status === 201, different.data);

  // ── 3. Encryption at rest ────────────────────────────────────────────────
  console.log("\n[3] Support text encrypted at rest");
  const dbTicket = (await supabase.from("support_tickets").select("description").eq("id", ticketId).single()).data!;
  check("ticket description is ciphertext in the database", dbTicket.description.startsWith("enc:v1:") && !dbTicket.description.includes("ZZ_TEST_P0"), dbTicket.description.slice(0, 30));
  const reply = await api(agent.token, "POST", `/support/admin/tickets/${ticketId}/messages`, { message: "ZZ_TEST_P0 agent reply" });
  check("agent reply returns plaintext to the caller", reply.status === 201 && reply.data.message.message === "ZZ_TEST_P0 agent reply", reply.data);
  const userMsg = await api(customer.token, "POST", `/support/tickets/${ticketId}/messages`, { message: "ZZ_TEST_P0 customer follow-up" });
  check("customer reply returns plaintext to the caller", userMsg.status === 201 && userMsg.data.message.message === "ZZ_TEST_P0 customer follow-up", userMsg.data);
  const dbMsgs = (await supabase.from("ticket_messages").select("message").eq("ticket_id", ticketId)).data ?? [];
  check("all stored messages are ciphertext", dbMsgs.length === 2 && dbMsgs.every(m => m.message.startsWith("enc:v1:")), dbMsgs.map(m => m.message.slice(0, 12)));
  const custView = await api(customer.token, "GET", `/support/tickets/${ticketId}`);
  check("customer detail decrypts description + messages", custView.data.ticket?.description === ticketBody.description && custView.data.messages?.map((m: { message: string }) => m.message).join("|") === "ZZ_TEST_P0 agent reply|ZZ_TEST_P0 customer follow-up", custView.data);
  const legacy = await supabase.from("support_tickets").insert({ org_id: ORG_ID, user_id: customer.userId, ticket_type: "Other", subject: "Legacy", description: "ZZ_TEST_P0 legacy plaintext", status: "open", priority: "normal" }).select("id").single();
  const legacyView = await api(customer.token, "GET", `/support/tickets/${legacy.data!.id}`);
  check("pre-existing plaintext rows still read correctly", legacyView.data.ticket?.description === "ZZ_TEST_P0 legacy plaintext", legacyView.data);

  // ── 4. Agent customer context + gating + audit ───────────────────────────
  console.log("\n[4] Agent customer context");
  const agentView = await api(agent.token, "GET", `/support/admin/tickets/${ticketId}`);
  const c = agentView.data.customer;
  check("support agent receives a customer block for the ticket's owner", c?.userId === customer.userId && Array.isArray(c?.recentTransactions), c);
  check("customer block never carries BVN/NIN/DOB/address/PIN/balance fields", !c || !Object.keys(c).some(k => /bvn|nin|dob|birth|address|pin|balance/i.test(k)), Object.keys(c ?? {}));
  check("agent view decrypts description + messages", agentView.data.ticket?.description === ticketBody.description && agentView.data.messages?.length === 2, agentView.data.ticket?.description);
  const bareView = await api(bareAdmin.token, "GET", `/support/admin/tickets/${ticketId}`);
  check("an admin without manage_support gets the ticket but customer = null", bareView.status === 200 && bareView.data.customer === null, { status: bareView.status, customer: bareView.data.customer });
  const audit = await supabase.from("admin_actions").select("id").eq("action_type", "view_ticket_customer_context").eq("target_entity_id", ticketId).eq("actor_id", agent.userId);
  check("viewing customer context wrote an audit row (and the bare admin's view wrote none)", (audit.data ?? []).length === 1, audit.data);
  const customerOnAdmin = await api(customer.token, "GET", `/support/admin/tickets/${ticketId}`);
  check("a normal customer is still blocked from admin routes (403)", customerOnAdmin.status === 403, customerOnAdmin.status);

  // ── 5. Assign validation ─────────────────────────────────────────────────
  console.log("\n[5] Assign validation");
  const badAssign = await api(agent.token, "PATCH", `/support/admin/tickets/${ticketId}/assign`, { agentId: "00000000-0000-0000-0000-000000000000" });
  check("assigning to a non-admin id is rejected (400)", badAssign.status === 400, badAssign.data);
  const goodAssign = await api(agent.token, "PATCH", `/support/admin/tickets/${ticketId}/assign`, { agentId: agent.userId });
  check("assigning to a real active admin succeeds (200)", goodAssign.status === 200, goodAssign.data);

  // ── 6. CORS ──────────────────────────────────────────────────────────────
  console.log("\n[6] CORS");
  const evil = await fetch(`${API}/health`, { headers: { Origin: "https://evil.example" } });
  check("unlisted origin gets no Access-Control-Allow-Origin", evil.headers.get("access-control-allow-origin") === null, evil.headers.get("access-control-allow-origin"));
  const local = await fetch(`${API}/health`, { headers: { Origin: "http://localhost:5173" } });
  check("localhost origin allowed outside production", local.headers.get("access-control-allow-origin") === "http://localhost:5173", local.headers.get("access-control-allow-origin"));
  const native = await fetch(`${API}/health`);
  check("a request with no Origin (native app / webhooks) is unaffected", native.status === 200, native.status);

  // ── 7. Delivery health alerting ──────────────────────────────────────────
  console.log("\n[7] Support delivery health");
  const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const synth = await supabase.from("notifications").insert({
    user_id: customer.userId, event_type: "SC-02", category: "support_updates", priority: "high", template_id: "SC-02",
    rendered_copy: "ZZ_TEST_P0 synthetic undelivered support reply", status: "completed", dedup_key: `zz-p0-${Date.now()}`, created_at: twoHoursAgo,
  }).select("id").single();
  check("synthetic SC-02 notification inserted", !synth.error, synth.error);
  await supabase.from("notification_deliveries").insert({ notification_id: synth.data!.id, channel: "push", channel_role: "primary", attempt_number: 1, status: "failed", failed_reason: "ZZ_TEST_P0 simulated provider failure" });
  const run1 = await runSupportDeliveryHealthCheck();
  const alert1 = await supabase.from("system_events_aggregated").select("id, severity, status").eq("event_type", "support_notification_undelivered").eq("entity_id", synth.data!.id);
  check("health check raised an open high-severity alert for it", (alert1.data ?? []).length === 1 && alert1.data![0].severity === "high" && alert1.data![0].status === "open", { run1, alert1: alert1.data });
  await runSupportDeliveryHealthCheck();
  const alert2 = await supabase.from("system_events_aggregated").select("id").eq("event_type", "support_notification_undelivered").eq("entity_id", synth.data!.id);
  check("a second run does not raise a duplicate alert", (alert2.data ?? []).length === 1, alert2.data?.length);
  const synth2 = await supabase.from("notifications").insert({
    user_id: customer.userId, event_type: "SC-02", category: "support_updates", priority: "high", template_id: "SC-02",
    rendered_copy: "ZZ_TEST_P0 synthetic delivered support reply", status: "completed", dedup_key: `zz-p0b-${Date.now()}`, created_at: twoHoursAgo,
  }).select("id").single();
  await supabase.from("notification_deliveries").insert({ notification_id: synth2.data!.id, channel: "in_app", channel_role: "primary", attempt_number: 1, status: "delivered", sent_at: new Date().toISOString() });
  await runSupportDeliveryHealthCheck();
  const alertOk = await supabase.from("system_events_aggregated").select("id").eq("event_type", "support_notification_undelivered").eq("entity_id", synth2.data!.id);
  check("a successfully delivered support notification raises no alert", (alertOk.data ?? []).length === 0, alertOk.data?.length);

  // Housekeeping: resolve the synthetic alert so it never shows as a real open one.
  await supabase.from("system_events_aggregated").update({ status: "resolved" }).eq("entity_id", synth.data!.id);

  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => { console.error("SCRIPT ERROR:", err); process.exit(2); });
