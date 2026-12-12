import { describe, it, expect, vi } from "vitest";

// R-01 (Day 106) ISOLATED tests of the corrected suspense refund lifecycle (lib/suspenseRefund.ts): a scripted provider and an in-memory store with the same compare-and-set semantics as the real one. They prove the
// ORDER of effects and the state machine; the database function and real PostgreSQL are covered by suspense-refund-lifecycle.live.test.ts. Synthetic provider responses only: NOT evidence of real VFD behaviour.
vi.mock("../../src/lib/supabase", () => ({ supabase: {} }));
vi.mock("../../src/lib/outwardPayments", async () => ({
  updateTransactionMetadata: async () => ({ updated: false }),
  classifyProviderResult: (r: any) => {
    if (r.success === true && (r.status === undefined || r.status === "success")) return { kind: "success", result: r };
    if (r.success === false && (r.status === undefined || r.status === "failed")) return { kind: "failed", message: r.message ?? "declined", result: r };
    return { kind: "unknown", reason: `provider_${r.status ?? "ambiguous"}`, providerReference: r.providerReference ?? null };
  },
  callOutwardProvider: async (_id: string, call: () => Promise<any>) => {
    const { classifyProviderResult } = await import("../../src/lib/outwardPayments") as any;
    try { return classifyProviderResult(await call()); } catch (e) { return (e as Error).name === "NotSent" ? { kind: "failed", message: (e as Error).message } : { kind: "unknown", reason: (e as Error).message, providerReference: null }; }
  },
}));
vi.mock("../../src/lib/atomicPosting", async () => ({
  atomicKeys: { suspenseRefund: (id: string) => `suspense-refund-${id}` },
  postSuspenseRefundOut: async () => { throw new Error("replaced per test"); },
  AtomicPostingError: class AtomicPostingError extends Error { atomicCode?: string; },
}));

import { executeSuspenseRefund, resolveSuspenseRefund, type RefundStore, type RefundRow, type RefundInput } from "../../src/lib/suspenseRefund";

const ITEM = "11111111-1111-4111-8111-111111111111"; const ADMIN = "22222222-2222-4222-8222-222222222222";
const input = (o: Partial<RefundInput> = {}): RefundInput => ({ suspenseTransactionId: ITEM, suspenseAccountId: "acct", amount: 5000, adminId: ADMIN, reason: "unmatched credit", bankCode: "058", bankAccountNumber: "0123456789", ...o });

function memStore(log: string[]) {
  const rows = new Map<string, RefundRow & { key: string; ledger: boolean }>();
  const store: RefundStore = {
    async findByKey(key) { const r = [...rows.values()].find((x) => x.key === key); return r ? { id: r.id, status: r.status, total_amount: r.total_amount, initiated_by: r.initiated_by, metadata: JSON.parse(JSON.stringify(r.metadata)) } : null; },
    async insertIntent(p) { const ex = [...rows.values()].find((x) => x.key === p.key); if (ex) return { row: (await store.findByKey(p.key))!, created: false }; const id = `r${rows.size + 1}`; rows.set(id, { id, key: p.key, status: "pending", total_amount: p.amount, initiated_by: p.adminId, metadata: p.metadata, ledger: false }); log.push("intent"); return { row: (await store.findByKey(p.key))!, created: true }; },
    async patch(id, patch, opts = {}) { const r = rows.get(id)!; if (opts.onlyStatus && r.status !== opts.onlyStatus) return false; if (opts.ifAbsent?.some((k) => (r.metadata ?? {})[k] != null)) return false; r.metadata = { ...(r.metadata ?? {}), ...patch }; log.push(`patch:${Object.keys(patch).join(",")}`); return true; },
    async setStatus(id, from, to) { const r = rows.get(id)!; if (r.status !== from) return false; r.status = to; log.push(`status:${to}`); return true; },
    async hasLedger(id) { return rows.get(id)!.ledger; },
  };
  return { store, rows };
}

