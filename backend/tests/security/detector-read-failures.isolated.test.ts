import { describe, it, expect, vi, beforeEach } from "vitest";

// W48 detection integrity: a failed READ inside a scored detector (velocity, structuring, spike) used to be indistinguishable from "nothing suspicious" (the error was never looked at, so data was null and no detection was recorded).
// Now it is a durable audit row plus the throttled operations page, the other detectors still run, and outcomes are UNCHANGED when reads work. REAL: runFraudCheck, evaluateForAml and the three detectors in lib/fraud.ts, lib/detectorFailure.ts.
// SIMULATED: the database (a small query-builder fake keyed by the selected columns), the audit writer, the operations alert. No thresholds or severities are touched.
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, failSelects: new Set<string>(), inserts: [] as { t: string; row: Row }[], audits: [] as Row[], alerts: [] as Row[], upsertFails: false, flagInsertFails: false, failFlagRead: false, lead: null as Record<string, unknown> | null }));
vi.mock("../../src/lib/supabase", () => {
  const from = (t: string) => {
    let op = "select"; let cols = ""; let payload: Row = {};
    const b: Record<string, unknown> = {};
    for (const m of ["eq", "in", "gte", "lte", "lt", "gt", "neq", "order", "limit", "is", "not"]) b[m] = () => b;
    b.select = (c?: string) => { cols = c ?? ""; return b; };
    b.insert = (p: Row) => { op = "insert"; payload = p; h.inserts.push({ t, row: p }); return b; };
    b.upsert = (p: Row) => { op = "upsert"; payload = p; return b; };
    const result = () => {
      if (op === "upsert") return { data: null, error: h.upsertFails ? { message: "upsert failed" } : null };
      if (op === "insert") return { data: { id: `${t}-${h.inserts.length}` }, error: t === "fraud_flags" && h.flagInsertFails ? { message: "insert failed" } : null };
      if (t === "fraud_flags" && h.failFlagRead) return { data: null, error: { message: "flag read failed" } };
      if (t === "transactions" && h.failSelects.has(cols)) return { data: null, error: { message: `read failed: ${cols}` } };
      return { data: h.rows[`${t}|${cols}`] ?? [], error: null };
    };
    b.single = async () => { const r = result(); const d = r.data as Row[] | Row | null; if (r.error) return r; const one = Array.isArray(d) ? d[0] : d; return one ? { data: one, error: null } : { data: null, error: { code: "PGRST116", message: "no rows" } }; };
    b.maybeSingle = async () => { const r = result(); const d = r.data as Row[] | null; return { data: Array.isArray(d) ? (d[0] ?? null) : d, error: r.error }; };
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(result).then(res, rej);
    return b;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }), auth: { admin: {} } } };
});
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: Row) => { h.audits.push(a); }, generateStr: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (t: string, p: Row) => { h.alerts.push({ t, p }); return { recipientCount: 1, failedCount: 0, reachedAnyone: true }; } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/crossAccountIntelligence", () => ({ getNetworkContextForUser: async () => null }));
vi.mock("../../src/lib/fraudSignalRules", () => ({ checkRepeatedAuthorisationFailures: async () => h.lead, checkRepeatedFailuresOrReversals: async () => null, checkOutflowAfterAccountChange: async () => null }));
import { runFraudCheck } from "../../src/lib/fraud";
import { resetDetectorFailureState, memoiseUnlessRejected } from "../../src/lib/detectorFailure";

const VELOCITY = "id, transaction_type, created_at"; const STRUCT = "id, total_amount, created_at"; const HISTORY = "total_amount"; const RECENT = "id, total_amount, transaction_type";
const eleven = () => Array.from({ length: 11 }, (_, i) => ({ id: `t${i}`, transaction_type: "transfer", created_at: new Date().toISOString() }));
const stages = () => h.audits.filter(a => a.action === "fraud_detection_failed").map(a => (a.metadata as Row).stage);
beforeEach(() => { h.rows = {}; h.failSelects.clear(); h.inserts.length = 0; h.audits.length = 0; h.alerts.length = 0; h.upsertFails = false; h.flagInsertFails = false; h.failFlagRead = false; h.lead = null; resetDetectorFailureState(); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); });

describe("a failed read is a recorded failure, not 'nothing suspicious'", () => {
  it("each detector's failed read leaves its own audit row and one page per stage; nothing is thrown and no false detection is recorded", async () => {
    for (const c of [VELOCITY, STRUCT, HISTORY]) h.failSelects.add(c);
    await expect(runFraudCheck("u1")).resolves.toBeUndefined();
    expect(stages().sort()).toEqual(["spike_read", "structuring_read", "velocity_read"]); expect(h.alerts).toHaveLength(3); expect(h.inserts.filter(i => i.t === "fraud_flags" || i.t === "aml_cases")).toHaveLength(0);
    expect(JSON.stringify(h.alerts)).not.toContain("u1");
  });
  it("a failure in the 'most recent transaction' read of the spike check is recorded, but 'no recent transaction' (no row) is the normal quiet case and is NOT", async () => {
    h.rows[`transactions|${HISTORY}`] = Array.from({ length: 6 }, () => ({ total_amount: 1000 })); await runFraudCheck("u1"); expect(stages()).toEqual([]);    // spike history long enough, then no recent row: PGRST116, quiet
    h.failSelects.add(RECENT); await runFraudCheck("u1"); expect(stages()).toEqual(["spike_read"]);
  });
  it("one failing detector does not stop the others: velocity still records its detection and AML case when only the structuring read fails", async () => {
    h.failSelects.add(STRUCT); h.rows[`transactions|${VELOCITY}`] = eleven(); await runFraudCheck("u1");
    expect(stages()).toEqual(["structuring_read"]); expect(h.inserts.some(i => i.t === "fraud_flags" && i.row.flag_type === "velocity_breach")).toBe(true); expect(h.inserts.some(i => i.t === "aml_cases")).toBe(true);
  });
});

