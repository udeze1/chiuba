import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-25 INTERIM SCOPE (founder-approved 10 December 2026): cancelling a never-debited held utility payment now (1) writes an ATTEMPTED audit record BEFORE the claim and a COMPLETED record AFTER it, (2) tells the customer with the existing
// `utility_failed` event (canonical MM-27), (3) reports any failure after the claim as a WARNING (never a false failure), (4) offers an idempotent re-send and (5) a read-only list of cancelled holds with no notice. NOT atomic; the
// duplicate-notice race and the time-of-check gap are documented in lib/heldUtilityCancellation.ts and are NOT closed here (they need a migration). The REAL lib/heldUtilityCancellation.ts; SIMULATED: the database, audit, events, outcomes.
const h = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>, failTable: "", audits: [] as any[], emitted: [] as any[], auditFail: "" as string, emitMode: "ok" as "ok" | "null" | "throw", outcomeFails: false, bookkeeping: [] as any[],
}));
vi.mock("../../src/lib/supabase", () => {
  const val = (row: any, col: string) => (col.includes("->>") ? String(row[col.split("->>")[0]]?.[col.split("->>")[1]]) : row[col]);
  const from = (t: string) => {
    const filters: ((r: any) => boolean)[] = []; let patch: any = null;
    const result = () => {
      if (h.failTable === t) return { data: null, error: { message: "down" } };
      const found = (h.tables[t] ?? []).filter(r => filters.every(f => f(r)));
      if (patch) found.forEach(r => Object.assign(r, patch));
      return { data: found, error: null };
    };
    const q: any = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
      if (m === "maybeSingle") return async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; };
      if (m === "eq") return (c: string, v: unknown) => { filters.push(r => val(r, c) === v); return q; };
      if (m === "in") return (c: string, v: unknown[]) => { filters.push(r => v.includes(val(r, c))); return q; };
      if (m === "contains") return (c: string, v: Record<string, unknown>) => { filters.push(r => Object.entries(v).every(([k, x]) => r[c]?.[k] === x)); return q; };
      if (m === "update") return (row: any) => { patch = row; return q; };
      return () => q;
    } });
    return q;
  };
  return { supabase: { from } };
});
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: any) => { if (h.auditFail === a.action) throw new Error("audit down"); h.audits.push({ ...a, statusAtWrite: h.tables.transactions?.[0]?.status }); } }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => { if (h.outcomeFails) throw new Error("outcome down"); } }));
vi.mock("../../src/lib/bookkeeping", () => ({ reportBookkeepingFailure: (f: any) => { h.bookkeeping.push(f); } }));
vi.mock("../../src/lib/events", () => ({
  emitEvent: async (e: any) => {
    if (h.emitMode === "throw") throw new Error("events down");
    if (h.emitMode === "null") return { id: null };
    const existing = (h.tables.events ??= []).find(r => r.transaction_id === e.transactionId && r.event_type === e.eventType);   // the real guard: same transaction and event type returns the existing row
    if (existing) return existing;
    const row = { id: "ev" + (h.tables.events.length + 1), event_type: e.eventType, transaction_id: e.transactionId, aggregate_id: e.aggregateId, payload: e.payload, amount: e.amount }; h.tables.events.push(row); h.emitted.push(e); return row;
  },
}));
import { cancelHeldUtilityPayment, resendCancellationNotice, listCancelledHoldsWithoutNotice } from "../../src/lib/heldUtilityCancellation";

const held = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => { h.tables.transactions = [{ id: "t", status: "pending", transaction_type: "bill", total_amount: 100, initiated_by: "cust", metadata: { requiresManualReview: true, manualReviewReason: "large amount", ...meta }, ...over }]; };
const row = () => h.tables.transactions[0];
const cancel = () => cancelHeldUtilityPayment("t", "staff", "cannot be released");
beforeEach(() => { h.tables = { events: [], ledger_entries: [], transaction_attempts: [] }; h.failTable = ""; h.audits = []; h.emitted = []; h.auditFail = ""; h.emitMode = "ok"; h.outcomeFails = false; h.bookkeeping = []; });