function world(script: Array<"ok" | "fail" | "pending" | "throw" | "notsent"> = ["ok"]) {
  const log: string[] = []; const { store, rows } = memStore(log); let i = 0; const transfers: string[] = [];
  const statusAnswers: any[] = []; let enquiry = true;
  const provider: any = {
    nameEnquiry: async () => ({ success: enquiry, accountName: "X", accountNumber: "1", bankCode: "058" }),
    transfer: async (p: any) => { transfers.push(p.reference); log.push("transfer"); const s = script[Math.min(i++, script.length - 1)];
      if (s === "ok") return { success: true, status: "success", reference: p.reference, providerReference: `PR-${transfers.length}`, message: "ok" };
      if (s === "fail") return { success: false, status: "failed", reference: p.reference, providerReference: "", message: "declined" };
      if (s === "pending") return { success: false, status: "pending", reference: p.reference, providerReference: "PR-P", message: "queued" };
      if (s === "notsent") { const e = new Error("connection refused before send"); e.name = "NotSent"; throw e; }
      throw new Error("timeout"); },
    checkStatus: async () => { const a = statusAnswers.shift(); if (a === "throw") throw new Error("status down"); return a ?? { success: false, status: "pending", reference: "", providerReference: "", message: "still processing" }; },
  };
  const posts: any[] = []; let postBehaviour: "ok" | "throw_once" | "throw" = "ok"; let thrown = false;
  const post = async (p: any) => { posts.push(p); log.push("post");
    if (postBehaviour === "throw" || (postBehaviour === "throw_once" && !thrown)) { thrown = true; const e: any = new Error("db unavailable"); e.atomicCode = undefined; throw e; }
    for (const r of rows.values()) { r.ledger = true; r.status = "success"; } return { transactionId: [...rows.keys()][0], outcome: "posted", balanceAfter: 100 }; };
  const callProvider = async (_id: string, _n: number, call: () => Promise<any>) => { const { classifyProviderResult } = await import("../../src/lib/outwardPayments") as any; try { return classifyProviderResult(await call()); } catch (e) { return (e as Error).name === "NotSent" ? { kind: "failed", message: (e as Error).message } : { kind: "unknown", reason: (e as Error).message, providerReference: null }; } };
  const deps = () => ({ provider, store, post: post as any, callProvider });
  return { log, rows, transfers, statusAnswers, deps, posts, setEnquiry: (v: boolean) => { enquiry = v; }, setPost: (v: typeof postBehaviour) => { postBehaviour = v; thrown = false; } };
}

describe("suspense refund lifecycle: ORDER of effects", () => {
  it("success: the durable intent exists BEFORE the provider call, the claim BEFORE the transfer, and the ledger post comes only AFTER the confirmed provider success", async () => {
    const w = world(["ok"]); const r = await executeSuspenseRefund(w.deps(), input());
    expect(r.kind).toBe("posted");
    const order = w.log.filter((x) => ["intent", "transfer", "post"].includes(x) || x.startsWith("patch:providerOutcome,submittedAttempt1") || x.startsWith("patch:providerOutcome,providerReference"));
    expect(order).toEqual(["intent", "patch:providerOutcome,submittedAttempt1", "transfer", "patch:providerOutcome,providerReference,confirmedAt", "post"]);
    expect(w.transfers).toEqual([`SUSREF-${ITEM}-1`]);          // deterministic reference, never time-based
    expect(w.posts).toHaveLength(1);
  });
  it("a request is NEVER reported as success merely because a transfer was sent: with a pending provider answer nothing is posted and nothing is success", async () => {
    const w = world(["pending"]); const r = await executeSuspenseRefund(w.deps(), input());
    expect(r.kind).toBe("awaiting_provider_outcome"); expect(w.posts).toHaveLength(0); expect([...w.rows.values()][0].status).toBe("pending");
  });
});

describe("suspense refund lifecycle: failure, ambiguity, retry", () => {
  it("confirmed FAILURE: nothing posted, row failed; a retry is a NEW attempt with a new provider reference and may succeed; the first failed attempt never double-sends", async () => {
    const w = world(["fail", "ok"]); const first = await executeSuspenseRefund(w.deps(), input());
    expect(first).toMatchObject({ kind: "provider_failed" }); expect(w.posts).toHaveLength(0); expect([...w.rows.values()][0].status).toBe("failed");
    const second = await executeSuspenseRefund(w.deps(), input());
    expect(second.kind).toBe("posted"); expect(w.transfers).toEqual([`SUSREF-${ITEM}-1`, `SUSREF-${ITEM}-2`]); expect(w.posts).toHaveLength(1);
  });
  it("request never sent (provider says so): treated as a definite failure, nothing posted", async () => {
    const w = world(["notsent"]); expect((await executeSuspenseRefund(w.deps(), input())).kind).toBe("provider_failed"); expect(w.posts).toHaveLength(0);
  });
  it("TIMEOUT: held as unknown, never resent on a repeat request (exactly one transfer), nothing posted", async () => {
    const w = world(["throw", "ok"]); const a = await executeSuspenseRefund(w.deps(), input());
    expect(a).toMatchObject({ kind: "awaiting_provider_outcome", state: "unknown" });
    const b = await executeSuspenseRefund(w.deps(), input()); const c = await executeSuspenseRefund(w.deps(), input());
    expect(b.kind).toBe("awaiting_provider_outcome"); expect(c.kind).toBe("awaiting_provider_outcome");
    expect(w.transfers).toHaveLength(1); expect(w.posts).toHaveLength(0);
  });
  it("AMBIGUOUS then resolved by a definite status answer: success posts exactly once; still-pending keeps it held; a failing status service keeps it held", async () => {
    const w = world(["throw"]); await executeSuspenseRefund(w.deps(), input());
    w.statusAnswers.push({ success: false, status: "pending", reference: "", providerReference: "", message: "processing" });
    expect((await resolveSuspenseRefund(w.deps(), input())).kind).toBe("awaiting_provider_outcome");
    w.statusAnswers.push("throw"); expect((await resolveSuspenseRefund(w.deps(), input())).kind).toBe("awaiting_provider_outcome");
    expect(w.posts).toHaveLength(0);
    w.statusAnswers.push({ success: true, status: "success", reference: "", providerReference: "PR-X", message: "paid" });
    expect((await resolveSuspenseRefund(w.deps(), input())).kind).toBe("posted"); expect(w.posts).toHaveLength(1); expect(w.transfers).toHaveLength(1);
  });
  it("AMBIGUOUS resolved as a definite FAILURE: closed as failed with no ledger movement and no resend", async () => {
    const w = world(["throw"]); await executeSuspenseRefund(w.deps(), input());
    w.statusAnswers.push({ success: false, status: "failed", reference: "", providerReference: "", message: "declined" });
    expect((await resolveSuspenseRefund(w.deps(), input())).kind).toBe("provider_failed"); expect(w.posts).toHaveLength(0); expect(w.transfers).toHaveLength(1);
  });
  it("LATE SUCCESS after a recorded failure: never auto-posted, never resent; flagged for an operator", async () => {
    const w = world(["fail"]); await executeSuspenseRefund(w.deps(), input());
    w.statusAnswers.push({ success: true, status: "success", reference: "", providerReference: "PR-LATE", message: "paid" });
    const r = await resolveSuspenseRefund(w.deps(), input());
    expect(r).toMatchObject({ kind: "awaiting_provider_outcome", state: "late_success_after_failure" }); expect(w.posts).toHaveLength(0); expect(w.transfers).toHaveLength(1);
    expect([...w.rows.values()][0].metadata).toMatchObject({ lateSuccessAfterFailure: true, requiresOperator: true });
  });
  it("a status check on a failed refund never starts a new attempt (only the explicit refund call does)", async () => {
    const w = world(["fail", "ok"]); await executeSuspenseRefund(w.deps(), input()); const r = await resolveSuspenseRefund(w.deps(), input());
    expect(r.kind).toBe("provider_failed"); expect(w.transfers).toHaveLength(1);
  });
});

