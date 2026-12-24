import { describe, it, expect, vi, beforeEach } from "vitest";

// The atomic "mark failed" (lib/moneyOutcome.ts closeAsFailedUnlessMoved) and the guard's refusal codes. The real locking is proved on real PostgreSQL
// (tests/security/transaction-status-guard.live.test.ts); here the fake mirrors the function's contract: fail only if still pending AND no ledger entry.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));

import { closeAsFailedUnlessMoved, classifyThrownMoneyError } from "../../src/lib/moneyOutcome";
import { LedgerCallError } from "../../src/lib/ledger";
import { db, resetAll, rpcHandlers } from "../helpers/fakeMoney";

beforeEach(() => { resetAll(); for (const k of Object.keys(rpcHandlers)) delete rpcHandlers[k]; });
const tx = (id: string, status: string) => db.transactions.push({ id, status, transaction_type: "contribution", total_amount: 1000 } as never);

describe("closeAsFailedUnlessMoved", () => {
  it("pending with no ledger entry -> failed", async () => {
    tx("t1", "pending");
    expect(await closeAsFailedUnlessMoved("t1")).toEqual({ kind: "failed" });
    expect(db.transactions.find((t: any) => t.id === "t1")!.status).toBe("failed");
  });
  it("a delayed statement moved the money after the verdict -> MOVED, and the transaction is NOT marked failed", async () => {
    tx("t2", "pending"); db.ledger_entries.push({ transaction_id: "t2", account_id: "a", entry_type: "debit" } as never);
    expect(await closeAsFailedUnlessMoved("t2")).toEqual({ kind: "moved" });
    expect(db.transactions.find((t: any) => t.id === "t2")!.status).toBe("pending");
  });
  it("already decided by someone else (failed or success) or missing -> already_closed, nothing rewritten", async () => {
    tx("t3", "success"); tx("t4", "failed");
    expect(await closeAsFailedUnlessMoved("t3")).toEqual({ kind: "already_closed" });
    expect(await closeAsFailedUnlessMoved("t4")).toEqual({ kind: "already_closed" });
    expect(await closeAsFailedUnlessMoved("nope")).toEqual({ kind: "already_closed" });
    expect(db.transactions.find((t: any) => t.id === "t3")!.status).toBe("success");
  });
  it("a database error is retried once and then reported as an error, never as a failure decision", async () => {
    tx("t5", "pending"); let calls = 0;
    rpcHandlers.reconcile_fail_transaction_if_no_ledger = () => { calls++; return { data: null, error: { message: "connection reset" } }; };
    const r = await closeAsFailedUnlessMoved("t5");
    expect(r.kind).toBe("error"); expect(calls).toBe(2); expect(db.transactions.find((t: any) => t.id === "t5")!.status).toBe("pending");
  });
  it("a first error followed by success still closes (retry works)", async () => {
    tx("t6", "pending"); let calls = 0;
    rpcHandlers.reconcile_fail_transaction_if_no_ledger = () => ++calls === 1 ? { data: null, error: { message: "blip" } } : { data: "failed", error: null };
    expect(await closeAsFailedUnlessMoved("t6")).toEqual({ kind: "failed" });
  });
});

describe("guard refusal codes are classified correctly", () => {
  const e = (code: string) => new LedgerCallError("refused", { code });
  it("CG003 (held for manual review) is UNKNOWN: claims are kept and nothing is retried", () => { expect(classifyThrownMoneyError(e("CG003"))).toBe("unknown"); });
  it("CG001 / CG002 / CG004 are definitive database answers; the ledger then decides (CG004 means entries exist -> succeeded)", () => {
    for (const c of ["CG001", "CG002", "CG004"]) expect(classifyThrownMoneyError(e(c))).toBe("definitive");
  });
});
