import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// Founder decision 2026-12-01: LIVE mode needs durable history. These tests exercise live-mode ROUTE behaviour, so the default store is a durable-CAPABLE wrapper over the in-memory default store (no hosted table involved).
process.env.KYC_PROVIDER_HISTORY = "durable";
vi.mock("../../src/lib/kyc/providerCallStoreDb", async () => { const d = (await vi.importActual<any>("../../src/lib/kyc/providerCall")).defaultProviderCallStore; const s = { durable: true, checkReady: async () => undefined, recordAttempt: (a: any) => d.recordAttempt(a), attemptsFor: (o: any, k: any) => d.attemptsFor(o, k), latestForSubject: (u: any, o: any) => d.latestForSubject(u, o) }; return { resolveProviderCallStore: () => s, SupabaseProviderCallStore: class {} }; });
import * as fs from "node:fs";
import * as path from "node:path";

// ISOLATED: Stage 5 F5-7. INVARIANT: in production a mock (or unmarked, or unregistered) sanctions result can never clear a customer, directly (orchestrator), indirectly (the stored row the Tier 1 grant
// trusts) or through scheduled re-screening. Development and test keep the mock. A stub database and stub providers stand in; this proves the decision rules, not any real sanctions provider.
const h = vi.hoisted(() => ({
  inserts: [] as Array<{ t: string; r: any }>, audits: [] as Array<{ action: string; metadata?: any }>, calls: [] as string[],
  candidates: [] as any[], lastCheck: null as any,
}));
vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (t: string) => {
      let gtBound: string | undefined;                                                                       // FG-12 (10 December 2026): the re-screening now reads in pages (range) and asks for recent history (gt) and per-chunk history (in)
      const checkRows = () => (h.lastCheck && (!gtBound || h.lastCheck.checked_at > gtBound) ? [{ user_id: "u1", ...h.lastCheck }] : []);
      const q: any = {
        gt: (_c: string, v: string) => { gtBound = v; return q; }, in: () => q,
        range: () => Promise.resolve({ data: t === "kyc_profiles" ? h.candidates : t === "sanctions_checks" ? checkRows() : [], error: null }),
        insert: (r: any) => { h.inserts.push({ t, r }); return { select: () => ({ single: async () => ({ data: { id: "c1" }, error: null }) }), then: (a: any) => Promise.resolve({ error: null }).then(a) }; },
        select: () => q, eq: () => q, gte: () => q, order: () => q,
        limit: () => (t === "kyc_profiles" ? Promise.resolve({ data: h.candidates, error: null }) : q),
        maybeSingle: async () => { h.calls.push(t); return { data: t === "sanctions_checks" ? h.lastCheck : null, error: null }; },
      };
      return q;
    },
  },
}));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: any) => { h.audits.push(a); }, generateStr: async () => undefined }));
const pages = vi.hoisted(() => ({ sent: [] as Array<{ event: string; payload: any }>, reached: true }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (event: string, payload: any) => { pages.sent.push({ event, payload }); return { reachedAnyone: pages.reached }; } }));
vi.mock("../../src/lib/fraud", () => ({ recomputeRiskProfile: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));

import {
  getSanctionsProvider, sanctionsReadiness, sanctionsRowTrustedForClearance, isRegisteredLiveSanctionsProvider, LIVE_SANCTIONS_PROVIDERS, unavailableSanctionsProvider,
} from "../../src/lib/sanctions";
import { mockSanctionsProvider } from "../../src/lib/sanctions/mockProvider";
import { runSanctionsScreening, runSanctionsRescreening, rescreeningJobResult, pageSanctionsOutage, resetSanctionsPagingForTests, SANCTIONS_PAGE_WINDOW_MS } from "../../src/lib/sanctionsScreening";
import type { SanctionsProvider } from "../../src/lib/sanctions";

const PROD = { NODE_ENV: "production", APP_ENV: "production" };
const ok = (result: string, extra: any = {}) => ({ success: true, result, riskLevel: result === "match" ? "critical" : "low", matches: result === "match" ? [{ listName: "L", matchedName: "N", matchScore: 99 }] : [], providerReference: "R1", ...extra });
const stub = (answer: any, throws = false): SanctionsProvider => ({ screenIndividual: async () => { if (throws) throw new Error("down"); return answer; } });
const register = (id: string, p: SanctionsProvider) => { (LIVE_SANCTIONS_PROVIDERS as any)[id] = p; };
const clearRegistry = () => { for (const k of Object.keys(LIVE_SANCTIONS_PROVIDERS)) delete (LIVE_SANCTIONS_PROVIDERS as any)[k]; };

beforeEach(() => { resetSanctionsPagingForTests(); pages.sent = []; pages.reached = true; h.inserts = []; h.audits = []; h.calls = []; h.candidates = []; h.lastCheck = null; clearRegistry(); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.unstubAllEnvs(); clearRegistry(); });
const prod = (extra: Record<string, string> = {}) => { vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("APP_ENV", "production"); for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v); };

