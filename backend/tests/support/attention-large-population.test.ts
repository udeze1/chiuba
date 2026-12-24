import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { randomUUID } from "crypto";
import { supabase } from "../../src/lib/supabase";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { createTestAdmin, deactivateTestAdmins, type TestAdmin } from "../helpers/adminApp";

// GET /support/admin/attention at scale (found 2026-11-12 by the Command Center browser run). The nav badge's endpoint failed with HTTP 500 once a project had more than ~400 open tickets:
// the query put every open ticket id in one URL (`in(...)`), which exceeded the request-header limit (HTTP 431). It also silently looked at only the OLDEST 1,000 open tickets and the NEWEST 10,000
// messages, so a ticket beyond either cap was dropped or mis-classified without any error. This test builds a population above BOTH caps and checks the exact answer, through the real router.
//
//   1,050 open tickets (more than the old 1,000-ticket scan) in an isolated organisation:
//     i % 3 == 0  no message yet                                  -> waiting (new_ticket)            350
//     i % 3 == 1  3 messages, the customer wrote last              -> waiting (customer_replied)      350
//     i % 3 == 2  26 messages, staff wrote last                    -> NOT waiting                     350
//   Total messages 10,150 (more than the old 10,000-message scan), the oldest ones belonging to early staff-answered tickets: with the old cap those tickets lose their messages and look "new".

const ORG = randomUUID();
const N = 1050;
const WAITING = 700;
let customer: TestUser, agent: TestUser, admin: TestAdmin, nonAdmin: TestUser;
let server: Server; let base = "";
const waitingIds = new Set<string>(); const newIds = new Set<string>(); const repliedIds = new Set<string>(); const staffLastIds = new Set<string>(); const assigned = new Set<string>();

async function insertChunks(table: string, rows: Record<string, unknown>[], size = 400) {
  for (let i = 0; i < rows.length; i += size) {
    const { error } = await (supabase as unknown as { from: (t: string) => { insert: (r: unknown) => Promise<{ error: { message: string } | null }> } }).from(table).insert(rows.slice(i, i + size));
    if (error) throw new Error(`${table} insert failed: ${error.message}`);
  }
}

beforeAll(async () => {
  process.env.CHIUBA_ORG_ID = ORG;             // the real router reads its organisation id when it is first loaded
  process.env.ADMIN_REQUIRE_MFA = "false";
  customer = await createTestUser("attn-big-customer");
  agent = await createTestUser("attn-big-agent");
  nonAdmin = await createTestUser("attn-big-nonadmin");
  admin = await createTestAdmin("attn-big-admin", {});

  const base0 = Date.now() - 3 * 86_400_000;
  const tickets: Record<string, unknown>[] = []; const messages: Record<string, unknown>[] = [];
  for (let i = 0; i < N; i++) {
    const id = randomUUID(); const created = base0 + i * 1000;
    const assignedTo = i % 7 === 0 ? agent.userId : null;
    tickets.push({ id, org_id: ORG, user_id: customer.userId, subject: `ZZ_TEST big ${i}`, description: "ZZ_TEST attention at scale", ticket_type: "General", status: i % 2 ? "open" : "in_progress", assigned_to: assignedTo, created_at: new Date(created).toISOString() });
    const msg = (k: number, who: "user" | "agent") => messages.push({ ticket_id: id, org_id: ORG, sender_id: who === "user" ? customer.userId : agent.userId, sender_type: who, message: "ZZ_TEST", created_at: new Date(created + (k + 1) * 50).toISOString() });
    if (i % 3 === 0) { newIds.add(id); waitingIds.add(id); if (!assignedTo) { /* counted below */ } }
    else if (i % 3 === 1) { msg(0, "agent"); msg(1, "user"); msg(2, "user"); repliedIds.add(id); waitingIds.add(id); }
    else { for (let k = 0; k < 26; k++) msg(k, k % 2 === 0 ? "user" : "agent"); staffLastIds.add(id); }
    if (assignedTo && waitingIds.has(id)) assigned.add(id);
  }
  await insertChunks("support_tickets", tickets);
  await insertChunks("ticket_messages", messages, 500);

  // the REAL support router, behind a stand-in for authMiddleware that trusts an x-user header (requireAdmin still checks the database for an active admin)
  const { default: supportRouter } = await import("../../src/routes/support");
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { const u = req.headers["x-user"]; if (typeof u === "string") (req as unknown as { userId: string }).userId = u; next(); });
  app.use("/support", supportRouter);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 600_000);

afterAll(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  await deactivateTestAdmins([admin]);
  // fixtures live in an isolated organisation; remove them so repeated runs do not accumulate (the tickets/messages are test data, not financial records)
  try { await supabase.from("ticket_messages").delete().eq("org_id", ORG); await supabase.from("support_tickets").delete().eq("org_id", ORG); } catch { /* best effort */ }
}, 300_000);

