import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "crypto";
import { supabase } from "../../src/lib/supabase";
import { getSupportAttention, runSupportStaffAttentionCheck, BACKLOG_ALERT_THRESHOLD } from "../../src/lib/supportAttention";
import { createTestUser, type TestUser } from "../helpers/testUser";

// R-5 — staff must reliably know when there is new support work.
// An isolated org id means the test sees only its own tickets (and can never
// raise alerts about the dev database's older tickets).
const ORG = randomUUID();
let customer: TestUser;
let agent: TestUser;

async function newTicket(subject: string, extra: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const { error } = await supabase.from("support_tickets").insert({
    id, org_id: ORG, user_id: customer.userId, subject, description: "ZZ_TEST staff attention",
    ticket_type: "General", status: "open", ...extra,
  });
  if (error) throw new Error(`ticket insert failed: ${error.message}`);
  return id;
}
async function say(ticketId: string, who: "user" | "agent", whenMsAgo = 0) {
  const { error } = await supabase.from("ticket_messages").insert({
    ticket_id: ticketId, org_id: ORG, sender_id: who === "user" ? customer.userId : agent.userId,
    sender_type: who, message: "ZZ_TEST message", created_at: new Date(Date.now() - whenMsAgo).toISOString(),
  });
  if (error) throw new Error(`message insert failed: ${error.message}`);
}
async function openAlerts(entityId: string, eventType: string) {
  const { data } = await supabase.from("system_events_aggregated").select("id, severity").eq("event_type", eventType).eq("entity_id", entityId).eq("status", "open");
  return data ?? [];
}

beforeAll(async () => {
  customer = await createTestUser("attn-customer");
  agent = await createTestUser("attn-agent");
});

describe("R-5 which tickets are waiting on staff", () => {
  it("a new ticket, and a ticket whose last message is the customer's, are waiting; one the staff answered last is not", async () => {
    const fresh = await newTicket("brand new");
    const answered = await newTicket("answered");
    await say(answered, "user", 3600_000);
    await say(answered, "agent", 1800_000);
    const replied = await newTicket("customer replied");
    await say(replied, "user", 7200_000);
    await say(replied, "agent", 5400_000);
    await say(replied, "user", 600_000); // the customer wrote last

    const a = await getSupportAttention(ORG);
    const byId = new Map(a.tickets.map((t) => [t.ticketId, t]));
    expect(byId.get(fresh)?.reason).toBe("new_ticket");
    expect(byId.get(replied)?.reason).toBe("customer_replied");
    expect(byId.has(answered)).toBe(false);
    expect(a.awaitingStaff).toBe(2);
  });

  it("a customer reply puts an answered ticket back in the waiting list (and a staff reply takes it out)", async () => {
    const t = await newTicket("ping pong");
    await say(t, "user", 4000);
    await say(t, "agent", 3000);
    expect((await getSupportAttention(ORG)).tickets.some((x) => x.ticketId === t)).toBe(false);
    await say(t, "user", 1000);
    expect((await getSupportAttention(ORG)).tickets.some((x) => x.ticketId === t)).toBe(true);
    await say(t, "agent", 0);
    expect((await getSupportAttention(ORG)).tickets.some((x) => x.ticketId === t)).toBe(false);
  });

  it("resolved and closed tickets never count; unassigned and oldest-wait are reported; oldest comes first", async () => {
    const org = randomUUID();
    const mk = async (subject: string, extra: Record<string, unknown>, msAgo: number) => {
      const id = randomUUID();
      await supabase.from("support_tickets").insert({
        id, org_id: org, user_id: customer.userId, subject, description: "ZZ_TEST", ticket_type: "General",
        status: "open", created_at: new Date(Date.now() - msAgo).toISOString(), ...extra,
      });
      return id;
    };
    const old = await mk("old unassigned", {}, 90 * 60_000);
    const mine = await mk("assigned", { assigned_to: agent.userId }, 10 * 60_000);
    await mk("resolved", { status: "resolved" }, 5 * 3600_000);
    await mk("closed", { status: "closed" }, 5 * 3600_000);

    const a = await getSupportAttention(org);
    expect(a.awaitingStaff).toBe(2);
    expect(a.unassigned).toBe(1);
    expect(a.tickets[0].ticketId).toBe(old);
    expect(a.tickets[1].ticketId).toBe(mine);
    expect(a.oldestWaitingMinutes).toBeGreaterThanOrEqual(89);
    expect(a.oldestWaitingMinutes).toBeLessThanOrEqual(92);
  });

  it("an empty queue reports zero and no oldest wait", async () => {
    const a = await getSupportAttention(randomUUID());
    expect(a).toEqual({ awaitingStaff: 0, unassigned: 0, oldestWaitingMinutes: null, tickets: [] });
  });
});

describe("R-5 the health check surfaces neglected tickets even when nobody has the dashboard open", () => {
  it("raises one open alert per ticket waiting 30+ minutes (high priority → high severity), none for a recent one, and never duplicates", async () => {
    const org = randomUUID();
    const insert = async (subject: string, msAgo: number, priority: string | null) => {
      const id = randomUUID();
      await supabase.from("support_tickets").insert({
        id, org_id: org, user_id: customer.userId, subject, description: "ZZ_TEST", ticket_type: "General", status: "open",
        priority, created_at: new Date(Date.now() - msAgo).toISOString(),
      });
      return id;
    };
    const stale = await insert("stale", 45 * 60_000, "normal");
    const staleHigh = await insert("stale high", 60 * 60_000, "high");
    const recent = await insert("recent", 5 * 60_000, "normal");

    const first = await runSupportStaffAttentionCheck(org);
    expect(first.success).toBe(true);
    expect(first.raised).toBe(2);
    expect(await openAlerts(stale, "support_ticket_awaiting_staff")).toHaveLength(1);
    const high = await openAlerts(staleHigh, "support_ticket_awaiting_staff");
    expect(high).toHaveLength(1);
    expect(high[0].severity).toBe("high");
    expect(await openAlerts(recent, "support_ticket_awaiting_staff")).toHaveLength(0);

    const second = await runSupportStaffAttentionCheck(org);
    expect(second.raised).toBe(0);
    expect(await openAlerts(stale, "support_ticket_awaiting_staff")).toHaveLength(1);

    // leave no test noise open on the ops dashboard
    await supabase.from("system_events_aggregated").update({ status: "resolved" }).in("entity_id", [stale, staleHigh]).eq("status", "open");
  });

  it("a queue backlog at the threshold raises one high-severity queue alert", async () => {
    const org = randomUUID();
    for (let i = 0; i < BACKLOG_ALERT_THRESHOLD; i++) {
      await supabase.from("support_tickets").insert({
        id: randomUUID(), org_id: org, user_id: customer.userId, subject: `backlog ${i}`, description: "ZZ_TEST",
        ticket_type: "General", status: "open",
      });
    }
    // the queue-wide alert is deduplicated across orgs by design: clear any open one first
    await supabase.from("system_events_aggregated").update({ status: "resolved" }).eq("event_type", "support_queue_backlog").eq("status", "open");
    const res = await runSupportStaffAttentionCheck(org);
    expect(res.success).toBe(true);
    const { data } = await supabase.from("system_events_aggregated").select("severity").eq("event_type", "support_queue_backlog").eq("status", "open");
    expect(data).toHaveLength(1);
    expect(data?.[0].severity).toBe("high");
    await supabase.from("system_events_aggregated").update({ status: "resolved" }).eq("event_type", "support_queue_backlog").eq("status", "open");
  });
});