describe("provider selection: production never returns the mock, whatever the flags", () => {
  const flags = [undefined, "true", "false", "TRUE", ""] as const;
  const ids = [undefined, "", "mock", "mock_sanctions_fixture", "chiuba_sanctions_gateway", "nobody"] as const;
  for (const f of flags) for (const id of ids) {
    it(`production, SANCTIONS_MOCK_MODE=${JSON.stringify(f)}, SANCTIONS_PROVIDER=${JSON.stringify(id)} -> unavailable provider`, async () => {
      const env: Record<string, string | undefined> = { ...PROD, SANCTIONS_MOCK_MODE: f, SANCTIONS_PROVIDER: id };
      const p = getSanctionsProvider(env);
      expect(p).toBe(unavailableSanctionsProvider); expect(p).not.toBe(mockSanctionsProvider);
      await expect(p.screenIndividual({ fullName: "A B" })).rejects.toThrow(/unavailable/);
    });
  }
  it("a registered live provider named by SANCTIONS_PROVIDER is selected in production", () => {
    const live = stub(ok("no_match")); const reg = { vendorx: live };
    expect(getSanctionsProvider({ ...PROD, SANCTIONS_PROVIDER: "vendorx" }, reg)).toBe(live);
  });
  it("reserved labels can never be registered as live, even if someone adds them to the registry", () => {
    for (const id of ["mock", "mock_sanctions_fixture", "chiuba_sanctions_gateway", "unverified_provider"]) {
      const reg = { [id]: stub(ok("no_match")) };
      expect(isRegisteredLiveSanctionsProvider(id, reg)).toBe(false);
      expect(getSanctionsProvider({ ...PROD, SANCTIONS_PROVIDER: id }, reg)).toBe(unavailableSanctionsProvider);
    }
  });
  it("development and test keep the mock (workflows preserved), and the mock still screens", async () => {
    for (const env of [{ NODE_ENV: "development" }, { NODE_ENV: "test" }, {}]) expect(getSanctionsProvider(env)).toBe(mockSanctionsProvider);
    const r = await mockSanctionsProvider.screenIndividual({ fullName: "Ada Obi" }); expect(r.result).toBe("no_match"); expect(r.mode).toBe("mock");
  });
});

describe("readiness report (pure; restricted mode, not a boot failure)", () => {
  it("production with no provider configured or registered is NOT ready and says so", () => {
    const r = sanctionsReadiness({ ...PROD }); expect(r.ready).toBe(false); expect(r.production).toBe(true); expect(r.problems.join(" ")).toMatch(/SANCTIONS_PROVIDER/);
  });
  it("production naming an unknown provider is not ready", () => { expect(sanctionsReadiness({ ...PROD, SANCTIONS_PROVIDER: "nobody" }).ready).toBe(false); });
  it("production with a registered provider is ready; the ignored mock flag is only a note", () => {
    const reg = { vendorx: stub(ok("no_match")) };
    expect(sanctionsReadiness({ ...PROD, SANCTIONS_PROVIDER: "vendorx" }, reg)).toEqual({ production: true, ready: true, problems: [] });
    const withFlag = sanctionsReadiness({ ...PROD, SANCTIONS_PROVIDER: "vendorx", SANCTIONS_MOCK_MODE: "true" }, reg);
    expect(withFlag.ready).toBe(true); expect(withFlag.problems.join(" ")).toMatch(/ignored in production/);
  });
  it("development is always ready, with no complaint", () => { expect(sanctionsReadiness({ NODE_ENV: "development" })).toEqual({ production: false, ready: true, problems: [] }); });
  it("messages carry names and reasons only, never a value", () => {
    const r = sanctionsReadiness({ ...PROD, SANCTIONS_PROVIDER: "supersecret-value-xyz" }); expect(JSON.stringify(r)).not.toContain("supersecret-value-xyz");
  });
});

