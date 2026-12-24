import { describe, it, expect, vi, beforeEach } from "vitest";

// W43 detection integrity: the AML case that fraud detection opens, and the STR draft attached to it. REAL: evaluateForAml in lib/fraud.ts. SIMULATED: the database (a small fake), the audit writer, the STR writer, event ingestion.
// Pins: a repeat detection does not open a second undecided case or a second STR draft; a higher priority or different pattern set still opens its own; a decided case does not block a new one;
// a failing lookup never suppresses recording; the STR is attached to the case this call created, not to "the latest case". No threshold or escalation policy is exercised or changed.
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ cases: [] as Row[], flags: [] as Row[], audits: [] as Row[], strs: [] as Row[], lookupFails: false, insertReturnsNoId: false, insertUnique: false, n: 0 }));
vi.mock("../../src/lib/supabase", () => {
  const from = (t: string) => {
    let op = "select"; let payload: Row = {}; const f: ((r: Row) => boolean)[] = [];
    const rows = () => (t === "aml_cases" ? h.cases : h.flags);
    const b: Record<string, unknown> = {};
    b.select = () => b; b.insert = (p: Row) => { op = "insert"; payload = p; return b; };
    b.eq = (c: string, v: unknown) => { f.push(r => r[c] === v); return b; };
    b.in = (c: string, vs: unknown[]) => { f.push(r => vs.includes(r[c])); return b; };
    const run = () => {
      if (op === "insert") { if (h.insertUnique) return { data: null, error: { code: "23505", message: "duplicate key" } }; const row = { id: `case-${++h.n}`, created_at: new Date().toISOString(), ...payload }; rows().push(row); return { data: h.insertReturnsNoId ? null : { id: row.id }, error: null }; }
      if (h.lookupFails) throw new Error("db down");
      return { data: rows().filter(r => f.every(x => x(r))), error: null };
    };
    b.single = async () => run(); b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(run).then(res, rej);
    return b;
  };
  return { supabase: { from } };
});
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: Row) => { h.audits.push(a); }, generateStr: async (i: Row) => { h.strs.push(i); } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/crossAccountIntelligence", () => ({ getNetworkContextForUser: async () => null }));
vi.mock("../../src/lib/fraudSignalRules", () => ({ checkRepeatedAuthorisationFailures: async () => null, checkRepeatedFailuresOrReversals: async () => null, checkOutflowAfterAccountChange: async () => null }));
import { evaluateForAml } from "../../src/lib/fraud";

const det = (pattern: string, severity: 1 | 2 | 3 | 4) => ({ pattern, severity, confidence: 80, evidence: [`${pattern} evidence`], metadata: {} });
beforeEach(() => { h.cases.length = 0; h.flags.length = 0; h.audits.length = 0; h.strs.length = 0; h.lookupFails = false; h.insertReturnsNoId = false; h.insertUnique = false; h.n = 0; });
const settle = () => new Promise(r => setTimeout(r, 0));

