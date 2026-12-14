import { describe, it, expect, vi, beforeEach } from "vitest";

// Scheduled airtime, founder-approved 10 December 2026 (the maximum-lateness VALUE is NOT decided, so none is built in):
//  * cancellation is conditional on the schedule still being pending, and a row that changed meanwhile is reported, not overwritten;
//  * a run does nothing for a schedule that is no longer pending (a cancel takes effect before the next run);
//  * the expiry is measured from the ORIGINAL scheduled time, only when SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES is set to a positive whole number; unset or invalid means NO expiry (today's behaviour);
//    an expired schedule is closed with the existing failure event and a plain reason, with no transaction and no debit.
// The minute values used below are TEST inputs chosen only to exercise the rule; they are not a product decision. The REAL lib/scheduledPayments.ts over an in-memory table; collaborators mocked.
// NOT shown: the hosted scheduler; a run that selected the row an instant before a cancel (the window is narrowed, not closed: an atomic claim would need a new status value).
const h = vi.hoisted(() => ({
  rows: [] as any[], events: [] as string[], inserts: 0, rule: { allowed: true, decision: "allow", reason: "", ruleId: null, riskSeverity: "low" } as Record<string, unknown>, beforeUpdate: null as null | (() => void),
}));
vi.mock("../../src/lib/supabase", () => {
  const from = (t: string) => {
    const filters: ((r: any) => boolean)[] = []; let patch: any = null; let selecting = false;
    const result = () => {
      if (t !== "scheduled_payments") return { data: [], error: null };
      if (patch && h.beforeUpdate) { const f = h.beforeUpdate; h.beforeUpdate = null; f(); }
      const found = h.rows.filter(r => filters.every(f => f(r)));
      if (patch) found.forEach(r => Object.assign(r, patch));
      return { data: found.map(r => ({ ...r })), error: null };
    };
    const q: any = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
      if (m === "maybeSingle") return async () => { const r = result(); return { data: r.data?.[0] ?? null, error: null }; };
      if (m === "eq") return (c: string, v: unknown) => { filters.push(r => r[c] === v); return q; };
      if (m === "lte") return (c: string, v: string) => { filters.push(r => r[c] <= v); return q; };
      if (m === "update") return (p: any) => { patch = p; return q; };
      if (m === "select") return () => { selecting = true; return q; };
      return () => q;
    } });
    void selecting;
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => h.rule }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string }) => { h.events.push(e.eventType); return { id: "e" }; } }));
vi.mock("../../src/lib/idempotency", () => ({ findIdempotentReplay: async () => null, insertIdempotentTransaction: async () => { h.inserts++; throw new Error("stop-after-insert"); } }));
vi.mock("../../src/lib/groupAccounts", () => ({ getUserAccount: async () => ({ id: "a1", balance: 10_000 }) }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: {} }));
vi.mock("../../src/routes/utilities", () => ({ executeUtilityPayment: async () => ({}) }));
vi.mock("../../src/lib/systemAudit", () => ({ auditSystemMovement: async () => undefined }));
vi.mock("../../src/lib/transactionOrigin", () => ({ customerOrigin: () => ({}) }));
import { runScheduledPayments, cancelScheduledPayment, scheduledAirtimeMaxLatenessMs } from "../../src/lib/scheduledPayments";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const sched = (over: Record<string, unknown> = {}) => h.rows.push({ id: "s1", user_id: "u1", phone: "08030000000", network: "MTN", amount: 500, scheduled_for: minutesAgo(1), status: "pending", ...over });
beforeEach(() => { process.env.TRANSACTION_AUTH_ENFORCED = "false"; delete process.env.SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES; h.rows = []; h.events = []; h.inserts = 0; h.beforeUpdate = null; h.rule = { allowed: true, decision: "allow", reason: "", ruleId: null, riskSeverity: "low" }; });

