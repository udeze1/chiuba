import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B D2 (F-DB-3): append-only withdrawal / correction of an overturned member finding. ISOLATED (pure derivation + a scripted insert). The real-engine behaviour of the table is covered by
// the local PostgreSQL verification (docs/stage3-review/STAGE3_FOLLOWUP Part VII).
let rows: any[] = []; let insertResult: any = { data: { id: 1 }, error: null }; const inserts: any[] = [];
vi.mock("../../src/lib/failureAttribution", async () => ({ ...(await vi.importActual<any>("../../src/lib/failureAttribution")), loadFailureAttributions: async () => rows }));
vi.mock("../../src/lib/security", async () => ({ ...(await vi.importActual<any>("../../src/lib/security")), logAdminAction: async () => undefined }));
vi.mock("../../src/lib/auditReliable", () => ({ newAuditKey: () => "adm:test-key", auditBestEffort: async () => undefined, auditAsync: () => undefined, auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => ({
  insert: (v: any) => { inserts.push({ t, v }); return { select: () => ({ maybeSingle: async () => insertResult }) }; },
  select: () => ({ in: () => ({ order: async () => ({ data: [], error: null }) }) }),
}) } }));
import { effectiveAttribution, correctStep, CORRECTION_PERMISSION, type CorrectionRow } from "../../src/lib/attributionCorrections";
import { deriveAttribution } from "../../src/lib/failureAttribution";
import { hasExplicitPermission } from "../../src/lib/security";

const EV = { independent_fact: "ledger shows funds available", fact_source: "ledger" };
const PROV = { provider_incident_ref: "ref-1" };
const t0 = "2026-11-01T10:00:00Z";
const rec = (id: number, by = "A", tx = "t1"): any => ({ id, transaction_id: tx, action: "record", cause: "member", basis: "b", evidence: EV, recorded_by: by, recorded_at: t0 });
const conf = (id: number, of: number, by = "B", tx = "t1"): any => ({ id, transaction_id: tx, action: "confirm", confirms_id: of, cause: "member", basis: "c", evidence: EV, recorded_by: by, recorded_at: "2026-11-01T11:00:00Z" });
const corr = (o: Partial<CorrectionRow>): CorrectionRow => ({ attribution_id: 1, kind: "withdrawn", reason: "overturned on appeal", recorded_by: "C", recorded_at: "2026-11-02T10:00:00Z", ...o });
const confirmed = () => [rec(1), conf(2, 1)];
const WILD = { permissions: { "*": true } }; const HOLDER = { permissions: { [CORRECTION_PERMISSION]: true } };
beforeEach(() => { rows = confirmed(); insertResult = { data: { id: 7 }, error: null }; inserts.length = 0; });

