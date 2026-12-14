import { describe, it, expect, vi, beforeEach } from "vitest";

// FG-12 (founder decision, 8 December 2026): a failed or incomplete screening read is never a clean result. Screening reach is deliberately UNCHANGED (no more customers are screened) until matches can
// be reviewed and released. SIMULATED: the database and the screening provider. No provider call, no hosted database.
const h = vi.hoisted(() => ({
  customers: [] as { user_id: string; profiles: { full_name: string | null; date_of_birth: string | null } }[],
  checks: [] as { id?: number; user_id: string; checked_at: string; provider?: string }[], nextId: 1000000,
  screened: [] as string[], providerCalls: 0, failNames: [] as string[],
  readError: false, checkReadError: false, recentReadError: false, failChunkFor: [] as string[], saveError: false,
  match: false, priorRisk: null as number | null, caseError: false, writes: [] as { table: string; row: any }[], audits: [] as any[], pages: [] as unknown[],
}));
vi.mock("../../src/lib/supabase", () => {
  const from = (table: string) => {
    const st: { user?: string; ids?: string[]; gt?: string; range?: [number, number]; limit?: number; columns: string; saving: boolean } = { columns: "", saving: false };
    const checkRows = () => h.checks.map((c, i) => ({ id: c.id ?? i + 1, provider: c.provider ?? "mock_sanctions_fixture", ...c }));
    const rows = () => {
      if (table === "kyc_profiles") { const all = [...h.customers].sort((a, b) => (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0)); return st.range ? all.slice(st.range[0], st.range[1] + 1) : all.slice(0, st.limit ?? all.length); }
      if (table === "sanctions_checks") {
        const r = checkRows().filter(c => (!st.user || c.user_id === st.user) && (!st.ids || st.ids.includes(c.user_id)) && (!st.gt || c.checked_at > st.gt)).sort((a, b) => a.id - b.id);
        return st.range ? r.slice(st.range[0], st.range[1] + 1) : r;
      }
      return [];
    };
    const failure = (): { message: string } | null => {
      if (st.saving) return table === "sanctions_checks" && h.saveError ? { message: "write failed" } : null;
      if (table === "kyc_profiles" && h.readError) return { message: "simulated outage" };
      if (table === "sanctions_checks") {
        if (h.checkReadError) return { message: "read failed" };
        if (st.gt && !st.ids && h.recentReadError) return { message: "recent history read failed" };
        if (st.ids && st.ids.some(id => h.failChunkFor.includes(id))) return { message: "history chunk read failed" };
      }
      return null;
    };
    const q: any = new Proxy({}, { get: (_t, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => { const e = failure(); return Promise.resolve(e ? { data: null, error: e } : { data: st.saving ? null : rows(), error: null }).then(res); };
      if (m === "maybeSingle" || m === "single") return async () => {
        if (table === "sanctions_checks" && h.checkReadError) return { data: null, error: { message: "read failed" } };
        if (table === "risk_profiles" && st.columns === "identity_risk") return { data: h.priorRisk === null ? null : { identity_risk: h.priorRisk }, error: null };
        if (table === "aml_cases" && h.caseError) return { data: null, error: { message: "write failed" } };
        return { data: table === "sanctions_checks" ? (checkRows().filter(c => c.user_id === st.user).at(-1) ?? null) : table === "aml_cases" ? { id: "case" } : null, error: null };
      };
      if (m === "select") return (c?: string) => { st.columns = c ?? ""; return q; };
      if (m === "limit") return (n: number) => { st.limit = n; return q; };
      if (m === "range") return (a: number, b: number) => { st.range = [a, b]; return q; };
      if (m === "gt") return (c: string, v: string) => { if (c === "checked_at") st.gt = v; return q; };
      if (m === "in") return (c: string, v: string[]) => { if (c === "user_id") st.ids = v; return q; };
      if (m === "eq") return (c: string, v: string) => { if (c === "user_id") st.user = v; return q; };
      if (m === "insert" || m === "upsert") return (row: any) => { st.saving = true; h.writes.push({ table, row }); if (table === "sanctions_checks" && !h.saveError) h.checks.push({ id: h.nextId++, user_id: row.user_id, provider: row.provider ?? "mock_sanctions_fixture", checked_at: new Date().toISOString() }); return q; };
      return () => q;
    } });
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/sanctions", async (orig) => ({ ...(await orig<typeof import("../../src/lib/sanctions")>()), getSanctionsProvider: () => ({
  // the repository mock provider sleeps 500 ms per call; this stand-in answers at once with the same result shape
  screenIndividual: async (q: { fullName: string }) => {
    h.providerCalls++; h.screened.push(q.fullName); if (h.failNames.includes(q.fullName)) throw new Error("provider unavailable");
    return h.match ? { success: true, mode: "mock", result: "match", riskLevel: "critical", matches: [{ listName: "MOCK-WATCHLIST", matchedName: "MOCK SANCTIONED PERSON", matchScore: 100 }], providerReference: "SANCTIONS-MOCK-1" } : { success: true, mode: "mock", result: "no_match", riskLevel: "low", matches: [], providerReference: "SANCTIONS-MOCK-1" };
  },
}) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: any) => { h.audits.push(a); }, generateStr: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (...a: unknown[]) => { h.pages.push(a); return { reachedAnyone: true }; } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));