describe("duplicate AML cases and STR drafts", () => {
  it("opens one case and one STR draft for a critical detection, attached to that case", async () => {
    await evaluateForAml("u1", [det("structuring_detected", 4)]); await settle();
    expect(h.cases).toHaveLength(1); expect(h.strs).toHaveLength(1); expect(h.strs[0].amlCaseId).toBe(h.cases[0].id);
  });
  it("a repeat of the same detection while the case is undecided opens nothing new and keeps the original evidence", async () => {
    await evaluateForAml("u1", [det("structuring_detected", 4)]); const original = JSON.stringify(h.cases[0]);
    await evaluateForAml("u1", [det("structuring_detected", 4)]); await settle();
    expect(h.cases).toHaveLength(1); expect(h.strs).toHaveLength(1); expect(JSON.stringify(h.cases[0])).toBe(original);
    expect(h.audits.map(a => a.action)).toContain("aml_case_duplicate_suppressed"); expect(h.audits.find(a => a.action === "aml_case_duplicate_suppressed")!.entityId).toBe(h.cases[0].id);
  });
  it("concurrent identical detections open exactly one case", async () => {
    await Promise.all([evaluateForAml("u1", [det("velocity_breach", 3)]), evaluateForAml("u1", [det("velocity_breach", 3)]), evaluateForAml("u1", [det("velocity_breach", 3)])]);
    expect(h.cases).toHaveLength(1);
  });
  it("the same patterns in a different order are the same match", async () => {
    await evaluateForAml("u1", [det("a", 3), det("b", 3)]); await evaluateForAml("u1", [det("b", 3), det("a", 3)]); expect(h.cases).toHaveLength(1);
  });
  it("a higher priority for the same patterns still opens its own case (and its STR); a lower or equal one does not", async () => {
    await evaluateForAml("u1", [det("velocity_breach", 3)]); await evaluateForAml("u1", [det("velocity_breach", 4)]); await settle();
    expect(h.cases).toHaveLength(2); expect(h.strs).toHaveLength(1); expect(h.strs[0].amlCaseId).toBe(h.cases[1].id);
    await evaluateForAml("u1", [det("velocity_breach", 3)]); expect(h.cases).toHaveLength(2);
  });
  it("a different pattern set, or a different customer, opens its own case", async () => {
    await evaluateForAml("u1", [det("velocity_breach", 3)]); await evaluateForAml("u1", [det("structuring_detected", 3)]); await evaluateForAml("u2", [det("velocity_breach", 3)]); expect(h.cases).toHaveLength(3);
  });
  it("a DECIDED case does not block a new one", async () => {
    await evaluateForAml("u1", [det("velocity_breach", 3)]); h.cases[0].case_status = "closed"; await evaluateForAml("u1", [det("velocity_breach", 3)]); expect(h.cases).toHaveLength(2);
  });
  it("a case someone else opened by hand (not auto-escalated) never suppresses a detection", async () => {
    h.cases.push({ id: "manual", user_id: "u1", case_status: "open", priority: 4, metadata: { patterns: "velocity_breach" } }); await evaluateForAml("u1", [det("velocity_breach", 3)]); expect(h.cases).toHaveLength(2);
  });
  it("a failing lookup never suppresses recording", async () => {
    h.lookupFails = true; await evaluateForAml("u1", [det("velocity_breach", 3)]); expect(h.cases).toHaveLength(1);
  });
  it("below the escalation severity nothing is opened (policy unchanged)", async () => {
    await evaluateForAml("u1", [det("minor", 2)]); expect(h.cases).toHaveLength(0);
  });
});

describe("database uniqueness (the proposed uq_aml_cases_auto_undecided_key)", () => {
  it("the case carries the source and the application-computed key (sorted patterns plus priority) the index would use", async () => {
    await evaluateForAml("u1", [det("b", 4), det("a", 3)]); expect(h.cases[0].metadata).toMatchObject({ source: "fraud_detection", amlKey: "a,b|p4", auto_escalated: true });
  });
  it("a unique violation from another server is 'already recorded': no STR draft, no second case, audited, nothing thrown", async () => {
    h.insertUnique = true; await evaluateForAml("u1", [det("structuring_detected", 4)]); await settle();
    expect(h.cases).toHaveLength(0); expect(h.strs).toHaveLength(0); expect(h.audits.find(a => a.action === "aml_case_duplicate_suppressed")!.metadata).toMatchObject({ viaDatabaseUniqueness: true });
  });
});

describe("STR attribution", () => {
  it("is attached to the case this call created even when a newer case for the same customer exists", async () => {
    h.cases.push({ id: "other-newer", user_id: "u1", case_status: "open", priority: 4, created_at: "2999-01-01T00:00:00Z", metadata: { source: "sanctions_screening" } });
    await evaluateForAml("u1", [det("structuring_detected", 4)]); await settle();
    expect(h.strs).toHaveLength(1); expect(h.strs[0].amlCaseId).not.toBe("other-newer"); expect(h.strs[0].amlCaseId).toBe(h.cases.find(c => c.id !== "other-newer")!.id);
  });
  it("if the new case's id cannot be read back, no STR is attached to a different case and the failure is recorded", async () => {
    h.insertReturnsNoId = true; await evaluateForAml("u1", [det("structuring_detected", 4)]); await settle();
    expect(h.strs).toHaveLength(0); expect(h.audits.some(a => a.action === "str_generation_failed")).toBe(true);
  });
});
