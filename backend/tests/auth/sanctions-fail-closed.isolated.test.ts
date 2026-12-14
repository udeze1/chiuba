import { describe, it, expect, vi, beforeEach } from "vitest";

// ISOLATED: Stage 5 (KYC-07, S56-05). Clearance only comes from a SUCCESSFUL call that answered no_match. Unavailable, failed, errored or unreadable results never clear. Provider is a stub: this proves the
// orchestrator's decision rule, not any real sanctions provider.
const h = vi.hoisted(() => ({ answer: null as any, throws: false, inserts: [] as any[], audits: [] as string[] }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => ({ insert: (r: any) => { h.inserts.push({ t, r }); return { select: () => ({ single: async () => ({ data: { id: "c1" }, error: null }) }) , then: (a: any) => Promise.resolve({ error: null }).then(a) }; } }) } }));
vi.mock("../../src/lib/sanctions", async (orig) => ({ ...(await orig<typeof import("../../src/lib/sanctions")>()), getSanctionsProvider: () => ({ screenIndividual: async () => { if (h.throws) throw new Error("down"); return h.answer; } }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: any) => { h.audits.push(a.action); }, generateStr: async () => undefined, generateStr2: async () => undefined }));
vi.mock("../../src/lib/fraud", () => ({ recomputeRiskProfile: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
import { runSanctionsScreening } from "../../src/lib/sanctionsScreening";

const ok = (result: string, extra: any = {}) => ({ success: true, result, riskLevel: result === "match" ? "critical" : "low", matches: result === "match" ? [{ listName: "L", matchedName: "N", matchScore: 99 }] : [], providerReference: "R1", ...extra });
beforeEach(() => { h.answer = null; h.throws = false; h.inserts = []; h.audits = []; vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("sanctions clearance is fail-closed", () => {
  it("a successful no_match clears", async () => { h.answer = ok("no_match"); const o = await runSanctionsScreening("u1", "A B"); expect(o.cleared).toBe(true); expect(o.outcome).toBe("cleared"); });
  it("a match does not clear and is reported as a match", async () => { h.answer = ok("match"); const o = await runSanctionsScreening("u1", "A B"); expect(o.cleared).toBe(false); expect(o.outcome).toBe("match"); });
  it("result 'error' with success:false is NOT a clearance (was cleared before this change)", async () => {
    h.answer = { success: false, result: "error", riskLevel: "low", matches: [], providerReference: null, message: "x" };
    const o = await runSanctionsScreening("u1", "A B"); expect(o.cleared).toBe(false); expect(o.outcome).toBe("unavailable");
    expect(h.inserts.filter(i => i.t === "sanctions_checks")).toEqual([]); expect(h.audits).toContain("sanctions_screening_error");
  });
  it("result 'error' even with success:true is NOT a clearance", async () => { h.answer = ok("error"); expect((await runSanctionsScreening("u1", "A B")).cleared).toBe(false); });
  it("an unreadable result (null or unknown value) is NOT a clearance", async () => {
    h.answer = null; expect((await runSanctionsScreening("u1", "A B")).cleared).toBe(false);
    h.answer = ok("pending"); expect((await runSanctionsScreening("u1", "A B")).cleared).toBe(false);
  });
  it("a thrown provider error is NOT a clearance", async () => { h.throws = true; const o = await runSanctionsScreening("u1", "A B"); expect(o.cleared).toBe(false); expect(o.outcome).toBe("unavailable"); });
  it("a mock result is recorded as mock, never under the production provider name", async () => {
    h.answer = ok("no_match", { mode: "mock" }); await runSanctionsScreening("u1", "A B");
    expect(h.inserts.find(i => i.t === "sanctions_checks")?.r.provider).toBe("mock_sanctions_fixture");
  });
});