describe("conditional cancellation", () => {
  it("cancels a pending schedule", async () => { sched(); expect(await cancelScheduledPayment("u1", "s1")).toEqual({ success: true }); expect(h.rows[0].status).toBe("cancelled"); });
  it("refuses another customer's schedule and one that is not pending, and changes nothing", async () => {
    sched(); expect((await cancelScheduledPayment("u2", "s1")).success).toBe(false); expect(h.rows[0].status).toBe("pending");
    h.rows[0].status = "executed"; const r = await cancelScheduledPayment("u1", "s1"); expect(r.success).toBe(false); expect(h.rows[0].status).toBe("executed");
  });
  it("a schedule that was executed AFTER the check but BEFORE the update is NOT overwritten with 'cancelled' and the customer is told it was just processed", async () => {
    sched(); h.beforeUpdate = () => { h.rows[0].status = "executed"; }; const r = await cancelScheduledPayment("u1", "s1");
    expect(r.success).toBe(false); expect(r.error).toMatch(/just been processed/); expect(h.rows[0].status).toBe("executed");
  });
});

describe("a run respects a cancel and the maximum lateness", () => {
  it("a schedule that is no longer pending when the run reaches it is skipped: nothing created, no event", async () => {
    sched({ status: "cancelled" }); const r = await runScheduledPayments(); expect(h.inserts).toBe(0); expect(h.events).toEqual([]); expect(r).toEqual({ success: true, errors: [] });
  });
  it("with NO maximum set (the current decision state) even a very old schedule still runs: there is no built-in expiry", async () => {
    sched({ scheduled_for: minutesAgo(60 * 24 * 30) }); await runScheduledPayments(); expect(h.inserts).toBe(1);      // it reached the purchase step (the mocked insert then refuses, which is why the row is not asserted afterwards)
  });
  it.each(["", "abc", "0", "-5", "1.5", " ", "1e3"])("an invalid value (%j) is ignored: no expiry", async (v) => {
    process.env.SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES = v; expect(scheduledAirtimeMaxLatenessMs()).toBeNull(); sched({ scheduled_for: minutesAgo(10_000) }); await runScheduledPayments(); expect(h.inserts).toBe(1);
  });
  it("with a maximum set, a schedule later than it is CLOSED with the existing failure event, a plain reason and no debit or transaction", async () => {
    process.env.SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES = "60"; sched({ scheduled_for: minutesAgo(61) }); await runScheduledPayments();
    expect(h.inserts).toBe(0); expect(h.rows[0].status).toBe("failed"); expect(h.rows[0].failure_reason).toMatch(/could not be made in time.*Nothing was taken/); expect(h.events).toEqual(["scheduled_payment_failed"]);
  });
  it("a schedule within the maximum still runs", async () => { process.env.SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES = "60"; sched({ scheduled_for: minutesAgo(30) }); await runScheduledPayments(); expect(h.inserts).toBe(1); });
  it("the clock is the ORIGINAL scheduled time: a schedule that was DEFERRED (retryable refusal) does not get a fresh allowance, and expires once the original time plus the maximum has passed", async () => {
    process.env.SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES = "60"; h.rule = { allowed: false, retryable: true, decision: "block", reason: "x", ruleId: "r", riskSeverity: "high" };
    sched({ scheduled_for: minutesAgo(30) }); await runScheduledPayments(); expect(h.rows[0].status).toBe("pending"); expect(h.inserts).toBe(0);           // deferred inside the allowance
    h.rows[0].scheduled_for = minutesAgo(61); await runScheduledPayments(); expect(h.rows[0].status).toBe("failed"); expect(h.events).toEqual(["scheduled_payment_failed"]);   // same original time, now late
  });
  it("the helper itself: positive whole minutes convert to milliseconds; nothing else does", () => {
    expect(scheduledAirtimeMaxLatenessMs({ SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES: "15" })).toBe(900_000); expect(scheduledAirtimeMaxLatenessMs({})).toBeNull(); expect(scheduledAirtimeMaxLatenessMs({ SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES: "0" })).toBeNull();
  });
});
