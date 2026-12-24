import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// W32 (founder-approved): duplicate sanctions-case prevention in lib/sanctionsScreening.ts. The REAL module over a STATEFUL fake of fraud_flags / aml_cases (filters eq/in, ids, an artificial delay on reads
// and writes so concurrent screenings genuinely interleave). SIMULATED: no database, no provider, no delivery. Cross-INSTANCE concurrency needs a database unique index and is NOT shown here.
type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  tables: { fraud_flags: [] as Row[], aml_cases: [] as Row[] } as Record<string, Row[]>, nextId: 1, strs: [] as unknown[], audits: [] as Row[],
  matches: [{ listName: "OFAC", matchedName: "A PERSON", matchScore: 97 }] as { listName: string; matchedName: string; matchScore: number }[], ref: "REF-1", readError: false, dbUnique: false, blindLookup: false,
}));
vi.mock("../../src/lib/supabase", () => {
  const delay = () => new Promise(r => setTimeout(r, 2));
  const from = (t: string) => {
    const filters: [string, string, unknown][] = []; let insertRow: Row | null = null;
    const exec = async () => {
      await delay();
      if (insertRow && h.dbUnique) {   // the PROPOSED partial unique indexes, emulated
        const k = insertRow.metadata?.matchKey, open = t === "aml_cases" ? ["open", "investigating", "escalated"] : ["open"], st = t === "aml_cases" ? insertRow.case_status : insertRow.status;
        if (k && open.includes(st) && (h.tables[t] ?? []).some(x => x.user_id === insertRow!.user_id && x.metadata?.matchKey === k && open.includes(t === "aml_cases" ? x.case_status : x.status))) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
      }
      if (insertRow) { const r = { id: `${t}-${h.nextId++}`, ...insertRow }; (h.tables[t] ??= []).push(r); return { data: { id: r.id }, error: null }; }
      if (h.blindLookup) return { data: [], error: null };
      if (h.readError) return { data: null, error: { message: "read failed" } };
      return { data: (h.tables[t] ?? []).filter(r => filters.every(([k, op, v]) => (op === "eq" ? r[k] === v : (v as unknown[]).includes(r[k])))), error: null };
    };
    const q: Record<string, any> = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => exec().then(res, rej);
      if (m === "insert") return (row: Row) => { insertRow = row; return q; };
      if (m === "eq") return (k: string, v: unknown) => { filters.push([k, "eq", v]); return q; };
      if (m === "in") return (k: string, v: unknown[]) => { filters.push([k, "in", v]); return q; };
      if (m === "single" || m === "maybeSingle") return () => exec();
      return () => q;
    } }); return q;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/sanctions", async (orig) => ({ ...(await orig<typeof import("../../src/lib/sanctions")>()), getSanctionsProvider: () => ({ screenIndividual: async () => ({ success: true, mode: "mock", result: "match", riskLevel: "critical", matches: h.matches, providerReference: h.ref }) }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: Row) => { h.audits.push(a); }, generateStr: async (a: unknown) => { h.strs.push(a); } }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => ({ reachedAnyone: true }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/fraud", () => ({ recomputeRiskProfile: async () => undefined }));
import { runSanctionsScreening, resetSanctionsPagingForTests, sanctionsMatchKey } from "../../src/lib/sanctionsScreening";

const flush = () => new Promise(r => setTimeout(r, 40));
const counts = () => ({ flags: h.tables.fraud_flags.length, cases: h.tables.aml_cases.length, strs: h.strs.length });
beforeEach(() => { h.tables = { fraud_flags: [], aml_cases: [] }; h.nextId = 1; h.strs = []; h.audits = []; h.readError = false; h.dbUnique = false; h.blindLookup = false; h.ref = "REF-1"; h.matches = [{ listName: "OFAC", matchedName: "A PERSON", matchScore: 97 }]; resetSanctionsPagingForTests(); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });
const screen = (u = "u1") => runSanctionsScreening(u, "Ada Obi");

