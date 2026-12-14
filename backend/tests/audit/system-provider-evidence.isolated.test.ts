import { describe, it, expect, vi, beforeEach } from "vitest";

// System-driven money movements and provider evidence, with a FAKE data layer (no database). Proves the logic that must hold whatever the database does: the actor is never a human, the attempt is
// recorded BEFORE the money step and fails closed, an absent or pending provider answer is UNKNOWN (never a failure), a thrown step never becomes a success, and evidence is redacted.
const h = vi.hoisted(() => ({ inserts: [] as { table: string; row: any }[], failAudit: false, txRow: null as null | Record<string, unknown> }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { from: (table: string) => ({
    insert: async (row: any) => { if (table === "audit_logs" && h.failAudit) return { error: { message: "simulated outage", code: "08006" } }; h.inserts.push({ table, row }); return { error: null }; },
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.txRow, error: null }) }) }),
  }) },
}));

import { auditSystemMovement } from "../../src/lib/systemAudit";
import { buildInteraction } from "../../src/lib/providerEvidence";
import { runAsSystem, currentContext } from "../../src/lib/requestContext";
import { AuditUnavailableError } from "../../src/lib/audit";

beforeEach(() => { h.inserts = []; h.failAudit = false; h.txRow = null; });
const audits = () => h.inserts.filter(i => i.table === "audit_logs").map(i => i.row);

describe("system actors are never attributed to a person", () => {
  it("runAsSystem names the job and the actor type is scheduler or system, with no actor id", async () => {
    await runAsSystem("scheduled_airtime", async () => { const c = currentContext(); expect(["scheduler", "system"]).toContain(c.actorType); expect(c.jobName).toBe("scheduled_airtime"); expect(c.actorId ?? null).toBeNull(); });
  });
});

describe("auditSystemMovement", () => {
  it("writes the attempt BEFORE the money step and the outcome after, paired by attempt_ref, and returns the step's own result", async () => {
    const order: string[] = [];
    const result = await runAsSystem("group_payout", () => auditSystemMovement({
      kind: "group_payout", trigger: { type: "group_cycle", ref: "cycle-1" }, subjectUserId: "u1", amount: 50000, idempotencyKey: "k1",
      run: async () => { order.push(`step:${audits().length}`); return { ok: true, transactionId: "t1" }; },
      outcomeOf: r => ({ outcome: "succeeded", reason: "completed", transactionId: r.transactionId }),
    }));
    expect(result).toEqual({ ok: true, transactionId: "t1" });
    expect(order).toEqual(["step:1"]);                                                  // exactly one audit row (the attempt) existed when the money step ran
    const [a, o] = audits();
    expect(a.action).toBe("system_payment_attempted"); expect(o.action).toBe("system_payment_outcome");
    expect(a.metadata.attempt_ref).toBe(o.metadata.attempt_ref);
    expect(a.metadata.kind).toBe("group_payout"); expect(a.metadata.trigger).toEqual({ type: "group_cycle", ref: "cycle-1" });
    expect(o.outcome).toBe("succeeded"); expect(o.metadata.confirmed).toBe(true); expect(o.transaction_id).toBe("t1");
    expect(a.actor_type).not.toBe("customer"); expect(a.actor_type).not.toBe("staff");
  });

  it("fails closed: if the attempt cannot be recorded, the money step does not run", async () => {
    h.failAudit = true; let ran = false;
    await expect(runAsSystem("scheduled_airtime", () => auditSystemMovement({ kind: "scheduled_airtime", trigger: { type: "schedule", ref: "s1" }, run: async () => { ran = true; return 1; }, outcomeOf: () => ({ outcome: "succeeded", reason: "x" }) }))).rejects.toBeInstanceOf(AuditUnavailableError);
    expect(ran).toBe(false);
  });

  it("a thrown step is rethrown and recorded as UNKNOWN without a transaction, never as success or failure", async () => {
    await expect(runAsSystem("outward_payment_resolution", () => auditSystemMovement({ kind: "outward_payment_resolution", trigger: { type: "provider_status_check", ref: "r1" }, run: async () => { throw new Error("socket hang up"); }, outcomeOf: () => ({ outcome: "succeeded", reason: "x" }) }))).rejects.toThrow("socket hang up");
    const o = audits().find(r => r.action === "system_payment_outcome");
    expect(o.outcome).toBe("unknown"); expect(o.metadata.confirmed).toBe(false);
  });

  it("a thrown step after the transaction was reversed is recorded from the transaction record (reversed, confirmed)", async () => {
    h.txRow = { id: "t9", status: "reversed" };
    await expect(runAsSystem("scheduled_airtime", () => auditSystemMovement({ kind: "scheduled_airtime", trigger: { type: "schedule" }, idempotencyKey: "k9", run: async () => { throw new Error("provider failed"); }, outcomeOf: () => ({ outcome: "succeeded", reason: "x" }) }))).rejects.toThrow();
    const o = audits().find(r => r.action === "system_payment_outcome");
    expect(o.outcome).toBe("reversed"); expect(o.metadata.confirmed).toBe(true); expect(o.transaction_id).toBe("t9");
  });

  it("a retry is marked as a retry", async () => {
    await runAsSystem("group_payout", () => auditSystemMovement({ kind: "group_payout", trigger: { type: "group_cycle" }, attempt: 3, run: async () => 1, outcomeOf: () => ({ outcome: "pending", reason: "awaiting_settlement" }) }));
    const a = audits()[0]; expect(a.metadata.retry).toBe(true); expect(a.metadata.attempt).toBe(3);
    expect(audits()[1].metadata.confirmed).toBe(false);
  });
});