describe("the stored row the Tier 1 grant trusts (liveness step)", () => {
  const reg = { vendorx: stub(ok("no_match")) };
  const trusted = (row: any, env: any) => sanctionsRowTrustedForClearance(row, env, reg);
  it("production accepts only a no_match/clear row from a REGISTERED live provider", () => {
    expect(trusted({ result: "no_match", provider: "vendorx" }, PROD)).toBe(true);
    expect(trusted({ result: "clear", provider: "vendorx" }, PROD)).toBe(true);
  });
  it("production rejects mock, null, unknown, legacy and unmarked provider labels", () => {
    for (const provider of ["mock_sanctions_fixture", null, undefined, "", "nobody", "chiuba_sanctions_gateway", "unverified_provider", "unregistered_provider", "mock"]) {
      expect(trusted({ result: "no_match", provider }, PROD), String(provider)).toBe(false);
    }
  });
  it("production rejects a match, a missing row, an empty result", () => {
    expect(trusted({ result: "match", provider: "vendorx" }, PROD)).toBe(false); expect(trusted(null, PROD)).toBe(false); expect(trusted({ result: null, provider: "vendorx" }, PROD)).toBe(false); expect(trusted({ result: "error", provider: "vendorx" }, PROD)).toBe(false);
  });
  it("outside production behaviour is unchanged: any non-match row is accepted (development workflows), a match or missing row is not", () => {
    expect(trusted({ result: "no_match", provider: "mock_sanctions_fixture" }, { NODE_ENV: "development" })).toBe(true);
    expect(trusted({ result: "clear", provider: null }, { NODE_ENV: "test" })).toBe(true);
    expect(trusted({ result: "match", provider: "mock_sanctions_fixture" }, { NODE_ENV: "development" })).toBe(false); expect(trusted(null, { NODE_ENV: "development" })).toBe(false);
  });
  it("auth.ts uses this check and no longer decides from the result alone (source guard)", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/routes/auth.ts"), "utf8");
    expect(src).toContain("sanctionsRowTrustedForClearance(screenRow)"); expect(src).toMatch(/select\("result, provider"\)/);
  });
});

describe("orchestrator in PRODUCTION: only a valid result from a registered live provider clears", () => {
  it("no provider registered: unavailable, hold, audit, no row written", async () => {
    prod(); const o = await runSanctionsScreening("u1", "Ada Obi");
    expect(o).toMatchObject({ cleared: false, outcome: "unavailable" }); expect(h.inserts.filter(i => i.t === "sanctions_checks")).toEqual([]); expect(h.audits.map(a => a.action)).toContain("sanctions_screening_error");
  });
  it("SANCTIONS_MOCK_MODE=true (or unset) in production cannot bring the mock back", async () => {
    for (const f of ["true", ""]) { prod({ SANCTIONS_MOCK_MODE: f }); h.inserts = []; const o = await runSanctionsScreening("u1", "Ada Obi"); expect(o.cleared).toBe(false); expect(h.inserts).toEqual([]); vi.unstubAllEnvs(); }
  });
  it("a registered provider that answers with mode 'mock' or no mode or no providerId is NOT genuine: held", async () => {
    for (const extra of [{ mode: "mock", providerId: "vendorx" }, { providerId: "vendorx" }, { mode: "live" }, { mode: "live", providerId: "other" }]) {
      clearRegistry(); register("vendorx", stub(ok("no_match", extra))); h.inserts = []; prod({ SANCTIONS_PROVIDER: "vendorx" });
      const o = await runSanctionsScreening("u1", "Ada Obi"); expect(o.cleared, JSON.stringify(extra)).toBe(false); expect(o.outcome).toBe("unavailable"); expect(h.inserts).toEqual([]); vi.unstubAllEnvs();
    }
  });
  it("a valid live no_match from the registered provider clears, and the row carries that provider id", async () => {
    register("vendorx", stub(ok("no_match", { mode: "live", providerId: "vendorx" }))); prod({ SANCTIONS_PROVIDER: "vendorx" });
    const o = await runSanctionsScreening("u1", "Ada Obi"); expect(o).toMatchObject({ cleared: true, outcome: "cleared" });
    expect(h.inserts.find(i => i.t === "sanctions_checks")?.r.provider).toBe("vendorx");
  });
  it("a live match still holds and is reported as a match (existing behaviour preserved)", async () => {
    register("vendorx", stub(ok("match", { mode: "live", providerId: "vendorx" }))); prod({ SANCTIONS_PROVIDER: "vendorx" });
    const o = await runSanctionsScreening("u1", "Ada Obi"); expect(o).toMatchObject({ cleared: false, outcome: "match" });
  });
  it("error, failed, pending, ambiguous, unreadable and thrown results never clear (even from a registered live provider)", async () => {
    const live = { mode: "live", providerId: "vendorx" };
    const cases: any[] = [
      stub({ success: false, result: "error", riskLevel: "low", matches: [], providerReference: null, ...live }), stub(ok("error", live)), stub(ok("pending", live)), stub(ok("ambiguous", live)), stub(null), stub(undefined), stub({}), stub("no_match" as any), stub(null, true),
    ];
    for (const c of cases) { clearRegistry(); register("vendorx", c); h.inserts = []; prod({ SANCTIONS_PROVIDER: "vendorx" }); const o = await runSanctionsScreening("u1", "Ada Obi"); expect(o.cleared).toBe(false); expect(o.outcome).toBe("unavailable"); expect(h.inserts.filter(i => i.t === "sanctions_checks")).toEqual([]); vi.unstubAllEnvs(); }
  });
});