describe("cancellation, the approved interim pattern", () => {
  it("writes the ATTEMPTED record before the claim and the COMPLETED record after it, tells the customer once, and reports no warnings", async () => {
    held(); h.tables.events.push({ id: "e0", event_type: "utility_manual_review_required", transaction_id: "t", payload: { biller_name: "DSTV" } });
    const r = await cancel();
    expect(r).toEqual({ customerNotified: true, warnings: [] }); expect(row().status).toBe("failed"); expect(row().metadata).toMatchObject({ cancelledBy: "staff", cancellationBasis: "held_never_debited" });
    expect(h.audits.map(a => a.action)).toEqual(["utility_hold_cancellation_attempted", "utility_hold_cancelled"]);
    expect(h.audits[0].statusAtWrite).toBe("pending");            // the attempt was recorded while the payment was still held
    expect(h.audits[1].statusAtWrite).toBe("failed");             // the completion after the claim
    expect(h.audits[0].metadata.attemptRef).toBe(h.audits[1].metadata.attemptRef);
    expect(h.emitted).toHaveLength(1); expect(h.emitted[0]).toMatchObject({ eventType: "utility_failed", aggregateId: "cust", transactionId: "t", amount: 100 }); expect(h.emitted[0].payload).toMatchObject({ biller_name: "DSTV", reason: "held_never_debited" });
  });
  it("falls back to a neutral biller name when none is recorded", async () => { held(); await cancel(); expect(h.emitted[0].payload.biller_name).toBe("your biller"); });
  it("if the ATTEMPT cannot be recorded, nothing is cancelled and no notice is sent (no state change without a trace)", async () => {
    held(); h.auditFail = "utility_hold_cancellation_attempted"; await expect(cancel()).rejects.toThrow(/could not be recorded, so nothing was changed/);
    expect(row().status).toBe("pending"); expect(row().metadata.requiresManualReview).toBe(true); expect(h.emitted).toEqual([]);
  });
  it("a LOST claim (already resolved) changes nothing, leaves the attempt on record with a note that it was not applied, and sends no notice", async () => {
    held({ status: "success" }); await expect(cancel()).rejects.toThrow(/not a held utility payment/); expect(h.audits).toEqual([]);          // refused before any attempt
    held(); const before = structuredClone(row()); const claimLoses = h.tables.transactions; claimLoses[0].status = "pending";
    // the race: the row stops matching between the check and the claim
    const realFilter = claimLoses[0]; Object.defineProperty(realFilter, "metadata", { get: (() => { let n = 0; return () => (n++ < 1 ? before.metadata : { requiresManualReview: false }); })(), configurable: true });
    await expect(cancel()).rejects.toThrow(/already resolved/); expect(h.audits.map(a => a.action)).toEqual(["utility_hold_cancellation_attempted", "utility_hold_cancellation_not_applied"]); expect(h.emitted).toEqual([]);
  });
  it("a failure of the COMPLETED audit record AFTER the claim is a warning, not a false failure: the cancellation stands, the failure is reported for reconciliation, the customer is still told", async () => {
    held(); h.auditFail = "utility_hold_cancelled"; const r = await cancel();
    expect(row().status).toBe("failed"); expect(r.warnings).toEqual(["completion_audit_failed"]); expect(r.customerNotified).toBe(true); expect(h.bookkeeping).toHaveLength(1); expect(h.bookkeeping[0]).toMatchObject({ operation: "utility_hold_cancellation.completed_audit", next: "needs_reconciliation", moneyMoved: false, transactionId: "t" });
  });
  it("a failed outcome record is a warning too", async () => { held(); h.outcomeFails = true; const r = await cancel(); expect(row().status).toBe("failed"); expect(r.warnings).toEqual(["outcome_record_failed"]); expect(r.customerNotified).toBe(true); });
  it.each(["null", "throw"] as const)("a customer notice that cannot be recorded (%s) is a warning: the cancellation stands and customerNotified is false", async (mode) => {
    held(); h.emitMode = mode; const r = await cancel(); expect(row().status).toBe("failed"); expect(r.customerNotified).toBe(false); expect(r.warnings).toEqual(["customer_not_notified"]);
  });
  it("a second cancellation of the same payment is refused and sends no second notice (single winner)", async () => { held(); await cancel(); await expect(cancel()).rejects.toThrow(/not a held utility payment/); expect(h.emitted).toHaveLength(1); });
  it.each([["a withdrawal", { transaction_type: "withdrawal" }, {}], ["money state unknown", {}, { manualReviewReason: "debit_state_unknown" }], ["reversal failed", {}, { manualReviewReason: "reversal_failed_after_provider_failure" }]])("still refuses %s, with no attempt record and no notice", async (_n, over, meta) => {
    held(over as any, meta as any); await expect(cancel()).rejects.toThrow(/Nothing was changed/); expect(row().status).toBe("pending"); expect(h.audits).toEqual([]); expect(h.emitted).toEqual([]);
  });
  it.each(["ledger_entries", "transaction_attempts"])("still refuses when %s exist or cannot be read, before any attempt record", async (t) => {
    held(); h.tables[t] = [{ id: "x", transaction_id: "t" }]; await expect(cancel()).rejects.toThrow(); h.tables[t] = []; h.failTable = t; await expect(cancel()).rejects.toThrow(); expect(row().status).toBe("pending"); expect(h.audits).toEqual([]);
  });
});

