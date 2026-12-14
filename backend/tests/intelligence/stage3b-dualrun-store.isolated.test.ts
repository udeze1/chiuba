import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B E: the persistence half of the Financial Identity dual-run. ISOLATED (scripted database). The table's own constraints are proved on the real local engine (Part VIII of the follow-up).
let existing: any[] = []; const writes: any[] = []; let insertError: any = null;
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => ({
  select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: existing, error: null }) }) }) }),
  insert: async (row: any) => { writes.push({ t, op: "insert", row }); return { error: insertError }; },
  update: () => { writes.push({ t, op: "update" }); throw new Error("update must never be called"); },
  delete: () => { writes.push({ t, op: "delete" }); throw new Error("delete must never be called"); },
}) } }));
import { compareIdentityDualRun } from "../../src/lib/identityDualRun";
import { canonicalJson, dualRunInputsHash, toDualRunRow, recordDualRun } from "../../src/lib/identityDualRunStore";
import type { FinancialIdentityRecord, Assessment } from "../../src/lib/financialIdentityRecord";

const A = (name: string, status: Assessment["status"], over: Partial<Assessment> = {}): Assessment => ({ name, status, value: status === "assessed" ? 0.7 : null, window: "30 days", computedAt: "2026-11-01T00:00:00Z", modelVersion: "v1", confidence: status === "assessed" ? "medium" : null, basis: status === "assessed" ? ["ok"] : ["no record"], evidenceRef: status === "assessed" ? "trust_engine:42" : null, ...over });
const REC = (assess: Assessment[], at = "2026-11-04T00:00:00Z", legacy: any = { value: 640, class: "established", label: "legacy composite; NOT an identity statement" }): FinancialIdentityRecord => ({
  userId: "u1", generatedAt: at, recordVersion: "fi-record-v1", verifiedFacts: [{ fact: "BVN verified", value: true, source: "provider", asOf: null }], userProvided: [],
  observedHistory: { accountOpenedAt: null, successfulTransactionsByType: { deposit: 3 }, obligations: { total: 4 }, emergencyFundDebts: { count: 0, outstandingRemaining: 0 }, rotations: {} } as any,
  calculatedAssessments: assess, unknown: assess.filter(a => a.status === "unknown").map(a => ({ item: a.name, reason: a.basis.join(";") })), legacyComposite: legacy,
});
beforeEach(() => { existing = []; writes.length = 0; insertError = null; });

describe("hashing and keys: reproducible, order-independent, run-time-independent", () => {
  it("canonical JSON ignores key order and undefined; the inputs hash ignores WHEN the run happened but changes with the evidence", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe(canonicalJson({ a: [2, { d: 1 }], b: 1 }));
    const a = compareIdentityDualRun(REC([A("Trust", "assessed")], "2026-11-04T00:00:00Z")), b = compareIdentityDualRun(REC([A("Trust", "assessed")], "2026-11-09T09:00:00Z"));
    expect(dualRunInputsHash(a)).toBe(dualRunInputsHash(b)); expect(dualRunInputsHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(dualRunInputsHash(compareIdentityDualRun(REC([A("Trust", "assessed", { value: 0.71 })])))).not.toBe(dualRunInputsHash(a));   // what a part SAID is part of the compared content: a different value is a different run
    expect(dualRunInputsHash(compareIdentityDualRun(REC([A("Trust", "assessed"), A("Financial capacity", "unknown")])))).not.toBe(dualRunInputsHash(a));
    expect(dualRunInputsHash(compareIdentityDualRun(REC([A("Trust", "assessed", { modelVersion: "v2" })])))).not.toBe(dualRunInputsHash(a));   // a new model version is a new run
  });
  it("the same evidence gives the SAME run_key (idempotent); different evidence a different one; different user a different one", () => {
    const d = compareIdentityDualRun(REC([A("Trust", "assessed")])); expect(toDualRunRow(d).run_key).toBe(toDualRunRow(compareIdentityDualRun(REC([A("Trust", "assessed")], "2027-01-01T00:00:00Z"))).run_key);
    expect(toDualRunRow(d).run_key).not.toBe(toDualRunRow(compareIdentityDualRun(REC([A("Trust", "assessed", { confidence: "low" })]))).run_key);
    expect(toDualRunRow({ ...d, userId: "u2" }).run_key).not.toBe(toDualRunRow(d).run_key);
  });
});

