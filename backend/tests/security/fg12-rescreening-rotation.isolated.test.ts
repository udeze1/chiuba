import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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

import { runSanctionsRescreening, rescreeningJobResult, resetSanctionsPagingForTests } from "../../src/lib/sanctionsScreening";

// FG-12 (founder-approved 10 December 2026): sanctions re-screening ROTATION. The REAL runSanctionsRescreening, planRescreening and screening code over an in-memory database; the sanctions PROVIDER is the repository's mock. Fake time moves only the clock (Date).
// SIMULATED: no database, no provider, no hosted system. The 50-per-run cap and the 30-day window are the existing decisions and are not changed here.
const DAY = 86_400_000, T0 = Date.parse("2026-12-10T04:00:00Z");
const cust = (n: number, from = 0) => Array.from({ length: n }, (_, i) => { const k = from + i; return { user_id: `u${String(k).padStart(3, "0")}`, profiles: { full_name: `Customer ${String(k).padStart(3, "0")}`, date_of_birth: null as string | null } }; });
const nameOf = (i: number) => `Customer ${String(i).padStart(3, "0")}`;
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => nameOf(a + i));
const seed = (userIds: string[], ageDays: number) => userIds.forEach(id => h.checks.push({ id: h.nextId++, user_id: id, provider: "mock_sanctions_fixture", checked_at: new Date(T0 - ageDays * DAY).toISOString() }));
const uid = (i: number) => `u${String(i).padStart(3, "0")}`;
const gap = () => h.audits.filter(a => a.action === "sanctions_rescreening_incomplete");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0);
  h.customers = []; h.checks = []; h.nextId = 1000000; h.screened = []; h.providerCalls = 0; h.failNames = []; h.readError = false; h.checkReadError = false; h.recentReadError = false; h.failChunkFor = []; h.saveError = false; h.match = false; h.priorRisk = null; h.caseError = false; h.writes = []; h.audits = []; h.pages = [];
  resetSanctionsPagingForTests();
});
afterEach(() => { vi.useRealTimers(); });
const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("rotation across runs (scenarios 1 to 6, 17)", () => {
  it("1 to 3 and 17: 120 eligible, none screened: three runs cover every customer, 50 then 50 then 20, in stable user-id order, incomplete only while customers remain", async () => {
    h.customers = cust(120);
    const r1 = await runSanctionsRescreening(); expect(r1).toMatchObject({ screened: 50, incomplete: true }); expect(h.screened).toEqual(range(0, 50)); expect(rescreeningJobResult(r1).success).toBe(false);
    advance(60_000); h.screened = []; const r2 = await runSanctionsRescreening(); expect(r2).toMatchObject({ screened: 50, incomplete: true }); expect(h.screened).toEqual(range(50, 100));
    advance(60_000); h.screened = []; const r3 = await runSanctionsRescreening(); expect(r3).toEqual({ screened: 20, matched: 0, unavailable: 0 }); expect(h.screened).toEqual(range(100, 120)); expect(rescreeningJobResult(r3).success).toBe(true);
    expect(new Set(h.checks.map(c => c.user_id)).size).toBe(120);
  });
  it("4: a fourth same-day run screens nobody and makes no provider call, and is a clean success", async () => {
    h.customers = cust(120); for (let i = 0; i < 3; i++) { await runSanctionsRescreening(); advance(60_000); }
    const calls = h.providerCalls; const r4 = await runSanctionsRescreening(); expect(r4).toEqual({ screened: 0, matched: 0, unavailable: 0 }); expect(h.providerCalls).toBe(calls); expect(rescreeningJobResult(r4).success).toBe(true);
  });
  it("5: 31 days later the OLDEST screenings go first, at most 50, ties by user id", async () => {
    h.customers = cust(120); for (let i = 0; i < 3; i++) { await runSanctionsRescreening(); advance(60_000); }
    advance(31 * DAY); h.screened = []; const r = await runSanctionsRescreening(); expect(r).toMatchObject({ screened: 50, incomplete: true }); expect(h.screened).toEqual(range(0, 50));       // the first run's cohort is the oldest
  });
  it("6: exactly 50 eligible customers are all screened and the run is complete", async () => { h.customers = cust(50); const r = await runSanctionsRescreening(); expect(r).toEqual({ screened: 50, matched: 0, unavailable: 0 }); expect(r.incomplete).toBeUndefined(); });
});

describe("exclusion happens BEFORE the cap (scenarios 7, 11, 12)", () => {
  it("7: 60 recently screened plus 10 never screened: the 10 are screened and the run is complete", async () => {
    h.customers = cust(70); seed(Array.from({ length: 60 }, (_, i) => uid(i)), 1); const r = await runSanctionsRescreening(); expect(r).toEqual({ screened: 10, matched: 0, unavailable: 0 }); expect(h.screened).toEqual(range(60, 70));
  });
  it("11 and 12: over 70 days of daily runs no customer is screened twice inside 30 days, and no run screens more than 50", async () => {
    h.customers = cust(120); const perRun: number[] = [];
    for (let d = 0; d < 70; d++) { const r = await runSanctionsRescreening(); perRun.push(r.screened + r.unavailable); advance(DAY); }
    expect(Math.max(...perRun)).toBeLessThanOrEqual(50);
    const byUser = new Map<string, number[]>(); for (const c of h.checks) { const l = byUser.get(c.user_id) ?? []; l.push(Date.parse(c.checked_at)); byUser.set(c.user_id, l); }
    expect(byUser.size).toBe(120); for (const times of byUser.values()) { times.sort((a, b) => a - b); for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(30 * DAY); }
    expect(Math.max(...[...byUser.values()].map(t => t.length))).toBeGreaterThanOrEqual(2);       // the second cycle did happen
  });
});

