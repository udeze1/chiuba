import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Task 1: the application half of the compare-and-set for conflict resolution. ISOLATED (scripted database); the database half is proved on a real PostgreSQL (localdb/stage3b-http).
let rows: any[] = []; const inserts: any[] = []; const audits: any[] = []; let insertPlan: Array<{ error: any } > = [];
vi.mock("../../src/lib/failureAttribution", async () => ({ ...(await vi.importActual<any>("../../src/lib/failureAttribution")), loadFailureAttributions: async () => rows }));
vi.mock("../../src/lib/security", async () => ({ ...(await vi.importActual<any>("../../src/lib/security")), logAdminAction: async (a: any) => { audits.push(a); } }));
vi.mock("../../src/lib/auditReliable", () => ({ newAuditKey: () => "adm:test-key", auditBestEffort: async (a: any) => { audits.push(a); }, auditAsync: () => undefined, auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined }));
vi.mock("../../src/lib/obligationExemptions", async () => ({ loadObligationExemptions: async () => [], recordObligationExemption: async () => ({ ok: true }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => `rule:${String(k)}` }) }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => ({
  insert: async (v: any) => { inserts.push({ t, v }); return insertPlan.shift() ?? { error: null }; },
  select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }), order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
}) } }));
import { resolveStep } from "../../src/lib/attributionAuthority";

const EV = { independent_fact: "x", fact_source: "y" }; const PROV = { provider_incident_ref: "I" };
const conflictRows = () => [
  { id: 10, transaction_id: "t1", action: "record", cause: "provider", basis: "p", evidence: PROV, recorded_by: "A", recorded_at: "2026-11-01T10:00:00Z" },
  { id: 11, transaction_id: "t1", action: "record", cause: "member", basis: "m", evidence: EV, recorded_by: "A2", recorded_at: "2026-11-01T10:05:00Z" },
  { id: 12, transaction_id: "t1", action: "confirm", confirms_id: 11, cause: "member", basis: "c", evidence: EV, recorded_by: "B", recorded_at: "2026-11-01T10:10:00Z" },
];
const HOLDER = { permissions: { resolve_attribution_conflict: true } };
const call = (extra: any = {}) => resolveStep({ role: HOLDER, actorId: "R", subjectId: "t1", cause: "provider", reason: "provider incident covers it", evidence: PROV, ...extra });
beforeEach(() => { rows = conflictRows(); inserts.length = 0; audits.length = 0; insertPlan = []; });

describe("resolveStep compare-and-set (application side)", () => {
  it("the resolution carries the LATEST row id the reviewer saw (loaded state), or the id they sent", async () => {
    expect(await call()).toMatchObject({ ok: true }); expect(inserts[0].v.conflict_basis_id).toBe(12);
    inserts.length = 0; expect(await call({ basisId: 12 })).toMatchObject({ ok: true }); expect(inserts[0].v.conflict_basis_id).toBe(12);
    inserts.length = 0; await call({ basisId: 11 }); expect(inserts[0].v.conflict_basis_id).toBe(11);   // a stale basis is sent as given: the DATABASE refuses it
  });
  it("a database refusal for staleness (40001) or a lost race (23505) is an explicit 409 for the loser, never a 500, and the attempt is kept in the audit trail", async () => {
    for (const code of ["40001", "23505"]) {
      audits.length = 0; insertPlan = [{ error: { code, message: "x" } }];
      const r = await call({ cause: "platform", evidence: { internal_error_ref: "E" } }); expect(r).toMatchObject({ ok: false, status: 409 }); expect((r as any).error).toMatch(/Another reviewer changed or resolved/);
      expect(audits).toHaveLength(1); expect(audits[0]).toMatchObject({ actionType: "failure_attribution_resolution_lost_race", actorId: "R", metadata: expect.objectContaining({ attempted_cause: "platform", db_code: code, basis_id: 12 }) });
    }
  });
  it("any other database error stays a 500 (not disguised as a conflict) and is not audited as a lost race", async () => {
    insertPlan = [{ error: { code: "XX000", message: "boom" } }]; expect(await call()).toMatchObject({ ok: false, status: 500 }); expect(audits).toHaveLength(0);
  });
  it("where the migration is NOT applied (column missing) it falls back once to the earlier insert and still succeeds; no other error triggers a retry", async () => {
    insertPlan = [{ error: { code: "42703", message: 'column "conflict_basis_id" of relation "failure_attributions" does not exist' } }];
    expect(await call()).toMatchObject({ ok: true }); expect(inserts).toHaveLength(2); expect(inserts[0].v).toHaveProperty("conflict_basis_id"); expect(inserts[1].v).not.toHaveProperty("conflict_basis_id");
    inserts.length = 0; insertPlan = [{ error: { code: "XX000", message: "something else entirely" } }]; await call(); expect(inserts).toHaveLength(1);
  });
  it("unchanged protections: wildcard/unassigned refused, nothing-to-resolve and reason/evidence rules still apply", async () => {
    expect(await resolveStep({ role: { permissions: { "*": true } }, actorId: "R", subjectId: "t1", cause: "provider", reason: "r", evidence: PROV })).toMatchObject({ ok: false, status: 403 });
    expect(await call({ reason: " " })).toMatchObject({ ok: false, status: 400 }); expect(await call({ evidence: {} })).toMatchObject({ ok: false, status: 400 });
    rows = [conflictRows()[0]]; expect(await call()).toMatchObject({ ok: false, status: 409 }); expect(inserts).toHaveLength(0);
  });
  it("the person who took part in the member finding still cannot resolve to member", async () => {
    expect(await call({ actorId: "B", cause: "member", evidence: EV })).toMatchObject({ ok: false, status: 403 });
  });
});

describe("migration file hygiene (4th migration)", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261104120000_attribution_resolution_compare_and_set.sql"), "utf8");
  it("is marked not applied, carries its rollback, keeps the table append-only (no row UPDATE/DELETE, no trigger drop) and adds the unique state index and the 40001 guard", () => {
    expect(sql).toMatch(/NOT APPLIED to Chiuba-dev/); expect(sql).toMatch(/ROLLBACK/); expect(sql).toMatch(/uq_fa_one_resolve_per_state/); expect(sql).toMatch(/ERRCODE = 'serialization_failure'/); expect(sql).toMatch(/NOT VALID/);
    const code = sql.replace(/^--.*$/gm, ""); expect(/\b(UPDATE public|DELETE FROM|TRUNCATE|DROP TRIGGER|DISABLE TRIGGER)\b/i.test(code)).toBe(false); expect(/GRANT|REVOKE/i.test(code)).toBe(false);
  });
});