describe("orchestrator in DEVELOPMENT/TEST: the mock still works and is labelled as mock", () => {
  it("a clean name clears with the mock and the row is labelled mock_sanctions_fixture", async () => {
    vi.stubEnv("NODE_ENV", "development"); const o = await runSanctionsScreening("u1", "Ada Obi"); expect(o).toMatchObject({ cleared: true, outcome: "cleared" });
    expect(h.inserts.find(i => i.t === "sanctions_checks")?.r.provider).toBe("mock_sanctions_fixture");
  });
  it("the mock fixture name still produces a match (workflow for testing the hold path)", async () => {
    vi.stubEnv("NODE_ENV", "test"); const o = await runSanctionsScreening("u1", "MOCK SANCTIONED PERSON"); expect(o).toMatchObject({ cleared: false, outcome: "match" });
  });
});

describe("scheduled re-screening", () => {
  const cand = [{ user_id: "u1", profiles: { full_name: "Ada Obi", date_of_birth: null } }, { user_id: "u2", profiles: { full_name: "Bola Eze", date_of_birth: null } }];
  it("production with no live provider: does nothing, reports notConfigured, and the job FAILS (never success)", async () => {
    prod(); h.candidates = cand; const r = await runSanctionsRescreening();
    expect(r).toEqual({ screened: 0, matched: 0, unavailable: 0, notConfigured: true }); expect(h.inserts).toEqual([]); expect(h.calls).toEqual([]);
    const j = rescreeningJobResult(r); expect(j.success).toBe(false); expect(j.errors[0]).toMatch(/nothing was screened/);
  });
  it("production, registered provider that is down: unavailable counted, nothing counted as screened, no rows, job fails", async () => {
    register("vendorx", stub(null, true)); prod({ SANCTIONS_PROVIDER: "vendorx" }); h.candidates = cand;
    const r = await runSanctionsRescreening(); expect(r).toMatchObject({ screened: 0, matched: 0, unavailable: 2 }); expect(h.inserts.filter(i => i.t === "sanctions_checks")).toEqual([]);
    expect(rescreeningJobResult(r).success).toBe(false);
  });
  it("production: a recent mock-era or legacy-labelled row does NOT suppress a real screening (window not trusted)", async () => {
    register("vendorx", stub(ok("no_match", { mode: "live", providerId: "vendorx" }))); prod({ SANCTIONS_PROVIDER: "vendorx" }); h.candidates = [cand[0]];
    h.lastCheck = { checked_at: new Date().toISOString().replace("Z", ""), provider: "chiuba_sanctions_gateway" };
    const r = await runSanctionsRescreening(); expect(r.screened).toBe(1); expect(h.inserts.find(i => i.t === "sanctions_checks")?.r.provider).toBe("vendorx");
  });
  it("production: a recent LIVE row does suppress re-screening (existing behaviour preserved)", async () => {
    register("vendorx", stub(ok("no_match", { mode: "live", providerId: "vendorx" }))); prod({ SANCTIONS_PROVIDER: "vendorx" }); h.candidates = [cand[0]];
    h.lastCheck = { checked_at: new Date().toISOString().replace("Z", ""), provider: "vendorx" };
    const r = await runSanctionsRescreening(); expect(r.screened).toBe(0); expect(h.inserts).toEqual([]);
  });
  it("job result mapping: all genuine screenings succeed; matches are reported; unavailable fails", () => {
    expect(rescreeningJobResult({ screened: 3, matched: 0, unavailable: 0 })).toEqual({ success: true, errors: [] });
    expect(rescreeningJobResult({ screened: 3, matched: 1, unavailable: 0 }).success).toBe(true); expect(rescreeningJobResult({ screened: 2, matched: 0, unavailable: 1 }).success).toBe(false);
  });
});

