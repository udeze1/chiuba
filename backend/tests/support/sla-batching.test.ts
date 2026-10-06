import { describe, it, expect } from "vitest";
import { randomUUID } from "crypto";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { computeTicketSLA, loadFirstAgentReplies, getSLADashboard } from "../../src/lib/supportIntelligence";

// R-013: the SLA engine used to run one ticket_messages query per open ticket.
// loadFirstAgentReplies() fetches them in one query per 100 tickets; these tests
// prove the batched answer is identical to the per-ticket one, so the dashboard
// and the 15-minute breach job report exactly what they did before.

const ORG_ID = process.env.CHIUBA_ORG_ID!;

async function makeTicket(userId: string, ageHours: number, priority: string, agentReplyAfterMinutes: number | null, extraAgentReply = false) {
  const created = new Date(Date.now() - ageHours * 3600_000);
  const { data: t, error } = await supabase.from("support_tickets").insert({
    org_id: ORG_ID, user_id: userId, ticket_type: "Other", subject: "ZZ_TEST_SLA_BATCH",
    description: "ZZ_TEST sla batching", status: "open", priority, created_at: created.toISOString(),
  }).select("id, created_at, status, priority").single();
  if (error || !t) throw error ?? new Error("ticket insert failed");

  if (agentReplyAfterMinutes !== null) {
    const rows = [{ org_id: ORG_ID, ticket_id: t.id, sender_id: userId, sender_type: "agent", message: "ZZ_TEST reply", created_at: new Date(created.getTime() + agentReplyAfterMinutes * 60_000).toISOString() }];
    if (extraAgentReply) rows.push({ ...rows[0], created_at: new Date(created.getTime() + (agentReplyAfterMinutes + 500) * 60_000).toISOString() });
    // a customer message must never count as the first agent reply
    rows.push({ ...rows[0], sender_type: "user", created_at: new Date(created.getTime() + 1 * 60_000).toISOString() });
    const { error: mErr } = await supabase.from("ticket_messages").insert(rows);
    if (mErr) throw mErr;
  }
  return t;
}

describe("SLA engine batching (R-013)", () => {
  it("batched first-reply lookup gives the same SLA result as the per-ticket lookup", async () => {
    const user = await createTestUser("sla-batch", { withPhone: false });
    const tickets = [
      await makeTicket(user.userId, 1, "normal", null),          // no reply, within SLA
      await makeTicket(user.userId, 60, "high", null),           // no reply, long past deadline → breached
      await makeTicket(user.userId, 30, "normal", 20),           // replied fast
      await makeTicket(user.userId, 30, "normal", 20, true),     // two agent replies → earliest wins
      await makeTicket(user.userId, 100, "low", 4000),           // replied very late → first-response breached
    ];

    const replies = await loadFirstAgentReplies(tickets.map(t => t.id));

    for (const t of tickets) {
      const base = { ticketId: t.id, priority: t.priority, status: t.status, createdAt: t.created_at! };
      const perTicket = await computeTicketSLA(base);
      const batched = await computeTicketSLA({ ...base, firstAgentReplyAt: replies.get(t.id) ?? null });
      // timeToXBreach are computed from "now" at call time — allow a minute of drift, compare everything else exactly.
      const { timeToFirstResponseBreach: a1, timeToResolutionBreach: a2, ...restA } = perTicket;
      const { timeToFirstResponseBreach: b1, timeToResolutionBreach: b2, ...restB } = batched;
      expect(restB).toEqual(restA);
      if (a1 !== null) expect(Math.abs((b1 as number) - a1)).toBeLessThanOrEqual(1);
      if (a2 !== null) expect(Math.abs((b2 as number) - a2)).toBeLessThanOrEqual(1);
    }

    expect(replies.has(tickets[0].id)).toBe(false);
    expect(replies.has(tickets[1].id)).toBe(false);
    expect(replies.has(tickets[2].id)).toBe(true);
    // earliest agent reply wins, and the customer message is ignored
    const twoReplies = new Date(replies.get(tickets[3].id)!).getTime() - new Date(tickets[3].created_at!).getTime();
    expect(Math.round(twoReplies / 60_000)).toBe(20);
  });

  it("chunks past 100 ids without dropping or inventing results, and handles an empty list", async () => {
    const user = await createTestUser("sla-batch-chunk", { withPhone: false });
    const real = await makeTicket(user.userId, 5, "normal", 10);
    const noReply = await makeTicket(user.userId, 5, "normal", null);
    const filler = Array.from({ length: 230 }, () => randomUUID());
    // real tickets deliberately placed in different chunks (positions 0, 150)
    const ids = [real.id, ...filler.slice(0, 149), noReply.id, ...filler.slice(149)];

    const replies = await loadFirstAgentReplies(ids);
    expect(replies.size).toBe(1);
    expect(replies.has(real.id)).toBe(true);
    expect(replies.has(noReply.id)).toBe(false);

    expect((await loadFirstAgentReplies([])).size).toBe(0);
  });

  it("the SLA dashboard now issues O(tickets/100) ticket_messages queries instead of one per ticket", async () => {
    const { count: openCount } = await supabase.from("support_tickets").select("id", { count: "exact", head: true })
      .eq("org_id", ORG_ID).in("status", ["open", "in_progress"]);
    expect(openCount ?? 0).toBeGreaterThan(5); // earlier tests/scripts leave plenty of open tickets

    const realFrom = supabase.from.bind(supabase);
    let messageQueries = 0;
    (supabase as any).from = (table: string) => { if (table === "ticket_messages") messageQueries++; return realFrom(table as any); };
    try {
      const dash = await getSLADashboard();
      expect(dash.totalOpen).toBe(dash.within_sla + dash.at_risk + dash.breached);
    } finally {
      (supabase as any).from = realFrom;
    }
    expect(messageQueries).toBeLessThanOrEqual(Math.ceil((openCount ?? 0) / 100) + 1);
    expect(messageQueries).toBeLessThan(openCount!);
  });
});