describe("1. repeated screening of the same unresolved match", () => {
  it("opens one flag, one case and one STR draft however many times the customer is screened; the customer is held every time", async () => {
    for (let i = 0; i < 4; i++) { const o = await screen(); expect(o).toMatchObject({ cleared: false, outcome: "match" }); }
    await flush(); expect(counts()).toEqual({ flags: 1, cases: 1, strs: 1 });
  });
  it("a changed score or provider reference is still the SAME match", async () => {
    await screen(); h.matches = [{ listName: "OFAC", matchedName: "A PERSON", matchScore: 88 }]; h.ref = "REF-2"; await screen(); await flush();
    expect(counts()).toEqual({ flags: 1, cases: 1, strs: 1 });
  });
  it("every undecided status counts as unresolved (open, investigating, escalated)", async () => {
    for (const st of ["investigating", "escalated"]) {
      h.tables = { fraud_flags: [], aml_cases: [] }; h.strs = []; await screen(); h.tables.aml_cases[0].case_status = st; await screen(); await flush();
      expect(counts(), st).toEqual({ flags: 1, cases: 1, strs: 1 });
    }
  });
  it("original evidence, audit history and the existing case decisions are not touched; the suppression is itself audited with identifiers only", async () => {
    await screen(); const before = JSON.stringify(h.tables.aml_cases[0]); const flagBefore = JSON.stringify(h.tables.fraud_flags[0]);
    h.matches = [{ listName: "OFAC", matchedName: "A PERSON", matchScore: 50 }]; await screen(); await flush();
    expect(JSON.stringify(h.tables.aml_cases[0])).toBe(before); expect(JSON.stringify(h.tables.fraud_flags[0])).toBe(flagBefore);
    const dup = h.audits.filter(a => a.action === "sanctions_match_duplicate_suppressed"); expect(dup).toHaveLength(1);
    expect(dup[0].metadata).toMatchObject({ existingCaseId: h.tables.aml_cases[0].id }); expect(JSON.stringify(dup)).not.toContain("A PERSON");
    expect(h.audits.filter(a => a.action === "sanctions_screening_matched")).toHaveLength(2);   // each screening is still audited as before
  });
  it("a customer whose earlier case predates the match key is still recognised from its evidence text", async () => {
    h.tables.aml_cases.push({ id: "legacy", user_id: "u1", case_status: "open", metadata: { source: "sanctions_screening", evidence: ['Matched "A PERSON" on OFAC (91% confidence)'] } });
    h.tables.fraud_flags.push({ id: "legacy-f", user_id: "u1", flag_type: "sanctions_match", status: "open", metadata: { evidence: ['Matched "A PERSON" on OFAC (91% confidence)'] } });
    await screen(); await flush(); expect(counts()).toEqual({ flags: 1, cases: 1, strs: 0 });
  });
  it("a failed lookup never suppresses a case (a duplicate is better than a missed match)", async () => {
    await screen(); h.readError = true; await screen(); await flush(); expect(counts()).toEqual({ flags: 2, cases: 2, strs: 2 });
  });
});

describe("2. concurrent attempts for the same match", () => {
  it("ten simultaneous screenings of one customer produce exactly one flag, one case and one STR draft", async () => {
    await Promise.all(Array.from({ length: 10 }, () => screen())); await flush(); expect(counts()).toEqual({ flags: 1, cases: 1, strs: 1 });
  });
  it("simultaneous screenings of DIFFERENT customers are not serialised into each other: one case each", async () => {
    await Promise.all(["u1", "u2", "u3"].flatMap(u => [screen(u), screen(u)])); await flush(); expect(counts()).toEqual({ flags: 3, cases: 3, strs: 3 });
    expect(new Set(h.tables.aml_cases.map(c => c.user_id)).size).toBe(3);
  });
  it("a failure inside one attempt does not wedge the lock for the next", async () => {
    h.readError = true; await screen(); h.readError = false; await screen(); await screen(); await flush(); expect(h.tables.aml_cases.length).toBeLessThanOrEqual(2);
  });
});