describe("regression guards (static)", () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, "../../src", p), "utf8");
  it("only sanctions/index.ts imports the mock provider; nothing else can select it", () => {
    const offenders: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith(".ts") && /from\s+["'][^"']*mockProvider["']/.test(fs.readFileSync(f, "utf8")) && !f.replace(/\\/g, "/").endsWith("lib/sanctions/index.ts")) offenders.push(f); } };
    walk(path.join(__dirname, "../../src")); expect(offenders).toEqual([]);
  });
  it("the orchestrator gates on registered live providers and the comment no longer overstates", () => {
    const s = read("lib/sanctionsScreening.ts"); expect(s).toContain("isRegisteredLiveSanctionsProvider(result.providerId)"); expect(s).toContain("isProductionEnvironment() && !genuine");
    expect(read("lib/sanctions/types.ts")).not.toContain("is never a production clearance");
  });
  it("production boot reports sanctions readiness without exiting (restricted mode)", () => {
    const e = read("lib/env.ts"); expect(e).toContain("sanctionsReadiness(process.env)"); expect(e).toContain("RESTRICTED mode");
  });
});

describe("S56-08: an outage pages operations (throttled) and is never a match", () => {
  const settle = () => new Promise(r => setTimeout(r, 15));
  it("every unavailable path returns outcome unavailable (never match), writes no row, and pages once with a CODED reason only (no name, no identifier)", async () => {
    prod(); const o = await runSanctionsScreening("user-123", "Ada Obi"); await settle();
    expect(o).toMatchObject({ cleared: false, outcome: "unavailable" }); expect(h.inserts.filter(i => i.t === "sanctions_checks")).toEqual([]);
    expect(pages.sent).toHaveLength(1); expect(pages.sent[0].event).toBe("scheduled_job_failure_alert"); expect(pages.sent[0].payload.jobName).toBe("sanctions:screening_unavailable");
    expect(JSON.stringify(pages.sent[0])).not.toMatch(/Ada|Obi|user-123/);
  });
  it("the page is throttled: a second outage inside the window does not page again; after the window it pages again", () => {
    expect(pageSanctionsOutage("provider_no_answer", 1_000)).toBe(true); expect(pageSanctionsOutage("provider_no_answer", 1_000 + SANCTIONS_PAGE_WINDOW_MS - 1)).toBe(false); expect(pageSanctionsOutage("provider_no_answer", 1_000 + SANCTIONS_PAGE_WINDOW_MS)).toBe(true);
  });
  it("a page that reached nobody is forgotten, so the next outage tries again", async () => {
    pages.reached = false; expect(pageSanctionsOutage("provider_no_answer", 5_000)).toBe(true); await settle(); expect(pageSanctionsOutage("provider_no_answer", 6_000)).toBe(true);
  });
  it("a clean clearance or a genuine match does NOT page (only an outage does)", async () => {
    vi.stubEnv("NODE_ENV", "development"); await runSanctionsScreening("u1", "Ada Obi"); await runSanctionsScreening("u1", "MOCK SANCTIONED PERSON"); await settle(); expect(pages.sent).toEqual([]);
  });
  it("re-screening in an outage is reported as a failed job with unavailable counted, never as matches, and does not refresh any window", async () => {
    register("vendorx", stub(null, true)); prod({ SANCTIONS_PROVIDER: "vendorx" }); h.candidates = [{ user_id: "u1", profiles: { full_name: "Ada Obi", date_of_birth: null } }];
    const r = await runSanctionsRescreening(); expect(r).toMatchObject({ matched: 0, unavailable: 1, screened: 0 }); expect(rescreeningJobResult(r).success).toBe(false); expect(h.inserts.filter(i => i.t === "sanctions_checks")).toEqual([]);
  });
});