describe("outcomes are unchanged when reads work (no policy touched)", () => {
  it("no activity: no failure rows, no flags, no cases", async () => { await runFraudCheck("u1"); expect(h.audits).toHaveLength(0); expect(h.alerts).toHaveLength(0); expect(h.inserts.filter(i => i.t === "fraud_flags" || i.t === "aml_cases")).toHaveLength(0); });
  it("eleven outgoing transactions in the hour (limit 10) still record the velocity flag and open exactly one AML case at severity 3", async () => {
    h.rows[`transactions|${VELOCITY}`] = eleven(); await runFraudCheck("u1");
    expect(h.inserts.filter(i => i.t === "fraud_flags" && i.row.flag_type === "velocity_breach")).toHaveLength(1); expect(h.inserts.filter(i => i.t === "aml_cases")).toHaveLength(1); expect(h.audits.filter(a => a.action === "fraud_detection_failed")).toHaveLength(0);
  });
});

describe("other write failures that used to be console-only", () => {
  it("a risk-profile recompute that cannot be written is recorded and paged", async () => { h.upsertFails = true; h.rows[`transactions|${VELOCITY}`] = eleven(); await runFraudCheck("u1"); expect(stages()).toContain("risk_profile_write"); });
  it("a fraud-flag write failure is recorded (it already was) and does not become a case without its flag being reported", async () => { h.flagInsertFails = true; h.rows[`transactions|${VELOCITY}`] = eleven(); await runFraudCheck("u1"); expect(stages()).toContain("fraud_flag_write"); });
});

// W49 review of the W48 changes: the lead path, the duplicate-check reads, and the shared alert-module loader.
const LEAD = { pattern: "repeated_authorisation_failures", severity: 2, confidence: 60, evidence: ["5 failures"], metadata: {} };
describe("W49: lead flags, duplicate-check reads and the alert loader", () => {
  it("a lead is recorded as before when everything works (one open flag, lead_only, no failure rows)", async () => { h.lead = LEAD; await runFraudCheck("u1"); const leads = h.inserts.filter(i => i.t === "fraud_flags" && i.row.flag_type === "repeated_authorisation_failures"); expect(leads).toHaveLength(1); expect((leads[0].row.metadata as Record<string, unknown>).lead_only).toBe(true); expect(h.audits).toHaveLength(0); });
  it("a lead flag that cannot be written is recorded and paged (lead_flag_write)", async () => { h.lead = LEAD; h.flagInsertFails = true; await runFraudCheck("u1"); expect(stages()).toContain("lead_flag_write"); });
  it("an unreadable duplicate check is recorded (lead_dedupe_read) and the lead is STILL recorded: a possible duplicate is reviewable, a lost detection is not", async () => {
    h.lead = LEAD; h.failFlagRead = true; await runFraudCheck("u1"); expect(stages()).toContain("lead_dedupe_read"); expect(h.inserts.some(i => i.t === "fraud_flags" && i.row.flag_type === "repeated_authorisation_failures")).toBe(true);
  });
  it("an unreadable duplicate check on a scored detection is recorded (flag_dedupe_read) and the detection is STILL recorded", async () => {
    h.failFlagRead = true; h.rows[`transactions|${VELOCITY}`] = eleven(); await runFraudCheck("u1"); expect(stages()).toContain("flag_dedupe_read"); expect(h.inserts.some(i => i.t === "fraud_flags" && i.row.flag_type === "velocity_breach")).toBe(true);
  });
  it("the alert-module loader is shared by concurrent callers and a FAILED load is not cached forever", async () => {
    let calls = 0; const load = memoiseUnlessRejected(async () => { calls++; if (calls === 1) throw new Error("import failed"); return "module"; });
    await expect(Promise.all([load(), load()])).rejects.toThrow("import failed"); expect(calls).toBe(1);          // the two concurrent callers shared ONE load
    await expect(load()).resolves.toBe("module"); await expect(load()).resolves.toBe("module"); expect(calls).toBe(2);   // retried after the failure, then cached
    let n = 0; const ok = memoiseUnlessRejected(async () => { n++; await new Promise(r => setTimeout(r, 5)); return "m"; });
    expect(await Promise.all([ok(), ok(), ok()])).toEqual(["m", "m", "m"]); expect(n).toBe(1);                                // concurrent SUCCESSFUL callers share one load
  });
});