import { runSanctionsRescreening, rescreeningJobResult, runSanctionsScreening, resetSanctionsPagingForTests } from "../../src/lib/sanctionsScreening";
import { recomputeRiskProfile } from "../../src/lib/fraud";

const customers = (n: number, named = true) => Array.from({ length: n }, (_, i) => ({ user_id: `u${i}`, profiles: { full_name: named ? `Customer ${i}` : null, date_of_birth: null } }));
beforeEach(() => { h.customers = []; h.checks = []; h.nextId = 1000000; h.providerCalls = 0; h.failNames = []; h.recentReadError = false; h.failChunkFor = []; h.screened = []; h.readError = false; h.checkReadError = false; h.saveError = false; h.match = false; h.priorRisk = null; h.caseError = false; h.writes = []; h.audits = []; h.pages = []; resetSanctionsPagingForTests(); });
const settle = () => new Promise(r => setTimeout(r, 20));
const risk = () => h.writes.filter(w => w.table === "risk_profiles").at(-1)?.row;
const gap = () => h.audits.filter(a => a.action === "sanctions_rescreening_incomplete");

describe("a failed or incomplete read is never a clean run", () => {
  it("screens a customer who has never been screened, and that run is a success", async () => {
    h.customers = customers(3); const r = await runSanctionsRescreening(); expect(r).toEqual({ screened: 3, matched: 0, unavailable: 0 }); expect(rescreeningJobResult(r).success).toBe(true); expect(gap()).toEqual([]);
  });
  it("customer list unreadable: the run FAILS, is recorded and an operator is paged", async () => {
    h.customers = customers(5); h.readError = true; const r = await runSanctionsRescreening(); await settle();
    expect(r.listReadFailed).toBe(true); const j = rescreeningJobResult(r); expect(j.success).toBe(false); expect(j.errors.join()).toMatch(/NOTHING was screened/);
    expect(gap()[0].metadata.reason).toBe("customer_list_read_failed"); expect(h.pages).toHaveLength(1);
  });
  it("more customers than one run reads: no more are screened than before, and the run says it was incomplete", async () => {
    h.customers = customers(60); const r = await runSanctionsRescreening();
    expect(r).toMatchObject({ screened: 50, incomplete: true }); expect(new Set(h.screened).size).toBe(50); expect(rescreeningJobResult(r).success).toBe(false);
  });
  it("exactly fifty is complete", async () => { h.customers = customers(50); expect((await runSanctionsRescreening()).incomplete).toBeUndefined(); });
  it("customers with no name are counted and fail the run", async () => {
    h.customers = customers(2, false); const r = await runSanctionsRescreening(); expect(r.skippedNoName).toBe(2); expect(rescreeningJobResult(r).success).toBe(false);
  });
  it("recent screening history unreadable (FG-12, 10 December 2026): NOBODY is screened and NO provider is called; the run is unsuccessful and incomplete and says why", async () => {
    h.customers = customers(2); h.checks = [{ user_id: "u0", checked_at: new Date().toISOString() }]; h.checkReadError = true; const r = await runSanctionsRescreening();
    expect(r).toMatchObject({ screened: 0, recentHistoryReadFailed: true, incomplete: true }); expect(h.providerCalls).toBe(0); const j = rescreeningJobResult(r); expect(j.success).toBe(false); expect(j.errors.join()).toMatch(/recent screening history could not be read/);
  });
});
describe("a result that cannot be saved or read", () => {
  it("a clearance that cannot be saved is NOT a clearance", async () => {
    h.saveError = true; const r = await runSanctionsScreening("u1", "Ada Obi"); expect(r.cleared).toBe(false); expect(r.outcome).toBe("unavailable");
  });
  it("a match that cannot be saved stays a match and still restricts", async () => {
    h.saveError = true; h.match = true; const r = await runSanctionsScreening("u1", "Ada Obi"); expect(r.outcome).toBe("match"); expect(risk()).toMatchObject({ risk_state: "restricted" });
  });
  it("risk calculation with an unreadable record keeps the restriction on record", async () => {
    h.checkReadError = true; h.priorRisk = 1; await recomputeRiskProfile("u1"); expect(risk()).toMatchObject({ identity_risk: 1, risk_state: "restricted" });
    expect(h.audits.map(a => a.action)).toContain("sanctions_record_read_failed");
  });
  it("and writes nothing when there is no earlier assessment, rather than a clean-looking one", async () => {
    h.checkReadError = true; await recomputeRiskProfile("u1"); expect(risk()).toBeUndefined();
  });
});

describe("a match that cannot be recorded is never only a log line", () => {
  it("an operator is paged when the case cannot be written, and the match still counts", async () => {
    h.match = true; h.caseError = true; const r = await runSanctionsScreening("u1", "Ada Obi"); await settle();
    expect(r.outcome).toBe("match"); expect(JSON.stringify(h.pages)).toMatch(/match_NOT_fully_recorded/); expect(JSON.stringify(h.pages)).not.toMatch(/Ada|SANCTIONED/);
  });
});
