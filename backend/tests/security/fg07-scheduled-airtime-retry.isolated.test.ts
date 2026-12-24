import { describe, it, expect, vi, beforeEach } from "vitest";

// FG-07 option B (founder-approved 10 December 2026): a scheduled airtime run that is refused ONLY because the risk state or policy could not be read (rule result `retryable: true`) leaves the schedule PENDING for the next
// run, with nothing debited and no transaction created; a PERMANENT refusal still fails the schedule exactly as before; and a later run, once the rule engine allows it, proceeds to create the transaction (so the schedule is
// not stuck). The idempotency key `scheduled-payment-<id>` still guards against a second purchase. SIMULATED: the real lib/scheduledPayments.ts runner with its collaborators mocked. NOT shown: the hosted scheduler.
const h = vi.hoisted(() => ({
  rule: { allowed: false, retryable: true, decision: "block", reason: "x", ruleId: "r", riskSeverity: "high" } as Record<string, unknown>,
  updates: [] as Array<{ table: string; patch: Record<string, unknown> }>, events: [] as string[], inserts: 0,
}));
vi.mock("../../src/lib/supabase", () => {
  const b = (t: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    q.update = (patch: Record<string, unknown>) => { h.updates.push({ table: t, patch }); return q; };
    const due = [{ id: "s1", user_id: "u1", phone: "08030000000", network: "MTN", amount: 500, scheduled_for: "2026-01-01T00:00:00Z" }];
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: t === "scheduled_payments" ? due : [], error: null }).then(res);
    q.maybeSingle = async () => ({ data: null, error: null }); q.single = q.maybeSingle;
    return q;
  };
  return { supabase: { from: b, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => h.rule }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string }) => { h.events.push(e.eventType); return { id: "e" }; } }));
vi.mock("../../src/lib/idempotency", () => ({ findIdempotentReplay: async () => null, insertIdempotentTransaction: async () => { h.inserts++; throw new Error("stop-after-insert"); } }));
vi.mock("../../src/lib/groupAccounts", () => ({ getUserAccount: async () => ({ id: "a1", balance: 10_000 }) }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: {} }));
vi.mock("../../src/routes/utilities", () => ({ executeUtilityPayment: async () => ({}) }));
vi.mock("../../src/lib/systemAudit", () => ({ auditSystemMovement: async () => undefined }));
vi.mock("../../src/lib/transactionOrigin", () => ({ customerOrigin: () => ({}) }));
import { runScheduledPayments } from "../../src/lib/scheduledPayments";

beforeEach(() => { process.env.TRANSACTION_AUTH_ENFORCED = "false"; h.updates = []; h.events = []; h.inserts = 0; h.rule = { allowed: false, retryable: true, decision: "block", reason: "x", ruleId: "r", riskSeverity: "high" }; });
const failedWrites = () => h.updates.filter(u => u.table === "scheduled_payments" && u.patch.status === "failed");

describe("scheduled airtime under FG-07 option B", () => {
  it("a RETRYABLE refusal leaves the schedule pending: no failed status, no failure event, no transaction created, and the run reports no error", async () => {
    const r = await runScheduledPayments();
    expect(failedWrites()).toHaveLength(0); expect(h.events).not.toContain("scheduled_payment_failed"); expect(h.inserts).toBe(0); expect(r).toEqual({ success: true, errors: [] });
  });
  it("a PERMANENT refusal still fails the schedule and emits the failure event, exactly as before", async () => {
    h.rule = { allowed: false, decision: "block", reason: "blocked for a permanent reason", ruleId: "r", riskSeverity: "high" };
    await runScheduledPayments(); expect(failedWrites()).toHaveLength(1); expect(failedWrites()[0].patch.failure_reason).toBe("blocked for a permanent reason"); expect(h.events).toContain("scheduled_payment_failed"); expect(h.inserts).toBe(0);
  });
  it("running again while the state stays unreadable keeps deferring (no duplicate attempt, still nothing created)", async () => {
    await runScheduledPayments(); await runScheduledPayments(); expect(failedWrites()).toHaveLength(0); expect(h.inserts).toBe(0);
  });
  it("once the rule engine allows it, a later run proceeds to create the transaction (the deferred schedule is not stuck)", async () => {
    await runScheduledPayments(); expect(h.inserts).toBe(0);
    h.rule = { allowed: true, decision: "allow", reason: "", ruleId: null, riskSeverity: "low" };
    await runScheduledPayments(); expect(h.inserts).toBe(1);   // the transaction insert was attempted exactly once (the mocked insert refuses, which stops the run there)
  });
});
