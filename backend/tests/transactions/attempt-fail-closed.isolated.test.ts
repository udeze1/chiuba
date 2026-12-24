import { describe, it, expect, vi, beforeEach } from "vitest";

// A money-moving provider call is made ONLY after its attempt row is durably written. Before 2026-11-11 a failed attempt insert let the call proceed unlogged, which made
// "debited, no attempt record" ambiguous (never submitted vs submitted-but-unlogged). Now: no attempt row => the provider was provably never called.
const h = vi.hoisted(() => ({ insertError: null as null | { message: string }, insertThrows: null as null | Error, inserts: 0, updates: [] as Array<Record<string, unknown>>, order: [] as string[] }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (_t: string) => ({
      insert: (_row: unknown) => ({ select: () => ({ single: async () => { h.inserts++; h.order.push("attempt_insert"); if (h.insertThrows) throw h.insertThrows; return h.insertError ? { data: null, error: h.insertError } : { data: { id: "attempt-1" }, error: null }; } }) }),
      update: (patch: Record<string, unknown>) => ({ eq: async () => { h.updates.push(patch); h.order.push("attempt_update:" + String(patch.status)); return { error: null }; } }),
    }),
  },
}));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "vfd" } }));

import { callProviderWithAttempts } from "../../src/lib/transactionAttempts";
import { ProviderNotSentError } from "../../src/lib/payments/PaymentProvider";

beforeEach(() => { h.insertThrows = null; h.insertError = null; h.inserts = 0; h.updates = []; h.order = []; });

describe("attempt record is written BEFORE any money-moving call (fail closed)", () => {
  it("when the attempt cannot be recorded the provider is NEVER called and the error says it was provably not sent", async () => {
    h.insertError = { message: "connection reset" };
    const call = vi.fn(async () => ({ success: true, status: "success" }));
    await expect(callProviderWithAttempts("tx-1", call)).rejects.toBeInstanceOf(ProviderNotSentError);
    expect(call).not.toHaveBeenCalled();
    expect(h.inserts).toBe(1);                                   // not retried in a loop that could end in an unlogged send
  });
  it("a database STATEMENT TIMEOUT while recording the attempt (an error answer) also means the provider is never called", async () => {
    h.insertError = { message: "canceling statement due to statement timeout" };
    const call = vi.fn(async () => ({ success: true, status: "success" }));
    await expect(callProviderWithAttempts("tx-1", call)).rejects.toBeInstanceOf(ProviderNotSentError);
    expect(call).not.toHaveBeenCalled();
  });
  it("a THROWN network failure (no answer at all) while recording the attempt also means the provider is never called", async () => {
    h.insertThrows = new Error("fetch failed");
    const call = vi.fn(async () => ({ success: true, status: "success" }));
    await expect(callProviderWithAttempts("tx-1", call)).rejects.toBeInstanceOf(ProviderNotSentError);
    expect(call).not.toHaveBeenCalled();
    expect(h.inserts).toBe(1);
  });
  it("normal path unchanged: the attempt is recorded first, the provider is called once, and the attempt is completed", async () => {
    const call = vi.fn(async () => { h.order.push("provider_call"); return { success: true, status: "success", providerReference: "R1" }; });
    const r = await callProviderWithAttempts("tx-2", call);
    expect(r.success).toBe(true); expect(call).toHaveBeenCalledTimes(1); expect(h.inserts).toBe(1);
    expect(h.updates.map(u => u.status)).toEqual(["validated", "completed"]);
    // STRICT ORDER: the attempt row is durably written first, the provider is called only after it, and the outcome is recorded after the call
    expect(h.order).toEqual(["attempt_insert", "attempt_update:validated", "provider_call", "attempt_update:completed"]);
  });
  it("the provider is not called when the attempt row cannot be written, in every failure form, and nothing downstream of the call is recorded", async () => {
    for (const fail of [() => { h.insertError = { message: "connection terminated" }; }, () => { h.insertError = { message: "canceling statement due to statement timeout" }; }, () => { h.insertThrows = new Error("fetch failed"); }]) {
      h.insertError = null; h.insertThrows = null; h.order = []; h.updates = []; fail();
      const call = vi.fn(async () => { h.order.push("provider_call"); return { success: true, status: "success" }; });
      await expect(callProviderWithAttempts("tx-order", call)).rejects.toBeInstanceOf(ProviderNotSentError);
      expect(call).not.toHaveBeenCalled(); expect(h.order).toEqual(["attempt_insert"]); expect(h.updates).toHaveLength(0);
    }
  });
  it("an unknown/pending provider answer is still recorded as unknown and never retried (unchanged)", async () => {
    const call = vi.fn(async () => ({ success: false, status: "pending", message: "queued" }));
    await callProviderWithAttempts("tx-3", call);
    expect(call).toHaveBeenCalledTimes(1); expect(h.updates.some(u => u.status === "unknown")).toBe(true);
  });
  it("the outward-payment wrapper reports the unrecorded attempt as a definite NOT-SENT failure (the debit is reversed through the existing path), never as unknown", async () => {
    h.insertError = { message: "timeout" };
    const { callOutwardProvider } = await import("../../src/lib/outwardPayments");
    const call = vi.fn(async () => ({ success: true, status: "success" }));
    const out = await callOutwardProvider("tx-4", call as never);
    expect(out.kind).toBe("failed"); expect(call).not.toHaveBeenCalled();
  });
});