describe("customers with no identity data (scenarios 10, 21)", () => {
  it("10: counted, they fail the run, and are never screened", async () => {
    h.customers = [...cust(3), ...cust(2).map((c, i) => ({ ...c, user_id: `z${i}`, profiles: { full_name: null, date_of_birth: null } }))]; const r = await runSanctionsRescreening();
    expect(r).toMatchObject({ screened: 3, skippedNoName: 2 }); expect(rescreeningJobResult(r).success).toBe(false); expect(h.providerCalls).toBe(3);
  });
  it("21: 60 never-screened customers plus 5 with no name: only the named use slots (50), all 5 are counted, and the unnamed are never sent to the provider", async () => {
    h.customers = [...cust(60), ...cust(5, 900).map(c => ({ ...c, user_id: `a${c.user_id}`, profiles: { full_name: null, date_of_birth: null } }))];
    const r = await runSanctionsRescreening(); expect(r).toMatchObject({ screened: 50, skippedNoName: 5, incomplete: true }); expect(h.screened).toEqual(range(0, 50));
  });
});

describe("reading: pagination and unreadable data (scenarios 8, 9, 15, 16, 18, 20)", () => {
  it("9: the customer list cannot be read: the run fails and no provider is called", async () => { h.customers = cust(5); h.readError = true; const r = await runSanctionsRescreening(); expect(r.listReadFailed).toBe(true); expect(h.providerCalls).toBe(0); expect(rescreeningJobResult(r).success).toBe(false); });
  it("16: a customer on the LAST page is reached (pages of 25 over 120 customers; everyone else recently screened)", async () => {
    h.customers = cust(120); seed(Array.from({ length: 119 }, (_, i) => uid(i)), 1); const r = await runSanctionsRescreening({ pageSize: 25 }); expect(r).toEqual({ screened: 1, matched: 0, unavailable: 0 }); expect(h.screened).toEqual([nameOf(119)]);
  });
  it("20: exact multiples of the page size lose and duplicate nobody (100 customers with pages of 50 and of 100; 120 recent rows with pages of 40)", async () => {
    for (const pageSize of [50, 100, 40, 1]) {
      h.customers = cust(100); h.checks = []; h.screened = []; h.providerCalls = 0; seed(Array.from({ length: 99 }, (_, i) => uid(i)), 1);
      const r = await runSanctionsRescreening({ pageSize }); expect(r).toEqual({ screened: 1, matched: 0, unavailable: 0 }); expect(h.screened).toEqual([nameOf(99)]);
    }
  });
  it("18: the RECENT history cannot be read: nobody is screened, no provider is called, the run is unsuccessful and incomplete with an explicit error, nothing is stored; once readable the next run proceeds", async () => {
    h.customers = cust(70); seed(["u000"], 1); h.recentReadError = true; const writes = h.writes.length; const r = await runSanctionsRescreening();
    expect(r).toMatchObject({ screened: 0, recentHistoryReadFailed: true, incomplete: true }); expect(h.providerCalls).toBe(0); expect(h.writes.length).toBe(writes); const j = rescreeningJobResult(r); expect(j.success).toBe(false); expect(j.errors.join()).toMatch(/recent screening history could not be read/);
    expect(gap().some(a => a.metadata.reason === "recent_screening_history_read_failed")).toBe(true);
    h.recentReadError = false; const r2 = await runSanctionsRescreening(); expect(r2).toMatchObject({ screened: 50, incomplete: true }); expect(r2.recentHistoryReadFailed).toBeUndefined();
  });
  it("8 and 15: ONE unreadable history chunk marks only its own customers: counted, ranked after the never-screened, and the run is never clean", async () => {
    h.customers = cust(250); h.failChunkFor = ["u150"];                               // chunk 2 of the history reads (u100 to u199)
    const r = await runSanctionsRescreening(); expect(r).toMatchObject({ screened: 50, checkReadErrors: 100, incomplete: true }); expect(h.screened).toEqual(range(0, 50));      // never-screened first, none from the unreadable chunk
    expect(rescreeningJobResult(r).success).toBe(false);
    for (let i = 0; i < 2; i++) { advance(60_000); await runSanctionsRescreening(); }   // the other never-screened customers are done after three runs ...
    advance(60_000); h.screened = []; const later = await runSanctionsRescreening(); expect(later.checkReadErrors).toBe(100); expect(h.screened.every(n => Number(n.slice(-3)) >= 100 && Number(n.slice(-3)) < 200)).toBe(true);   // ... then the unreadable ones are screened (history unknown is never permission to skip them)
  });
});

describe("provider failures (scenarios 13, 19)", () => {
  it("13: three customers whose screening is persistently unavailable do not stop the other 47 slots from rotating; the three are reported every run and the run fails", async () => {
    h.customers = cust(120); h.failNames = [nameOf(0), nameOf(1), nameOf(2)]; const okSeen = new Set<string>();
    for (let i = 0; i < 3; i++) { const r = await runSanctionsRescreening(); expect(r.unavailable).toBe(3); expect(rescreeningJobResult(r).success).toBe(false); advance(60_000); }
    for (const c of h.checks) okSeen.add(c.user_id); expect(okSeen.size).toBe(117); expect(okSeen.has("u000")).toBe(false);
  });
  it("19: fifty or more persistently failing customers fill every slot: the run reports them and fails, never clean (a documented limitation: preventing it needs an attempt record)", async () => {
    h.customers = cust(60); h.failNames = range(0, 55); const r = await runSanctionsRescreening();
    expect(r).toMatchObject({ screened: 0, unavailable: 50, incomplete: true }); expect(rescreeningJobResult(r).success).toBe(false); expect(h.screened.every(n => h.failNames.includes(n))).toBe(true);
  });
});