const get = async (userId?: string) => {
  const r = await fetch(`${base}/support/admin/attention`, { headers: userId ? { "x-user": userId } : {} });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, any> };
};

describe("support attention endpoint with a large ticket population", () => {
  it("answers (HTTP 200) with EXACT counts above both old caps: 1,050 open tickets and 10,150 messages; nothing dropped, nothing mis-classified", async () => {
    const r = await get(admin.userId);
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    expect(r.body.awaitingStaff).toBe(WAITING);
    expect(r.body.tickets).toHaveLength(WAITING);
    const got = new Map<string, { reason: string }>((r.body.tickets as { ticketId: string; reason: string }[]).map((t) => [t.ticketId, t]));
    expect(got.size).toBe(WAITING);                                            // no duplicates
    for (const id of newIds) expect(got.get(id)?.reason, `new ticket ${id}`).toBe("new_ticket");
    for (const id of repliedIds) expect(got.get(id)?.reason, `customer replied ${id}`).toBe("customer_replied");
    for (const id of staffLastIds) expect(got.has(id), `staff answered last ${id}`).toBe(false);   // including the early ones whose messages the old 10,000-message cap dropped
    expect(r.body.unassigned).toBe(WAITING - assigned.size);
    expect(r.body.oldestWaitingMinutes).toBeGreaterThanOrEqual(3 * 24 * 60 - 2);   // the oldest waiting ticket is about 3 days old
  }, 300_000);

  it("is ordered oldest-waiting first", async () => {
    const r = await get(admin.userId);
    const since = (r.body.tickets as { waitingSince: string }[]).map((t) => new Date(t.waitingSince).getTime());
    for (let i = 1; i < since.length; i++) expect(since[i]).toBeGreaterThanOrEqual(since[i - 1]);
  }, 300_000);

  it("gives the same answer on repeated calls (stable counts)", async () => {
    const a = await get(admin.userId); const b = await get(admin.userId);
    expect(b.body.awaitingStaff).toBe(a.body.awaitingStaff);
    expect(b.body.unassigned).toBe(a.body.unassigned);
    expect((b.body.tickets as { ticketId: string }[]).map((t) => t.ticketId)).toEqual((a.body.tickets as { ticketId: string }[]).map((t) => t.ticketId));
  }, 300_000);

  it("a ticket answered by staff after the population was measured leaves the waiting list; a new customer message brings one back (exact +/- 1)", async () => {
    const before = await get(admin.userId);
    const target = [...repliedIds][0];
    const { error } = await supabase.from("ticket_messages").insert({ ticket_id: target, org_id: ORG, sender_id: agent.userId, sender_type: "agent", message: "ZZ_TEST staff reply" });
    expect(error).toBeNull();
    const mid = await get(admin.userId);
    expect(mid.body.awaitingStaff).toBe(before.body.awaitingStaff - 1);
    const staffAnswered = [...staffLastIds][5];
    await supabase.from("ticket_messages").insert({ ticket_id: staffAnswered, org_id: ORG, sender_id: customer.userId, sender_type: "user", message: "ZZ_TEST customer follows up" });
    const after = await get(admin.userId);
    expect(after.body.awaitingStaff).toBe(before.body.awaitingStaff);
  }, 300_000);

  it("permissions: a signed-in customer who is not an admin is refused (403); a request with no identity is refused (401)", async () => {
    expect((await get(nonAdmin.userId)).status).toBe(403);
    expect((await get()).status).toBe(401);
  });

  it("a database failure is a clear 500 whose text hides the database internals and carries no count, never a wrong number", async () => {
    const real = supabase.from.bind(supabase);
    // a query builder whose every step returns itself and whose result is a PostgREST-style error, the shape a real database failure has
    const failing: unknown = new Proxy({}, { get: (_t, k) => (k === "then" ? (res: (v: unknown) => void) => res({ data: null, error: { message: 'relation "support_tickets" does not exist' } }) : () => failing) });
    const spy = vi.spyOn(supabase, "from").mockImplementation(((t: string) => (t === "support_tickets" ? failing : real(t as never))) as never);
    try {
      const r = await get(admin.userId);
      expect(r.status).toBe(500);
      expect(r.body.error).toBe("Failed to compute support attention");
      expect(JSON.stringify(r.body)).not.toMatch(/relation|support_tickets|does not exist/i);
      expect(r.body.awaitingStaff).toBeUndefined();
    } finally { spy.mockRestore(); }
  });

  it("a small population is unchanged: an empty organisation answers zero with no oldest-waiting time", async () => {
    const { getSupportAttention } = await import("../../src/lib/supportAttention");
    const empty = await getSupportAttention(randomUUID());
    expect(empty).toEqual({ awaitingStaff: 0, unassigned: 0, oldestWaitingMinutes: null, tickets: [] });
  });
});