describe("buildInteraction: confirmed versus unknown provider outcomes", () => {
  const base = { provider: "vfd", mode: "mock" as const, startedAt: 1_000, endedAt: 1_250 };
  it("a definite success is confirmed_success", () => {
    const i = buildInteraction({ ...base, operation: "transfer", args: [{ reference: "ref-1", amount: 100, destinationAccountNumber: "0123456789", destinationBankCode: "058" }], result: { success: true, status: "success", providerReference: "P-1" } });
    expect(i.outcome).toBe("confirmed_success"); expect(i.request_reference).toBe("ref-1"); expect(i.response_reference).toBe("P-1"); expect(i.latency_ms).toBe(250); expect(i.mode).toBe("mock");
  });
  it("a definite failure is confirmed_failure", () => {
    expect(buildInteraction({ ...base, operation: "buyAirtime", args: ["08012345678", 100, "mtn", "ref-2"], result: { success: false, status: "failed" } }).outcome).toBe("confirmed_failure");
  });
  it("pending and processing answers are UNKNOWN, not failure and not success", () => {
    for (const status of ["pending", "processing"]) expect(buildInteraction({ ...base, operation: "transfer", args: [{ reference: "r" }], result: { success: true, status } }).outcome).toBe("unknown");
  });
  it("a timeout is UNKNOWN, flagged timed_out, with no response time", () => {
    const i = buildInteraction({ ...base, operation: "transfer", args: [{ reference: "ref-3" }], error: new Error("ETIMEDOUT while waiting") });
    expect(i.outcome).toBe("unknown"); expect(i.timed_out).toBe(true); expect(i.responded_at).toBeNull(); expect(i.provider_status).toBe("error");
  });
  it("a non-timeout exception is also UNKNOWN (absence of an answer is never read as a failure)", () => {
    const i = buildInteraction({ ...base, operation: "payBill", args: ["dstv", "1234567890", 5000, "ref-4"], error: new Error("boom") });
    expect(i.outcome).toBe("unknown"); expect(i.timed_out).toBe(false);
  });
  it("account and phone numbers are masked to the last four and credentials never appear", () => {
    const i = buildInteraction({ ...base, operation: "transfer", args: [{ reference: "ref-5", amount: 1, destinationAccountNumber: "0123456789", destinationBankCode: "058" }], result: { success: true, status: "success", message: "Bearer abc.def.ghi password=hunter2" } });
    const text = JSON.stringify(i);
    expect(text).not.toContain("0123456789"); expect(text).toContain("6789"); expect(text).not.toContain("hunter2");
  });
});