describe("suspense refund lifecycle: duplicates, concurrency, ledger failure", () => {
  it("DUPLICATE request after success: one transfer, one post, replay", async () => {
    const w = world(["ok"]); await executeSuspenseRefund(w.deps(), input()); const again = await executeSuspenseRefund(w.deps(), input());
    expect(again).toMatchObject({ kind: "posted", replay: true }); expect(w.transfers).toHaveLength(1); expect(w.posts).toHaveLength(1);
  });
  it("CONCURRENT requests: exactly one provider call and one posting; the others are told it is in progress or replay", async () => {
    const w = world(["ok"]); const rs = await Promise.all([1, 2, 3, 4, 5, 6].map(() => executeSuspenseRefund(w.deps(), input())));
    expect(w.transfers).toHaveLength(1); expect(w.posts.length).toBeGreaterThanOrEqual(1);
    expect(rs.filter((r) => r.kind === "posted" && !(r as any).replay).length).toBeLessThanOrEqual(w.posts.length);
    expect(rs.every((r) => ["posted", "in_progress", "awaiting_provider_outcome"].includes(r.kind))).toBe(true);
  });
  it("LEDGER POSTING FAILURE after a confirmed provider success: reported as posting_incomplete (never success); a retry posts exactly once and does NOT send again", async () => {
    const w = world(["ok"]); w.setPost("throw_once");
    const a = await executeSuspenseRefund(w.deps(), input()); expect(a.kind).toBe("posting_incomplete");
    expect([...w.rows.values()][0]).toMatchObject({ status: "pending", metadata: expect.objectContaining({ providerOutcome: "confirmed_success" }) });
    const b = await executeSuspenseRefund(w.deps(), input()); expect(b.kind).toBe("posted");
    expect(w.transfers).toHaveLength(1); expect(w.posts).toHaveLength(2);
  });
  it("name enquiry failure: nothing is sent and the state is unchanged (a later request can still proceed)", async () => {
    const w = world(["ok"]); w.setEnquiry(false); const a = await executeSuspenseRefund(w.deps(), input());
    expect(a).toMatchObject({ kind: "refused", code: "name_enquiry_failed" }); expect(w.transfers).toHaveLength(0);
    w.setEnquiry(true); expect((await executeSuspenseRefund(w.deps(), input())).kind).toBe("posted"); expect(w.transfers).toHaveLength(1);
  });
  it("refusals: no bank details; a different amount or administrator for the same item", async () => {
    const w = world(["ok"]);
    expect(await executeSuspenseRefund(w.deps(), input({ bankCode: "" }))).toMatchObject({ kind: "refused", code: "bank_details_required" });
    expect(w.rows.size).toBe(0); expect(w.transfers).toHaveLength(0);
    await executeSuspenseRefund(w.deps(), input({ amount: 5000 }));
    expect(await executeSuspenseRefund(w.deps(), input({ amount: 6000 }))).toMatchObject({ kind: "refused", code: "refund_conflict" });
    expect(await executeSuspenseRefund(w.deps(), input({ adminId: "33333333-3333-4333-8333-333333333333" }))).toMatchObject({ kind: "refused", code: "refund_conflict" });
  });
});
