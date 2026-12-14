import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// WS5 (FG-12, FG-24, FG-11): what runSanctionsScreening does with a MATCH, over fake tables, with the provider stood in by a fast fake. The REAL lib/sanctionsScreening.ts. SIMULATED: no database, no provider, no delivery.
// Pins: one match records exactly one flag, one case and one STR draft; a recording failure is paged and never silent; sensitive evidence (the customer's name, the matched name, the list) never reaches an operations page or an ordinary log line.
// The duplicate-case defect found in W30 was corrected in W32 (founder-approved); its tests are in sanctions-duplicate-case-prevention.isolated.test.ts.
const h = vi.hoisted(() => ({ flags: [] as unknown[], cases: [] as unknown[], strs: 0, pages: [] as { event: string; payload: { jobName: string; errors: string[] } }[], caseError: false, flagError: false, checks: [] as unknown[] }));
vi.mock("../../src/lib/supabase", () => {
  const from = (t: string) => {
    let rows: unknown = null; let isInsert = false;
    const q: Record<string, any> = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => Promise.resolve(isInsert ? { data: null, error: t === "fraud_flags" && h.flagError ? { message: "flag write failed" } : t === "sanctions_checks" ? null : null } : { data: rows, error: null }).then(res);
      if (m === "insert") return (row: unknown) => { isInsert = true; if (t === "fraud_flags" && !h.flagError) h.flags.push(row); if (t === "aml_cases" && !h.caseError) h.cases.push(row); if (t === "sanctions_checks") h.checks.push(row); return q; };
      if (m === "single" || m === "maybeSingle") return async () => (t === "aml_cases" ? (h.caseError ? { data: null, error: { message: "case write failed" } } : { data: { id: `case-${h.cases.length}` }, error: null }) : { data: null, error: null });
      return () => q;
    } }); return q;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/sanctions", async (orig) => ({ ...(await orig<typeof import("../../src/lib/sanctions")>()), getSanctionsProvider: () => ({ screenIndividual: async () => ({ success: true, mode: "mock", result: "match", riskLevel: "critical", matches: [{ listName: "MOCK-WATCHLIST", matchedName: "SECRET MATCHED NAME", matchScore: 97 }], providerReference: "REF-1" }) }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined, generateStr: async () => { h.strs += 1; } }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (event: string, payload: { jobName: string; errors: string[] }) => { h.pages.push({ event, payload }); return { reachedAnyone: true }; } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/fraud", () => ({ recomputeRiskProfile: async () => undefined }));
import { runSanctionsScreening, resetSanctionsPagingForTests } from "../../src/lib/sanctionsScreening";

let logged: string[] = [];
beforeEach(() => { h.flags = []; h.cases = []; h.strs = 0; h.pages = []; h.caseError = false; h.flagError = false; h.checks = []; logged = []; resetSanctionsPagingForTests(); vi.spyOn(console, "error").mockImplementation((...a) => { logged.push(a.map(x => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); }); vi.spyOn(console, "warn").mockImplementation((...a) => { logged.push(a.map(String).join(" ")); }); });
afterEach(() => { vi.restoreAllMocks(); });
const flush = () => new Promise(r => setTimeout(r, 30));

describe("one match", () => {
  it("is recorded exactly once: one screening row, one fraud flag, one AML case, one STR draft; the customer is held (not cleared)", async () => {
    const o = await runSanctionsScreening("u1", "Ada Obi"); await flush(); expect(o).toMatchObject({ cleared: false, outcome: "match" }); expect(h.checks).toHaveLength(1); expect(h.flags).toHaveLength(1); expect(h.cases).toHaveLength(1); expect(h.strs).toBe(1);
    expect(h.flags[0]).toMatchObject({ flag_type: "sanctions_match", status: "open", severity: 4 }); expect(h.cases[0]).toMatchObject({ case_status: "open", priority: 4 });
  });
  it("a recording failure is paged (identifiers only) and never silent; the customer is still held; nothing sensitive reaches the page or any log line", async () => {
    h.caseError = true; const o = await runSanctionsScreening("u1", "Ada Obi"); await flush(); expect(o.cleared).toBe(false); expect(h.strs).toBe(0);
    expect(h.pages).toHaveLength(1); expect(h.pages[0].payload).toEqual({ jobName: "sanctions:match_NOT_fully_recorded", errors: ["customer u1"] });
    for (const text of [JSON.stringify(h.pages), ...logged]) for (const secret of ["Ada Obi", "SECRET MATCHED NAME", "MOCK-WATCHLIST", "97%"]) expect(text, secret).not.toContain(secret);
  });
  it("a flag-write failure alone is also paged; the case and STR are still created", async () => {
    h.flagError = true; await runSanctionsScreening("u1", "Ada Obi"); await flush(); expect(h.pages).toHaveLength(1); expect(h.cases).toHaveLength(1); expect(h.strs).toBe(1);
  });
});
