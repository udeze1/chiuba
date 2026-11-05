import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B R2 (I-13): confirming a member's responsibility and resolving an attribution conflict require an EXPLICIT permission key; a wildcard admin role does not satisfy them.
// Recording a suspected cause is unchanged. ISOLATED (verification levels 1-2): in-memory stand-in for the unapplied table; nothing here is database verification.
const emitted: any[] = [];
vi.mock("../../src/lib/signals", () => ({ emitSignal: async (a: any) => { emitted.push(a); }, RULES: new Proxy({}, { get: (_t, k) => `rule:${String(k)}` }) }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { hasPermission, hasExplicitPermission } from "../../src/lib/security";
import { recordStep, confirmStep, resolveStep } from "../../src/lib/attributionAuthority";
import { resetAll, fakeSupabase } from "../helpers/fakeMoney";

let rows: any[] = []; let nextId = 1;
const realFrom = (fakeSupabase as any).from.bind(fakeSupabase);
beforeEach(() => {
  resetAll(); emitted.length = 0; rows = []; nextId = 1;
  (fakeSupabase as any).from = (t: string) => {
    if (t !== "failure_attributions") return realFrom(t);
    return {
      insert: (row: any) => { const dup = rows.some(r => r.idempotency_key === row.idempotency_key); const res = dup ? { data: null, error: { code: "23505", message: "dup" } } : (() => { const r = { id: nextId++, recorded_at: new Date(2026, 10, 4, 10, 0, nextId).toISOString(), action: "record", reason: null, confirms_id: null, ...row }; rows.push(r); return { data: { id: r.id }, error: null }; })(); const p: any = Promise.resolve(res); p.select = () => ({ maybeSingle: async () => res }); return p; },
      select: () => { const f: Record<string, any> = {}; const q: any = { eq: (k: string, v: any) => { f[k] = v; return q; }, order: () => q, then: (ok: any, bad: any) => Promise.resolve({ data: rows.filter(r => Object.entries(f).every(([k, v]) => r[k] === v)), error: null }).then(ok, bad) }; return q; },
    };
  };
});
const WILD = { permissions: { "*": true } }, ALL = { permissions: { all: true } };
const only = (...k: string[]) => ({ permissions: Object.fromEntries(k.map(x => [x, true])) });
const MEM = { independent_fact: "balance below the amount", fact_source: "ledger snapshot" }, PROV = { provider_incident_ref: "INC-1" };

describe("hasExplicitPermission", () => {
  it("requires the key to be exactly true on the role; the wildcard and 'all' flags never satisfy it", () => {
    expect(hasExplicitPermission(only("confirm_failure_attribution"), "confirm_failure_attribution")).toBe(true);
    expect(hasExplicitPermission(WILD, "confirm_failure_attribution")).toBe(false); expect(hasExplicitPermission(ALL, "confirm_failure_attribution")).toBe(false);
    expect(hasExplicitPermission({ permissions: { confirm_failure_attribution: false } }, "confirm_failure_attribution")).toBe(false);
    expect(hasExplicitPermission(null, "x")).toBe(false); expect(hasExplicitPermission(undefined, "x")).toBe(false); expect(hasExplicitPermission({ permissions: {} }, "x")).toBe(false);
  });
  it("the ordinary hasPermission still lets a wildcard through (every other admin route is unchanged)", () => {
    expect(hasPermission(WILD, "freeze_user")).toBe(true); expect(hasPermission(ALL, "freeze_user")).toBe(true);
  });
});

describe("confirming and resolving need the explicit key", () => {
  it("a wildcard role cannot confirm a member finding, even when it is a different person from the recorder; nothing is written and no signal is emitted", async () => {
    const rec: any = await recordStep({ role: only("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "member", basis: "balance too low", evidence: MEM });
    const before = rows.length;
    for (const role of [WILD, ALL]) {
      const r = await confirmStep({ role, actorId: "b", recordId: rec.data.id, subjectId: "t1", evidence: MEM, userIdForSignal: "m" });
      expect(r).toMatchObject({ ok: false, status: 403 }); expect((r as any).error).toMatch(/wildcard role does not satisfy it/);
    }
    expect(rows.length).toBe(before); expect(emitted).toHaveLength(0);
  });
  it("a role holding the explicit key can confirm (a different person), once", async () => {
    const rec: any = await recordStep({ role: only("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "member", basis: "balance too low", evidence: MEM });
    const ok: any = await confirmStep({ role: only("confirm_failure_attribution"), actorId: "b", recordId: rec.data.id, subjectId: "t1", evidence: MEM, userIdForSignal: "m" });
    expect(ok.ok).toBe(true); expect(ok.data.derived).toMatchObject({ status: "confirmed", chargesMember: true });
  });
  it("the explicit key does not remove the person rules: nobody confirms their own record", async () => {
    const rec: any = await recordStep({ role: only("record_failure_cause", "confirm_failure_attribution"), actorId: "a", subjectId: "t1", cause: "member", basis: "x", evidence: MEM });
    expect(await confirmStep({ role: only("record_failure_cause", "confirm_failure_attribution"), actorId: "a", recordId: rec.data.id, subjectId: "t1", evidence: MEM })).toMatchObject({ ok: false, status: 403 });
  });
  it("a wildcard role cannot resolve a conflict; the explicit key can", async () => {
    await recordStep({ role: only("record_failure_cause"), actorId: "a", subjectId: "t2", cause: "provider", basis: "p", evidence: PROV });
    await recordStep({ role: only("record_failure_cause"), actorId: "b", subjectId: "t2", cause: "platform", basis: "q", evidence: { internal_error_ref: "E" } });
    expect(await resolveStep({ role: WILD, actorId: "boss", subjectId: "t2", cause: "platform", reason: "logs", evidence: { internal_error_ref: "E" } })).toMatchObject({ ok: false, status: 403 });
    expect(await resolveStep({ role: ALL, actorId: "boss", subjectId: "t2", cause: "platform", reason: "logs", evidence: { internal_error_ref: "E" } })).toMatchObject({ ok: false, status: 403 });
    const r: any = await resolveStep({ role: only("resolve_attribution_conflict"), actorId: "boss", subjectId: "t2", cause: "platform", reason: "logs confirm the platform error", evidence: { internal_error_ref: "E" } });
    expect(r.ok).toBe(true); expect(r.data.derived).toMatchObject({ status: "resolved", cause: "platform" });
  });
  it("recording a cause now needs the EXPLICIT record key too: a wildcard role no longer satisfies it (Stage 3B D9)", async () => {
    expect(await recordStep({ role: only("record_failure_cause"), actorId: "a", subjectId: "t3", cause: "provider", basis: "p", evidence: PROV })).toMatchObject({ ok: true });
    expect(await recordStep({ role: WILD, actorId: "a", subjectId: "t4", cause: "provider", basis: "p", evidence: PROV })).toMatchObject({ ok: false, status: 403 });
    expect(await recordStep({ role: only("confirm_failure_attribution"), actorId: "a", subjectId: "t5", cause: "provider", basis: "p", evidence: PROV })).toMatchObject({ ok: false, status: 403 });
  });
});

describe("source guards", () => {
  const auth = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "attributionAuthority.ts"), "utf8");
  it("record, confirm and resolve ALL use hasExplicitPermission; the wildcard-satisfied hasPermission is not used by the attribution authority at all", () => {
    expect(auth).toMatch(/hasExplicitPermission\(p\.role, ATTRIBUTION_PERMISSIONS\.confirm\)/); expect(auth).toMatch(/hasExplicitPermission\(p\.role, ATTRIBUTION_PERMISSIONS\.resolve\)/);
    expect(auth).toMatch(/hasExplicitPermission\(p\.role, ATTRIBUTION_PERMISSIONS\.record\)/); expect(auth).not.toMatch(/[^t]hasPermission\(/);
    expect(auth).not.toMatch(/hasPermission\(p\.role, ATTRIBUTION_PERMISSIONS\.(confirm|resolve)\)/);
  });
});