describe("the stored row preserves the four-part record, the legacy composite, unknowns, versions, evidence and confidence", () => {
  const d = compareIdentityDualRun(REC([A("Trust", "assessed", { confidence: "low", modelVersion: "trust-9", evidenceRef: "trust_engine:42" }), A("Financial capacity", "unknown")]));
  const row = toDualRunRow(d, 5);
  it("authoritative is the four-part record and the legacy is never a substitute", () => { expect(row.authoritative).toBe("four_part"); expect(row.legacy_is_substitute).toBe(false); });
  it("the legacy composite is stored as it was (value, class, label) beside the four parts", () => { expect(row.legacy).toMatchObject({ present: true, value: 640, class: "established" }); expect(row.four_part).toMatchObject({ assessed: ["Trust"], unknown: ["Financial capacity"] }); });
  it("an UNKNOWN assessment stays unknown with no value (never stored as 0 or a default)", () => {
    const cap = (row.observation as any).assessments.find((a: any) => a.name === "Financial capacity"); expect(cap.status).toBe("unknown"); expect(cap).not.toHaveProperty("value");
  });
  it("what each part SAID (value, band) is stored for assessed parts, once, in `observation`; four_part holds only the assessed/unknown lists", () => {
    const t = (row.observation as any).assessments.find((a: any) => a.name === "Trust"); expect(t).toMatchObject({ value: 0.7 }); expect(row.four_part).toEqual({ assessed: ["Trust"], unknown: ["Financial capacity"] });
  });
  it("versions, windows, confidence and evidence references are carried per part; the composite states no window", () => {
    const t = (row.observation as any).assessments.find((a: any) => a.name === "Trust"); expect(t).toMatchObject({ modelVersion: "trust-9", evidenceRef: "trust_engine:42", confidence: "low", window: "30 days" }); expect((row.observation as any).legacyWindow).toBeNull();
    expect(row).toMatchObject({ dual_run_version: "fi-dual-run-v1", record_version: "fi-record-v1", record_generated_at: "2026-11-04T00:00:00Z", previous_run_id: 5 });
  });
  it("differences and their causes are stored", () => { expect((row.differences as any[]).map(x => x.code)).toContain("composite_masks_unknown"); expect((row.differences as any[])[0].cause).toBeTruthy(); });
  it("no identity number, hash of one, document or provider reference is stored", () => { expect(JSON.stringify(row)).not.toMatch(/bvn_hash|nin_hash|document|provider_reference|\b\d{11}\b/i); });
});

describe("recordDualRun: append-only, idempotent, honest about a missing table", () => {
  const d = compareIdentityDualRun(REC([A("Trust", "assessed")]));
  it("inserts one row, chains to the previous run, and never updates or deletes", async () => {
    existing = [{ id: 9 }]; const r = await recordDualRun(d); expect(r).toMatchObject({ ok: true, stored: true });
    expect(writes).toHaveLength(1); expect(writes[0]).toMatchObject({ op: "insert", t: "financial_identity_dual_runs" }); expect(writes[0].row.previous_run_id).toBe(9);
  });
  it("a duplicate (unique violation) is a no-op, not an error", async () => { insertError = { code: "23505", message: "duplicate" }; expect(await recordDualRun(d)).toMatchObject({ ok: true, stored: false }); });
  it("a missing table is reported plainly (the environment where the migration is not applied)", async () => { insertError = { message: 'relation "financial_identity_dual_runs" does not exist' }; expect(await recordDualRun(d)).toMatchObject({ ok: false, error: expect.stringMatching(/not installed/) }); });
  it("refuses to store a run in which the legacy composite is authoritative or a substitute", async () => {
    expect(await recordDualRun({ ...d, authoritative: "legacy" as any })).toMatchObject({ ok: false }); expect(await recordDualRun({ ...d, legacyIsSubstitute: true as any })).toMatchObject({ ok: false }); expect(writes).toHaveLength(0);
  });
});

describe("source guards", () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("nothing calls recordDualRun yet (no job, route or trigger): no stored row can appear as a side effect", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && !p.endsWith("identityDualRunStore.ts") && /identityDualRunStore/.test(fs.readFileSync(p, "utf8"))) hits.push(p); } };
    walk(root); expect(hits).toEqual([]);
  });
  it("the store has no update/delete/upsert, and no decision module imports it", () => {
    expect(/\.from\([^)]*\)[^;]*\.(update|delete|upsert)\(/.test(src("lib/identityDualRunStore.ts"))).toBe(false);   // (crypto's hash.update is not a database write)
    for (const f of ["lib/rules.ts", "lib/payoutEngine.ts", "lib/payoutRanking.ts", "lib/groupMembership.ts"]) expect(src(f), f).not.toMatch(/identityDualRun/);
  });
  it("the migration is not applied/claimed applied, is append-only with ALWAYS triggers, authoritative CHECK, no FK, and carries its rollback", () => {
    const sql = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261104110000_financial_identity_dual_runs.sql"), "utf8");
    expect(sql).toMatch(/NOT APPLIED to Chiuba-dev/); expect(sql).toMatch(/authoritative = 'four_part'/); expect(sql).toMatch(/legacy_is_substitute = false/); expect(sql).toMatch(/ENABLE ALWAYS TRIGGER trg_fidr_immutable_row/); expect(sql).toMatch(/ENABLE ALWAYS TRIGGER trg_fidr_no_truncate/);
    expect(sql).toMatch(/Rollback/); expect(/REFERENCES/i.test(sql.replace(/--.*$/gm, ""))).toBe(false);
  });
});
