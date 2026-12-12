import { describe, it, expect, vi, beforeEach } from "vitest";

// FG-42 / FG-19: deciding a withdrawal held for review. Exactly ONE decision wins, a paid withdrawal can never become failed, the release actor is kept, and a failed write is never reported as done.
// The REAL lib/withdrawalRelease.ts; SIMULATED: the database (in memory; its conditional update is atomic within one process), the ledger, events, fees, treasury and the provider.
const h = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, moved: [] as string[], events: [] as any[], audits: [] as any[], afterRead: null as null | (() => void), updateFails: false, sentRefs: [] as string[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); h.db = new MemDb();
  const from = (t: string) => {
    const q = h.db.from(t) as any;
    if (t === "transactions") {
      const one = q.maybeSingle; q.maybeSingle = async () => { const r = await one(); h.afterRead?.(); h.afterRead = null; return r; };
      if (h.updateFails) q.update = () => { const f: any = { eq: () => f, select: async () => ({ data: null, error: { message: "write failed" } }) }; return f; };
    }
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/ledger", () => ({ debitAccount: async () => { h.moved.push("debit"); return { balanceBefore: 100_000, balanceAfter: 50_000 }; } }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 0, ruleId: null }) }));
vi.mock("../../src/lib/treasury", () => ({ lockSettlementReserve: async () => "res-1", releaseSettlementReserve: async () => undefined, triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/outwardPayments", () => ({ callOutwardProvider: async (_id: string, send: () => Promise<unknown>) => ({ kind: "success", result: await send() }), markOutwardPaymentUnknown: async () => undefined }));
vi.mock("../../src/lib/atomicPosting", () => ({ atomicKeys: {}, postReversalCreditResilient: async () => { h.moved.push("reversal"); }, postFeeChargeResilient: async () => { h.moved.push("fee"); } }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", nameEnquiry: async () => ({ success: true, accountName: "A Person" }), transfer: async (p: { reference: string }) => { h.moved.push("provider"); h.sentRefs.push(p.reference); return { success: true, reference: p.reference, providerReference: "P1", message: "ok" }; } } }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async (e: any) => { h.events.push(e); return { id: "ev" }; } }));
vi.mock("../../src/lib/signals", async (orig) => ({ ...(await orig<typeof import("../../src/lib/signals")>()), emitSignal: async () => undefined }));
vi.mock("../../src/lib/outcomes", async (orig) => ({ ...(await orig<typeof import("../../src/lib/outcomes")>()), recordOutcome: async () => undefined }));
vi.mock("../../src/lib/failureAttribution", async (orig) => ({ ...(await orig<typeof import("../../src/lib/failureAttribution")>()), emitSignalIfMemberCaused: async () => undefined }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: any) => { h.audits.push(a); } }));

import { rejectHeldWithdrawal, releaseHeldWithdrawal } from "../../src/lib/withdrawalRelease";

const held = (over: Record<string, unknown> = {}) => h.db.rows("transactions").push({ id: "t1", transaction_type: "withdrawal", status: "pending", total_amount: 50_000, initiated_by: "u1", metadata: { requiresManualReview: true, account_id: "a1" }, ...over });
const tx = () => h.db.rows("transactions")[0] as { status: string; metadata: Record<string, unknown> };
beforeEach(() => { h.db.reset(); h.moved = []; h.events = []; h.audits = []; h.afterRead = null; h.updateFails = false; h.sentRefs = []; });
const releasable = () => { held({ metadata: { requiresManualReview: true, account_id: "a1", bank_code: "999", bank_account_number: "0123456789" } }); h.db.rows("accounts").push({ id: "a1", balance: 100_000, owner_id: "u1", account_status: "active" }); h.db.rows("identity_verification").push({ user_id: "u1", selfie_verified: true }); };   // a clean, verified, active customer: the release re-check (FG-01/FG-06) finds no hard stop
const settle = async (ps: Promise<unknown>[]) => (await Promise.allSettled(ps)).map(r => r.status);

describe("rejecting a held withdrawal", () => {
  it("closes it as failed, moves no money, calls no provider, keeps the account details and records who and why", async () => {
    held(); await rejectHeldWithdrawal("t1", "staff-1", "could not verify the destination");
    expect(tx().status).toBe("failed"); expect(tx().metadata).toMatchObject({ account_id: "a1", rejectedBy: "staff-1" }); expect(h.moved).toEqual([]);
    expect(h.events.map(e => e.eventType)).toEqual(["transfer_failed"]); expect(h.audits[0]).toMatchObject({ action: "withdrawal_manual_review_rejected", entityId: "t1" });
  });
  it.each([
    ["not held for review", { metadata: {} }], ["already decided", { status: "success" }], ["not a withdrawal", { transaction_type: "transfer" }],
    ["already sent to the provider", { metadata: { requiresManualReview: true, providerOutcome: "unknown" } }],
  ])("refuses one that is %s", async (_n, over) => {
    held(over); const before = structuredClone(tx()); await expect(rejectHeldWithdrawal("t1", "staff-1", "reason")).rejects.toThrow(); expect(tx()).toEqual(before); expect(h.events).toEqual([]);
  });
  it("refuses a second rejection", async () => { held(); await rejectHeldWithdrawal("t1", "staff-1", "x"); await expect(rejectHeldWithdrawal("t1", "staff-2", "y")).rejects.toThrow(); expect(h.events).toHaveLength(1); });
});

describe("FG-42: competing staff decisions", () => {
  it("released and paid between the check and the write: rejection changes nothing, keeps who released it, and records the refused attempt", async () => {
    held(); h.afterRead = () => Object.assign(tx(), { status: "success", metadata: { requiresManualReview: false, releasedBy: "staff-2" } });
    await expect(rejectHeldWithdrawal("t1", "staff-1", "late rejection")).rejects.toThrow(/already been released or rejected/);
    expect(tx().status).toBe("success"); expect(tx().metadata.releasedBy).toBe("staff-2"); expect(h.events).toEqual([]);
    expect(h.audits.map(a => a.action)).toEqual(["withdrawal_manual_review_decision_refused"]);
  });
  it("a failed write is an error, never a success, and leaves the withdrawal held with no rejection recorded", async () => {
    held(); h.updateFails = true;
    await expect(rejectHeldWithdrawal("t1", "staff-1", "x")).rejects.toThrow(/could not be saved/);
    expect(tx().status).toBe("pending"); expect(h.audits).toEqual([]); expect(h.events).toEqual([]);
  });
  it("eight simultaneous rejections: exactly one wins", async () => {
    held(); const r = await settle(Array.from({ length: 8 }, (_, i) => rejectHeldWithdrawal("t1", "staff-" + i, "r")));
    expect(r.filter(x => x === "fulfilled")).toHaveLength(1); expect(h.events.map(e => e.eventType)).toEqual(["transfer_failed"]);
    expect(h.audits.filter(a => a.action === "withdrawal_manual_review_rejected")).toHaveLength(1);
  });
  it.each(["release first", "reject first"])("release and rejection at the same moment (%s): one outcome, never both", async (order) => {
    releasable(); const rel = () => releaseHeldWithdrawal("t1", "releaser"), rej = () => rejectHeldWithdrawal("t1", "rejecter", "no");
    const r = await settle(order === "release first" ? [rel(), rej()] : [rej(), rel()]);
    expect(r.filter(x => x === "fulfilled")).toHaveLength(1);
    if (tx().status === "success") { expect(tx().metadata.releasedBy).toBe("releaser"); expect(tx().metadata.rejectedBy).toBeUndefined(); expect(h.moved).toEqual(["debit", "provider"]); }
    else { expect(tx().status).toBe("failed"); expect(tx().metadata.rejectedBy).toBe("rejecter"); expect(h.moved).toEqual([]); }
  });
  it("two simultaneous releases: one payment, and the stored reference is the one that was sent", async () => {
    releasable(); const r = await settle([releaseHeldWithdrawal("t1", "a"), releaseHeldWithdrawal("t1", "b")]);
    expect(r.filter(x => x === "fulfilled")).toHaveLength(1); expect(h.moved).toEqual(["debit", "provider"]);
    expect((tx() as unknown as { reference: string }).reference).toBe(h.sentRefs[0]);
  });
});