describe("3. screening after an existing case is resolved", () => {
  it.each(["cleared", "closed"])("a case that is %s does not block a new one: the customer is reviewed again", async (st) => {
    await screen(); h.tables.aml_cases[0].case_status = st; h.tables.fraud_flags[0].status = "resolved"; await screen(); await flush();
    expect(counts()).toEqual({ flags: 2, cases: 2, strs: 2 }); expect(h.tables.aml_cases[0].case_status).toBe(st);   // the decided case is untouched
  });
  it("a decided case for the same match plus a still-undecided one: no further duplicate", async () => {
    await screen(); h.tables.aml_cases[0].case_status = "closed"; h.tables.fraud_flags[0].status = "resolved"; await screen(); await screen(); await flush();
    expect(counts()).toEqual({ flags: 2, cases: 2, strs: 2 });
  });
});

describe("4. genuinely distinct matches for the same customer", () => {
  it("a different matched name opens its own flag, case and STR draft; repeats of each then add nothing", async () => {
    await screen(); h.matches = [{ listName: "OFAC", matchedName: "ANOTHER PERSON", matchScore: 95 }]; await screen(); await screen(); h.matches = [{ listName: "OFAC", matchedName: "A PERSON", matchScore: 97 }]; await screen(); await flush();
    expect(counts()).toEqual({ flags: 2, cases: 2, strs: 2 });
  });
  it("the same name on a different list is a different match; a larger set of matches is a different match", async () => {
    await screen(); h.matches = [{ listName: "UN", matchedName: "A PERSON", matchScore: 97 }]; await screen();
    h.matches = [{ listName: "OFAC", matchedName: "A PERSON", matchScore: 97 }, { listName: "UN", matchedName: "A PERSON", matchScore: 97 }]; await screen(); await flush();
    expect(counts()).toEqual({ flags: 3, cases: 3, strs: 3 });
  });
  it("the key ignores order, case, spacing and duplicates but not content", () => {
    const a = sanctionsMatchKey([{ listName: "OFAC", matchedName: "A" }, { listName: "UN", matchedName: "B" }]);
    expect(sanctionsMatchKey([{ listName: " un ", matchedName: "b" }, { listName: "ofac", matchedName: "a" }, { listName: "OFAC", matchedName: "A" }])).toBe(a);
    expect(sanctionsMatchKey([{ listName: "OFAC", matchedName: "A" }])).not.toBe(a);
  });
});

describe("5. cross-server race: the database's unique indexes say another server already recorded the match", () => {
  it("a lookup that sees nothing (the other server has not committed yet) followed by a unique violation is 'already recorded': no failure page, no STR draft, no extra rows, audited", async () => {
    h.dbUnique = true; await screen(); expect(counts()).toEqual({ flags: 1, cases: 1, strs: 1 });
    h.blindLookup = true; const o = await screen(); await flush();
    expect(o).toMatchObject({ cleared: false, outcome: "match" }); expect(counts()).toEqual({ flags: 1, cases: 1, strs: 1 });
    expect(h.audits.filter(a => a.action === "sanctions_match_duplicate_suppressed" && a.metadata.viaDatabaseUniqueness === true)).toHaveLength(1);
    expect(h.audits.filter(a => a.action === "sanctions_screening_matched")).toHaveLength(2);
  });
  it("a unique violation is NOT logged as a failed recording (no 'could not be fully recorded' line)", async () => {
    const lines: string[] = []; vi.spyOn(console, "error").mockImplementation((...a) => { lines.push(a.map(String).join(" ")); });
    h.dbUnique = true; await screen(); h.blindLookup = true; await screen(); await flush(); expect(lines.join(" ")).not.toMatch(/could not be fully recorded/);
  });
  it("with the indexes in place a genuinely distinct match, and a match after a decided case, still open their own case", async () => {
    h.dbUnique = true; await screen(); h.matches = [{ listName: "OFAC", matchedName: "ANOTHER", matchScore: 90 }]; await screen();
    h.tables.aml_cases[0].case_status = "closed"; h.tables.fraud_flags[0].status = "resolved"; h.matches = [{ listName: "OFAC", matchedName: "A PERSON", matchScore: 97 }]; h.blindLookup = true; await screen(); await flush();
    expect(counts()).toEqual({ flags: 3, cases: 3, strs: 3 });
  });
});
