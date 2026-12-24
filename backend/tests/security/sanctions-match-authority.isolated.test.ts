import { describe, it, expect, vi, beforeEach } from "vitest";

// The AUTHORITATIVE "recorded sanctions match" (lib/fraud.ts hasRecordedSanctionsMatch), pinned directly. It is the one function the held-withdrawal release re-check and the FG-05 restricted-customer rule now both call
// (founder-approved correction, 10 December 2026). Contract: true = a match is recorded in EITHER source (a sanctions_checks row with result "match", or a fraud_flags row of type "sanctions_match"); false = both sources were
// read and neither holds a match; null = a source could not be read and no match was found in the other. Sanctions screening writes the fraud flag even when its check row could not be saved, which is why both sources count.
// The REAL function over a fake database (filters applied). NOT shown: the hosted tables.
const h = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, fail: new Set<string>() }));
vi.mock("../../src/lib/supabase", () => {
  const from = (t: string) => {
    const filters: ((r: any) => boolean)[] = [];
    const result = () => (h.fail.has(t) ? { data: null, error: { message: "simulated read failure" } } : { data: (h.tables[t] ?? []).filter(r => filters.every(f => f(r))), error: null });
    const q: any = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
      if (m === "eq") return (c: string, v: unknown) => { filters.push(r => r[c] === v); return q; };
      return () => q;
    } });
    return q;
  };
  return { supabase: { from } };
});
import { hasRecordedSanctionsMatch } from "../../src/lib/fraud";

beforeEach(() => { h.tables = { sanctions_checks: [], fraud_flags: [] }; h.fail = new Set(); });
const check = (user_id: string, result: string) => h.tables.sanctions_checks.push({ user_id, result });
const flag = (user_id: string, flag_type: string) => h.tables.fraud_flags.push({ user_id, flag_type });

describe("hasRecordedSanctionsMatch: both sources", () => {
  it("a match in a sanctions check row -> true", async () => { check("u1", "match"); expect(await hasRecordedSanctionsMatch("u1")).toBe(true); });
  it("a sanctions_match fraud flag -> true", async () => { flag("u1", "sanctions_match"); expect(await hasRecordedSanctionsMatch("u1")).toBe(true); });
  it("a fraud flag with NO check row (the screening could not save its row) -> true", async () => { flag("u1", "sanctions_match"); expect(h.tables.sanctions_checks).toHaveLength(0); expect(await hasRecordedSanctionsMatch("u1")).toBe(true); });
  it("matches in both sources -> true", async () => { check("u1", "match"); flag("u1", "sanctions_match"); expect(await hasRecordedSanctionsMatch("u1")).toBe(true); });
  it("no match in either source -> false (a no_match screening and an unrelated flag do not count)", async () => { check("u1", "no_match"); flag("u1", "velocity"); expect(await hasRecordedSanctionsMatch("u1")).toBe(false); });
  it("another customer's match is not this customer's", async () => { check("u2", "match"); flag("u2", "sanctions_match"); expect(await hasRecordedSanctionsMatch("u1")).toBe(false); });
});

describe("hasRecordedSanctionsMatch: unreadable sources (null = unknown; callers must treat it as a match)", () => {
  it.each(["sanctions_checks", "fraud_flags"])("%s unreadable, nothing found in the other -> null", async (t) => { h.fail.add(t); expect(await hasRecordedSanctionsMatch("u1")).toBeNull(); });
  it("both unreadable -> null", async () => { h.fail.add("sanctions_checks"); h.fail.add("fraud_flags"); expect(await hasRecordedSanctionsMatch("u1")).toBeNull(); });
  it("one source unreadable but the OTHER holds a match -> true (a known match is never hidden by a read failure)", async () => {
    h.fail.add("sanctions_checks"); flag("u1", "sanctions_match"); expect(await hasRecordedSanctionsMatch("u1")).toBe(true);
    h.fail.clear(); h.fail.add("fraud_flags"); check("u1", "match"); expect(await hasRecordedSanctionsMatch("u1")).toBe(true);
  });
});