describe("effective versus original", () => {
  it("no correction: effective equals original; a confirmed member finding charges the member", () => {
    const e = effectiveAttribution(confirmed(), []); expect(e.original.chargesMember).toBe(true); expect(e.effective).toEqual(e.original); expect(e.overturned).toBe(false);
  });
  it("withdrawal: the original still says member-confirmed (audit), the effective assessment no longer charges the member and is unresolved", () => {
    const input = confirmed(); const snapshot = JSON.stringify(input);
    const e = effectiveAttribution(input, [corr({ id: 1, attribution_id: 1 })]);
    expect(e.original).toMatchObject({ status: "confirmed", cause: "member", chargesMember: true });
    expect(e.effective).toMatchObject({ chargesMember: false, cause: "unresolved" }); expect(e.overturned).toBe(true); expect(e.correction).toMatchObject({ kind: "withdrawn", reason: "overturned on appeal" });
    expect(JSON.stringify(input)).toBe(snapshot);   // nothing mutated
  });
  it("a correction may point at the confirm row as well as the record", () => {
    expect(effectiveAttribution(confirmed(), [corr({ id: 1, attribution_id: 2 })]).effective.chargesMember).toBe(false);
  });
  it("correction to a provider cause WITH its evidence: the provider cause takes effect (and is not member conduct); WITHOUT evidence: withdrawn, nothing established", () => {
    const ok = effectiveAttribution(confirmed(), [corr({ id: 1, kind: "corrected", new_cause: "provider", evidence: PROV })]);
    expect(ok.effective).toMatchObject({ cause: "provider", chargesMember: false }); expect(ok.original.cause).toBe("member");
    const bad = effectiveAttribution(confirmed(), [corr({ id: 1, kind: "corrected", new_cause: "provider", evidence: {} })]);
    expect(bad.effective).toMatchObject({ chargesMember: false, cause: "unresolved" }); expect(bad.ignored.join(" ")).toMatch(/lacks its required evidence/);
  });
  it("repeated corrections: only the end of the supersede chain applies; an ambiguous chain applies nothing", () => {
    const chain = [corr({ id: 1, kind: "corrected", new_cause: "provider", evidence: PROV }), corr({ id: 2, kind: "corrected", new_cause: "platform", evidence: { internal_error_ref: "inc-9" }, supersedes_id: 1, recorded_at: "2026-11-03T10:00:00Z" })];
    expect(effectiveAttribution(confirmed(), chain).effective.cause).toBe("platform");
    const ambiguous = [corr({ id: 1, kind: "corrected", new_cause: "provider", evidence: PROV }), corr({ id: 2, kind: "corrected", new_cause: "platform", evidence: { internal_error_ref: "x" }, recorded_at: "2026-11-03T10:00:00Z" })];
    const a = effectiveAttribution(confirmed(), ambiguous); expect(a.overturned).toBe(false); expect(a.effective.chargesMember).toBe(true); expect(a.ignored.join(" ")).toMatch(/ambiguous/);
  });
  it("a withdrawal wins over later corrections of the same finding", () => {
    const e = effectiveAttribution(confirmed(), [corr({ id: 1 }), corr({ id: 2, kind: "corrected", new_cause: "provider", evidence: PROV, recorded_at: "2026-11-03T10:00:00Z" })]);
    expect(e.effective.cause).toBe("unresolved"); expect(e.ignored.join(" ")).toMatch(/ignored because the finding was withdrawn/);
  });
  it("a correction of an UNCONFIRMED member record changes nothing (it never counted)", () => {
    const e = effectiveAttribution([rec(1)], [corr({ id: 1 })]); expect(e.original.chargesMember).toBe(false); expect(e.overturned).toBe(false);
  });
  it("a correction of one subject's finding never touches another subject", () => {
    const other = [rec(10, "A", "t2"), conf(11, 10, "B", "t2")]; const e = effectiveAttribution(other, [corr({ id: 1, attribution_id: 1 })]);
    expect(e.effective.chargesMember).toBe(true);
  });
  it("no positive signal / no offset: the module never imports or calls emitSignal", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "attributionCorrections.ts"), "utf8");
    expect(/emitSignal|signalDirection|"positive"/.test(src.replace(/\/\/.*$/gm, ""))).toBe(false);
  });
  it("determinism: the same inputs give the same output (history is reproducible)", () => {
    const c = [corr({ id: 1 })]; expect(effectiveAttribution(confirmed(), c)).toEqual(effectiveAttribution(confirmed(), c));
    expect(deriveAttribution(confirmed())).toEqual(effectiveAttribution(confirmed(), c).original);
  });
});

