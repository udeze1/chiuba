import { describe, it, expect } from "vitest";
import { instrumentProvider, classifyResult, type ProviderCallRecord } from "../../src/lib/payments/instrument";
import { percentile, summariseCalls, judgeProvider, type CallRow } from "../../src/lib/providerHealth";
import type { PaymentProvider } from "../../src/lib/payments/PaymentProvider";

// A stand-in provider. The wrapper must be invisible to callers: same results,
// same errors, same `this`, with a record emitted on the side.
function fakeProvider(overrides: Partial<Record<string, (...a: any[]) => any>> = {}) {
  const secret = { calls: 0 };
  return {
    name: "fake",
    isMockMode: () => false,
    verifyWebhookSignature: () => true,
    parseWebhookEvent: () => null,
    async transfer(this: any) { secret.calls++; return { success: true, status: "success", reference: "r", providerReference: "p", message: "ok" }; },
    async payBill() { return { success: false, status: "failed", reference: "r", providerReference: "", message: "no" }; },
    async checkStatus() { return { success: true, status: "pending", reference: "r", providerReference: "p", message: "wait" }; },
    async getProviderBalance() { throw new Error("VFD timed out"); },
    _secret: secret,
    ...overrides,
  } as unknown as PaymentProvider & { _secret: { calls: number } };
}

describe("classifyResult", () => {
  it("maps provider answers to outcomes", () => {
    expect(classifyResult({ success: true, status: "success" })).toBe("success");
    expect(classifyResult({ success: true, status: "pending" })).toBe("pending");
    expect(classifyResult({ success: false, status: "failed" })).toBe("failed");
    expect(classifyResult({ success: false })).toBe("failed");
    expect(classifyResult(undefined)).toBe("success");
  });
});

describe("instrumentProvider", () => {
  it("returns exactly what the provider returned and records the outcome and latency", async () => {
    const recs: ProviderCallRecord[] = [];
    const p = instrumentProvider(fakeProvider(), async (r) => { recs.push(r); });
    const res = await p.transfer({} as never);
    expect(res).toMatchObject({ success: true, status: "success", providerReference: "p" });
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ provider: "fake", operation: "transfer", mode: "live", outcome: "success", error: null });
    expect(recs[0].latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("records failed and pending answers without changing them", async () => {
    const recs: ProviderCallRecord[] = [];
    const p = instrumentProvider(fakeProvider(), async (r) => { recs.push(r); });
    expect((await p.payBill("x", "y", 1, "r")).status).toBe("failed");
    expect((await p.checkStatus("p")).status).toBe("pending");
    expect(recs.map((r) => r.outcome)).toEqual(["failed", "pending"]);
  });

  it("rethrows the original error unchanged and records an 'error' outcome with a short message", async () => {
    const recs: ProviderCallRecord[] = [];
    const p = instrumentProvider(fakeProvider(), async (r) => { recs.push(r); });
    await expect(p.getProviderBalance()).rejects.toThrow("VFD timed out");
    expect(recs[0]).toMatchObject({ operation: "getProviderBalance", outcome: "error", error: "VFD timed out" });
  });

  it("never lets a failing recorder break the money call", async () => {
    const p = instrumentProvider(fakeProvider(), async () => { throw new Error("db down"); });
    await expect(p.transfer({} as never)).resolves.toMatchObject({ success: true });
    const p2 = instrumentProvider(fakeProvider(), (() => { throw new Error("sync boom"); }) as never);
    await expect(p2.transfer({} as never)).resolves.toMatchObject({ success: true });
  });

  it("passes non-operation members straight through and keeps `this` bound to the real provider", async () => {
    const base = fakeProvider();
    const p = instrumentProvider(base, async () => {});
    expect(p.name).toBe("fake");
    expect(p.isMockMode()).toBe(false);
    expect(p.verifyWebhookSignature(Buffer.from(""), {})).toBe(true);
    await p.transfer({} as never);
    expect(base._secret.calls).toBe(1);
  });

  it("records the mode, and records no payload fields", async () => {
    const recs: ProviderCallRecord[] = [];
    const p = instrumentProvider(fakeProvider({ isMockMode: () => true }), async (r) => { recs.push(r); });
    await p.transfer({ amount: 5000, accountNumber: "0123456789" } as never);
    expect(recs[0].mode).toBe("mock");
    expect(Object.keys(recs[0]).sort()).toEqual(["error", "latencyMs", "mode", "operation", "outcome", "provider"]);
  });
});

describe("providerHealth maths", () => {
  const row = (operation: string, outcome: CallRow["outcome"], latencyMs = 100, at = "2026-10-09T10:00:00Z"): CallRow => ({ operation, outcome, latencyMs, at });
  it("percentile uses nearest rank", () => {
    expect(percentile([], 95)).toBe(0);
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
  it("summarises per operation with error rate and last success/failure", () => {
    const s = summariseCalls([row("transfer", "success", 100, "2026-10-09T10:00:00Z"), row("transfer", "error", 5000, "2026-10-09T11:00:00Z"), row("payBill", "failed"), row("payBill", "success")]);
    expect(s.total).toBe(4);
    expect(s.errorRate).toBe(0.5);
    const t = s.ops.find((o) => o.operation === "transfer")!;
    expect(t).toMatchObject({ calls: 2, errors: 1, errorRate: 0.5, lastSuccessAt: "2026-10-09T10:00:00Z", lastFailureAt: "2026-10-09T11:00:00Z" });
  });
  it("mock mode is never healthy, whatever the numbers", () => {
    expect(judgeProvider(summariseCalls([row("transfer", "success")]), "mock", 24).status).toBe("unknown");
  });
  it("live with no calls is unknown, not ok", () => {
    expect(judgeProvider(summariseCalls([]), "live", 24).status).toBe("unknown");
  });
  it("live: healthy, warning and critical thresholds", () => {
    const ok = Array.from({ length: 20 }, () => row("transfer", "success"));
    expect(judgeProvider(summariseCalls(ok), "live", 24).status).toBe("ok");
    expect(judgeProvider(summariseCalls([...ok, ...Array.from({ length: 2 }, () => row("transfer", "error"))]), "live", 24).status).toBe("warn");
    expect(judgeProvider(summariseCalls([...ok.slice(0, 10), ...Array.from({ length: 10 }, () => row("transfer", "error"))]), "live", 24).status).toBe("critical");
    expect(judgeProvider(summariseCalls(Array.from({ length: 6 }, () => row("transfer", "success", 15000))), "live", 24).status).toBe("warn");
  });
  it("a single failure in a tiny sample warns but does not page", () => {
    expect(judgeProvider(summariseCalls([row("transfer", "error"), row("transfer", "success")]), "live", 24).status).toBe("warn");
  });
});
