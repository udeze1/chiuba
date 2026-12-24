import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Task 6: risk flags and account freezes versus member behaviour. ISOLATED.
//   administrative security event  (freeze, unfreeze, open risk flag, flag resolved)   -> NO behavioural signal, ever
//   unresolved allegation          (recorded, awaiting confirmation, conflict, unresolved) -> NO behavioural signal
//   confirmed member finding       (record + independent confirm, or a senior resolution to member) -> ONE negative signal, linked to its finding
//   overturned finding             (withdrawn / corrected)                                  -> the signal row stays, but is not current conduct (stage3b-metrics-behaviour)
const emitted: any[] = []; const found: any[] = [];
vi.mock("../../src/lib/failureAttribution", async () => ({ ...(await vi.importActual<any>("../../src/lib/failureAttribution")), emitSignalIfMemberCaused: async (_e: any, args: any) => { emitted.push(args); }, loadFailureAttributions: async () => found }));
vi.mock("../../src/lib/security", async () => ({ ...(await vi.importActual<any>("../../src/lib/security")), logAdminAction: async () => undefined }));
vi.mock("../../src/lib/obligationExemptions", async () => ({ loadObligationExemptions: async () => [], recordObligationExemption: async () => ({ ok: true }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => `rule:${String(k)}` }) }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: () => ({ select: () => { const c: any = { eq: () => c, order: () => c, limit: async () => ({ data: [{ id: "event-1" }], error: null }) }; return c; } }) } }));
import { emitMemberSignal } from "../../src/lib/attributionAuthority";
import { deriveAttribution } from "../../src/lib/failureAttribution";

const EV = { independent_fact: "x", fact_source: "y" };
const rec = (id: number, type: string, by = "A"): any => ({ id, transaction_id: "s1", subject_type: type, action: "record", cause: "member", basis: "b", evidence: EV, recorded_by: by, recorded_at: "2026-11-01T10:00:00Z" });
const conf = (id: number, of: number, type: string): any => ({ id, transaction_id: "s1", subject_type: type, action: "confirm", confirms_id: of, cause: "member", basis: "c", evidence: EV, recorded_by: "B", recorded_at: "2026-11-01T11:00:00Z" });
beforeEach(() => { emitted.length = 0; });

describe("unresolved allegations never emit; a confirmed finding emits once, linked to its subject", () => {
  for (const type of ["risk_flag", "account_freeze", "transaction"] as const) {
    it(`${type}: a recorded-only allegation (awaiting confirmation) charges nothing and emits nothing`, async () => {
      const d = deriveAttribution([rec(1, type)]); expect(d).toMatchObject({ status: "awaiting_confirmation", chargesMember: false });
      expect(await emitMemberSignal(d, "s1", type, "u1")).toMatch(/not emitted/); expect(emitted).toHaveLength(0);
    });
    it(`${type}: a confirmed member finding emits ONE negative signal; the link is a transactionId for a transaction, a "<type>|<id>" scope otherwise`, async () => {
      const d = deriveAttribution([rec(1, type), conf(2, 1, type)]); expect(d.chargesMember).toBe(true);
      expect(await emitMemberSignal(d, "s1", type, "u1")).toBe("emitted"); expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({ userId: "u1", signalDirection: "negative", eventId: "event-1" });
      if (type === "transaction") { expect(emitted[0].transactionId).toBe("s1"); expect(emitted[0].idempotencyScope).toBeUndefined(); } else { expect(emitted[0].idempotencyScope).toBe(`${type}|s1`); expect(emitted[0].transactionId).toBeUndefined(); }
    });
  }
  it("a CONFLICT (member vs a non-member cause) emits nothing until a senior reviewer resolves it, and a non-member resolution emits nothing at all", async () => {
    const conflict = [rec(1, "risk_flag"), conf(2, 1, "risk_flag"), { id: 3, transaction_id: "s1", subject_type: "risk_flag", action: "record", cause: "platform", basis: "p", evidence: { internal_error_ref: "E" }, recorded_by: "P", recorded_at: "2026-11-01T12:00:00Z" }];
    expect(deriveAttribution(conflict)).toMatchObject({ status: "conflict", chargesMember: false }); expect(await emitMemberSignal(deriveAttribution(conflict), "s1", "risk_flag", "u1")).toMatch(/not emitted/);
    const resolvedNonMember = [...conflict, { id: 4, transaction_id: "s1", subject_type: "risk_flag", action: "resolve", cause: "platform", basis: "r", reason: "platform fault", evidence: { internal_error_ref: "E" }, recorded_by: "R", recorded_at: "2026-11-01T13:00:00Z" }];
    expect(deriveAttribution(resolvedNonMember).chargesMember).toBe(false); expect(await emitMemberSignal(deriveAttribution(resolvedNonMember), "s1", "risk_flag", "u1")).toMatch(/not emitted/); expect(emitted).toHaveLength(0);
  });
  it("an 'unresolved' placeholder record and a member record without evidence never charge anyone", () => {
    expect(deriveAttribution([{ ...rec(1, "account_freeze"), cause: "unresolved", evidence: {} }]).chargesMember).toBe(false);
    expect(deriveAttribution([{ ...rec(1, "account_freeze"), evidence: {} }, { ...conf(2, 1, "account_freeze"), evidence: {} }]).chargesMember).toBe(false);
  });
});

describe("administrative security events emit no behavioural signal (source guard over the real routes)", () => {
  const admin = fs.readFileSync(path.join(__dirname, "..", "..", "src", "routes", "admin.ts"), "utf8").replace(/\r\n/g, "\n");
  const section = (start: string) => { const i = admin.indexOf(start); if (i < 0) throw new Error("route not found: " + start); const j = admin.indexOf("\nrouter.", i + 10); return admin.slice(i, j < 0 ? undefined : j); };
  for (const route of ['router.post("/users/:userId/freeze"', 'router.post("/users/:userId/unfreeze"']) {
    it(`${route} writes the audit row and the event but calls emitSignal nowhere`, () => { const s = section(route); expect(s).toMatch(/logAdminAction|emitEvent/); expect(/emitSignal\s*\(/.test(s.replace(/\/\/.*$/gm, ""))).toBe(false); });
  }
  it("the risk-flag create and resolve routes emit no behavioural signal either (the only signal in the fraud-flag resolve route is the D7-withheld administrative outcome)", () => {
    const flags = admin.split("\n").map((l, i) => ({ l, i })).filter(x => /router\.(post|patch|put)\(".*(risk-flag|risk_flag)/.test(x.l));
    for (const f of flags) { const s = section(f.l.slice(0, f.l.indexOf(",") > 0 ? f.l.indexOf(",") : undefined)); expect(/emitSignal\s*\(/.test(s.replace(/\/\/.*$/gm, "")), f.l).toBe(false); }
    const administrative = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "administrativeOutcomes.ts"), "utf8");
    expect(administrative).toContain("a1b2c3d4-0020-0000-0000-000000000020");   // fraud-flag-resolved: withheld at the source
  });
  it("the signal row for a risk-flag/freeze finding carries a key built from the scope (de-duplicating and linkable)", () => {
    const s = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "signals.ts"), "utf8"); expect(s).toContain("params.idempotencyScope");
    expect(s).toContain("`${params.idempotencyScope}:${params.ruleId}:${params.userId}`");
  });
});