describe("correctStep: permission, validation, duplicates", () => {
  const base = { actorId: "C", subjectId: "t1", attributionId: 1, kind: "withdrawn" as const, reason: "appeal upheld" };
  it("unauthorised: no role, an empty role, a wildcard role and the record/confirm/resolve keys are all refused before anything is written", async () => {
    for (const role of [null, { permissions: {} }, WILD, { permissions: { all: true } }, { permissions: { confirm_failure_attribution: true, record_failure_cause: true, resolve_attribution_conflict: true } }, { permissions: { [CORRECTION_PERMISSION]: "true" as any } }])
      expect(await correctStep({ ...base, role })).toMatchObject({ ok: false, status: 403 });
    expect(inserts.length).toBe(0); expect(hasExplicitPermission(WILD, CORRECTION_PERMISSION)).toBe(false);
  });
  it("validation: a reason is required; a correction needs a non-member cause; a withdrawal has none", async () => {
    expect(await correctStep({ ...base, role: HOLDER, reason: "  " })).toMatchObject({ ok: false, status: 400 });
    expect(await correctStep({ ...base, role: HOLDER, kind: "corrected" })).toMatchObject({ ok: false, status: 400 });
    expect(await correctStep({ ...base, role: HOLDER, kind: "corrected", newCause: "member" })).toMatchObject({ ok: false, status: 400 });
    expect(await correctStep({ ...base, role: HOLDER, newCause: "provider" })).toMatchObject({ ok: false, status: 400 });
    expect(inserts.length).toBe(0);
  });
  it("state: unknown finding -> 404; a never-confirmed member finding -> 409", async () => {
    expect(await correctStep({ ...base, role: HOLDER, attributionId: 99 })).toMatchObject({ ok: false, status: 404 });
    rows = [rec(1)]; expect(await correctStep({ ...base, role: HOLDER })).toMatchObject({ ok: false, status: 409 });
    expect(inserts.length).toBe(0);
  });
  it("independent review: the person who RECORDED or CONFIRMED the member finding cannot withdraw or correct it, even holding the key; an independent holder can", async () => {
    expect(await correctStep({ ...base, role: HOLDER, actorId: "A" })).toMatchObject({ ok: false, status: 403 });   // A recorded it
    expect(await correctStep({ ...base, role: HOLDER, actorId: "B" })).toMatchObject({ ok: false, status: 403 });   // B confirmed it
    expect(inserts.length).toBe(0);
    expect(await correctStep({ ...base, role: HOLDER, actorId: "C" })).toMatchObject({ ok: true });
  });
  it("authorised withdrawal inserts ONE row with a deterministic idempotency key and the actor", async () => {
    const r = await correctStep({ ...base, role: HOLDER }); expect(r).toMatchObject({ ok: true, data: { replay: false } });
    expect(inserts).toHaveLength(1); expect(inserts[0].t).toBe("failure_attribution_corrections"); expect(inserts[0].v).toMatchObject({ attribution_id: 1, kind: "withdrawn", recorded_by: "C", idempotency_key: "corr:1:withdrawn:0" });
  });
  it("a duplicate or concurrent request (database unique violation) is a REPLAY, not an error and not a second record", async () => {
    insertResult = { data: null, error: { code: "23505", message: "duplicate key" } };
    expect(await correctStep({ ...base, role: HOLDER })).toMatchObject({ ok: true, data: { replay: true } });
  });
  it("a guard rejection from the database is reported, never swallowed", async () => {
    insertResult = { data: null, error: { code: "P0001", message: "failure_attribution_corrections: the member finding was never confirmed" } };
    expect(await correctStep({ ...base, role: HOLDER })).toMatchObject({ ok: false, status: 409 });
  });
});

describe("migration file hygiene", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261104100000_failure_attribution_corrections.sql"), "utf8");
  it("is append-only (ALWAYS triggers incl. truncate), RLS on, no anon/authenticated access, no DML on existing tables, has a rollback, and says it is not applied", () => {
    expect(sql).toMatch(/ENABLE ALWAYS TRIGGER trg_fac_immutable_row/); expect(sql).toMatch(/ENABLE ALWAYS TRIGGER trg_fac_no_truncate/); expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.failure_attribution_corrections FROM PUBLIC, anon, authenticated/); expect(sql).toMatch(/GRANT SELECT, INSERT ON TABLE public\.failure_attribution_corrections TO service_role/);
    expect(sql).toMatch(/Rollback/); expect(sql).toMatch(/NOT APPLIED TO Chiuba-dev/); expect(/\b(UPDATE|DELETE FROM|INSERT INTO) public\.failure_attributions\b|ALTER TABLE public\.failure_attributions\b/.test(sql)).toBe(false);
    expect(sql).toMatch(/uq_fac_one_withdrawal/); expect(sql).toMatch(/uq_fac_one_successor/);
  });
  it("the member cause cannot be written by a correction", () => { expect(sql).toMatch(/new_cause\s+text\s+CHECK \(new_cause IN \('provider','platform','maintenance','account_restriction','admin_action','unresolved'\)\)/); });
});