describe("re-send and reconciliation", () => {
  const cancelled = (id = "t") => ({ id, status: "failed", transaction_type: "bill", total_amount: 100, initiated_by: "cust", metadata: { cancellationBasis: "held_never_debited", cancelledAt: "2026-12-10T00:00:00Z" } });
  it("re-sends a notice that was never recorded", async () => { h.tables.transactions = [cancelled()]; const r = await resendCancellationNotice("t", "staff"); expect(r).toEqual({ customerNotified: true, alreadyNotified: false }); expect(h.emitted).toHaveLength(1); expect(h.audits.map(a => a.action)).toEqual(["utility_hold_cancellation_notice_resent"]); });
  it("does NOT duplicate a notice that already exists (the existing row is returned)", async () => {
    h.tables.transactions = [cancelled()]; h.tables.events.push({ id: "old", event_type: "utility_failed", transaction_id: "t" }); const r = await resendCancellationNotice("t", "staff"); expect(r.alreadyNotified).toBe(true); expect(h.emitted).toHaveLength(0); expect(h.tables.events.filter(e => e.event_type === "utility_failed")).toHaveLength(1);
  });
  it.each([["not cancelled", { status: "pending", metadata: { requiresManualReview: true } }], ["cancelled for another reason", { metadata: { cancellationBasis: "other" } }], ["not a utility payment", { transaction_type: "withdrawal" }]])("refuses a payment that is %s", async (_n, over) => {
    h.tables.transactions = [{ ...cancelled(), ...over }]; await expect(resendCancellationNotice("t", "staff")).rejects.toThrow(/Nothing was sent/); expect(h.emitted).toEqual([]);
  });
  it("an unrecordable notice makes the re-send fail loudly (never a false success)", async () => { h.tables.transactions = [cancelled()]; h.emitMode = "null"; await expect(resendCancellationNotice("t", "staff")).rejects.toThrow(/could not be recorded/); });
  it("an unreadable event log refuses the re-send (cannot tell whether a notice exists)", async () => { h.tables.transactions = [cancelled()]; h.failTable = "events"; await expect(resendCancellationNotice("t", "staff")).rejects.toThrow(/Nothing was sent/); });
  it("RECONCILIATION lists only cancelled never-debited holds with no notice", async () => {
    h.tables.transactions = [cancelled("a"), cancelled("b"), { ...cancelled("c"), metadata: { requiresManualReview: false } }, { ...cancelled("d"), status: "pending" }];
    h.tables.events.push({ id: "n", event_type: "utility_failed", transaction_id: "a" });
    expect((await listCancelledHoldsWithoutNotice()).map(r => r.transactionId)).toEqual(["b"]);
  });
  it("reconciliation fails loudly when a read fails (never an empty list that looks clean)", async () => {
    h.tables.transactions = [cancelled("a")]; h.failTable = "events"; await expect(listCancelledHoldsWithoutNotice()).rejects.toThrow(); h.failTable = "transactions"; await expect(listCancelledHoldsWithoutNotice()).rejects.toThrow();
  });
});

describe("wiring (source analysis)", () => {
  const admin = fs.readFileSync(path.join(__dirname, "../../src/routes/admin.ts"), "utf8");
  it("the three routes exist, each behind the release_withdrawal permission, and the cancel route returns the warnings", () => {
    for (const r of ['router.post("/utility-holds/:transactionId/cancel"', 'router.post("/utility-holds/:transactionId/resend-notice"', 'router.get("/utility-holds/unnotified-cancellations"']) {
      const at = admin.indexOf(r); expect(at).toBeGreaterThan(0); expect(admin.slice(at, at + 260)).toMatch(/hasPermission\(req\.adminRole, "release_withdrawal"\)/);
    }
    expect(admin).toMatch(/customerNotified: result\.customerNotified, warnings: result\.warnings/);
  });
  it("the notice reuses the EXISTING utility_failed event mapped to MM-27 (no registry or template change), whose copy says nothing left the wallet", () => {
    const m = fs.readFileSync(path.join(__dirname, "../../src/lib/notificationEventMapping.ts"), "utf8"); expect(m).toMatch(/case "utility_failed":[^\n]*\n\s*return \{[^}]*canonicalEventId: "MM-27"/);
    expect(fs.readFileSync(path.join(__dirname, "../../src/lib/notificationTemplates.ts"), "utf8")).toMatch(/"MM-27": \{ copy: "[^"]*Nothing left your wallet/);
  });
  it.todo("NOT closed here: atomic claim-and-audit (needs a migration); the unique-constraint question on events; the D-05c 24-hour self-cancel job; a separate cancel permission");
});
