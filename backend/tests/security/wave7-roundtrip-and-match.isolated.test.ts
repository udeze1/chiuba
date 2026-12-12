import { describe, it, expect, vi, beforeEach } from "vitest";

// FG-02 (round trip) and sticky sanctions matches. The REAL fraud library; SIMULATED: the database (filters are really applied), notifications.
const h = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, fail: "" as string }));
vi.mock("../../src/lib/supabase", () => {
  const val = (row: any, col: string) => (col.includes("->>") ? row[col.split("->>")[0]]?.[col.split("->>")[1]] : row[col]);
  const from = (t: string) => {
    const filters: ((r: any) => boolean)[] = []; let limit = Infinity; let write: { kind: string; row: any } | null = null;
    const rows = () => (h.tables[t] ??= []);
    const result = () => {
      if (h.fail === t) return { data: null, error: { message: "down" } };
      if (write) { if (write.kind === "insert") rows().push(write.row); if (write.kind === "upsert") h.tables[t] = [write.row]; return { data: null, error: null }; }
      return { data: rows().filter(r => filters.every(f => f(r))).slice(0, limit), error: null };
    };
    const q: any = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
      if (m === "maybeSingle" || m === "single") return async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; };
      if (m === "eq") return (c: string, v: unknown) => { filters.push(r => val(r, c) === v); return q; };
      if (m === "gte") return (c: string, v: string) => { filters.push(r => val(r, c) === undefined || val(r, c) >= v); return q; };
      if (m === "limit") return (n: number) => { limit = n; return q; };
      if (m === "insert" || m === "upsert" || m === "update") return (row: any) => { write = { kind: m, row }; return q; };
      return () => q;
    } });
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined, generateStr: async () => undefined }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/crossAccountIntelligence", () => ({ getNetworkContextForUser: async () => null }));
vi.mock("../../src/lib/fraudSignalRules", () => ({ checkRepeatedAuthorisationFailures: async () => null, checkRepeatedFailuresOrReversals: async () => null, checkOutflowAfterAccountChange: async () => null }));
import { triggerFraudCheck, recomputeRiskProfile, hasRecordedSanctionsMatch } from "../../src/lib/fraud";

let n = 0;
const tx = (user: string, from: string, to: string, amount = 5_000, over: Record<string, unknown> = {}) =>
  (h.tables.transactions ??= []).push({ id: "t" + ++n, initiated_by: user, status: "success", transaction_type: "transfer", total_amount: amount, created_at: new Date().toISOString(), metadata: { sender_account_id: from, recipient_account_id: to }, ...over });
const check = async (user = "ada") => { await triggerFraudCheck(user); await new Promise(r => setTimeout(r, 30)); return (h.tables.fraud_flags ?? []).filter(f => f.flag_type === "round_trip_detected"); };
beforeEach(() => { h.tables = {}; h.fail = ""; });

describe("what counts as money coming back", () => {
  it("money genuinely returned by the person paid is flagged", async () => { tx("ada", "A", "B"); tx("bola", "B", "A"); expect(await check()).toHaveLength(1); });
  it("money passed on to a third person is NOT", async () => { tx("ada", "A", "B"); tx("bola", "B", "C"); expect(await check()).toHaveLength(0); });
  it("money from someone Ada never paid is NOT a return", async () => { tx("ada", "A", "B"); tx("chi", "C", "A"); expect(await check()).toHaveLength(0); });
  it("a chain back through a third person is NOT (not part of the existing rule)", async () => { tx("ada", "A", "B"); tx("bola", "B", "C"); tx("chi", "C", "A"); expect(await check()).toHaveLength(0); });
  it("a partial return counts, and both amounts are recorded", async () => {
    tx("ada", "A", "B", 50_000); tx("bola", "B", "A", 100);
    expect((await check())[0].metadata).toMatchObject({ sent_total: 50_000, returned_total: 100 });
  });
  it("several sends and returns: one flag, all totalled", async () => {
    tx("ada", "A", "B", 1_000); tx("ada", "A", "D", 2_000); tx("bola", "B", "A", 300); tx("bola", "B", "A", 200); tx("dayo", "D", "A", 2_000);
    const f = await check(); expect(f).toHaveLength(1); expect(f[0].metadata).toMatchObject({ unique_counterparties: 2, returned_total: 2_500, sent_total: 3_000 });
    expect(await check()).toHaveLength(1);                                        // checked again: still one open flag
  });
});
describe("reversals and incomplete records", () => {
  it.each([["reversed", { status: "reversed" }], ["failed", { status: "failed" }], ["still pending", { status: "pending" }], ["a reversal entry", { transaction_type: "reversal" }], ["outside the window", { created_at: "2000-01-01T00:00:00.000Z" }]])("a return that is %s does not count", async (_n, over) => {
    tx("ada", "A", "B"); tx("bola", "B", "A", 5_000, over); expect(await check()).toHaveLength(0);
  });
  it("a record with no account details is ignored, not guessed", async () => { tx("ada", "A", "B"); tx("bola", "B", "A", 5_000, { metadata: {} }); expect(await check()).toHaveLength(0); });
  it("unreadable transactions create no flag", async () => { tx("ada", "A", "B"); tx("bola", "B", "A"); h.fail = "transactions"; expect(await check()).toHaveLength(0); });
});
describe("a check that could not be done is shown, not passed as clean", () => {
  const incomplete = () => (h.tables.fraud_flags ?? []).filter(f => f.flag_type === "round_trip_check_incomplete");
  it("unreadable transactions raise a review lead", async () => { tx("ada", "A", "B"); h.fail = "transactions"; await check(); expect(incomplete()).toHaveLength(1); });
  it("a sent transfer without account details raises it", async () => { tx("ada", "A", "B", 5_000, { metadata: {} }); await check(); expect(incomplete()).toHaveLength(1); });
  it("complete records raise none", async () => { tx("ada", "A", "B"); await check(); expect(incomplete()).toHaveLength(0); });
});
describe("it informs, it does not restrict", () => {
  it("no risk signal, no AML case, no risk profile change", async () => {
    tx("ada", "A", "B"); tx("bola", "B", "A"); await check();
    expect(h.tables.risk_signals ?? []).toHaveLength(0); expect(h.tables.aml_cases ?? []).toHaveLength(0); expect(h.tables.risk_profiles ?? []).toHaveLength(0);
  });
});
describe("a sanctions match does not disappear by recalculation", () => {
  const state = () => h.tables.risk_profiles?.[0]?.risk_state;
  it("a later 'no match' keeps the restriction", async () => {
    h.tables.sanctions_checks = [{ user_id: "ada", result: "match" }, { user_id: "ada", result: "no_match" }]; await recomputeRiskProfile("ada"); expect(state()).toBe("restricted");
  });
  it("a match whose screening record was lost is still held by its flag, even one marked resolved", async () => {
    h.tables.fraud_flags = [{ id: "f", user_id: "ada", flag_type: "sanctions_match", status: "resolved" }]; await recomputeRiskProfile("ada"); expect(state()).toBe("restricted");
  });
  it("no match on record: not restricted", async () => { h.tables.sanctions_checks = [{ user_id: "ada", result: "no_match" }]; await recomputeRiskProfile("ada"); expect(state()).not.toBe("restricted"); });
  it("unreadable is unknown, never 'no'", async () => { h.fail = "sanctions_checks"; expect(await hasRecordedSanctionsMatch("ada")).toBeNull(); });
});
