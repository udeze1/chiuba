import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { bootBase, upSql } from "../evidence/harness";

// Stage 3B Task 6: recording readiness EVALUATIONS (not only transitions). The migration is PROPOSED, NOT APPLIED: it is tested here on a real PostgreSQL engine (PGlite) after the tracked prerequisites
// (the evidence immutability function and the activation log), and the writer is tested against a scripted database. Nothing here touches Chiuba-dev or enables a switch.
const ROOT = path.join(__dirname, "..", "..", "..", "supabase");
const PROPOSED = path.join(ROOT, "migrations", "20261105100000_intelligence_activation_evaluations.sql");   // (was proposed; promoted and applied to Chiuba-dev 2026-11-06)
const DOWN = path.join(ROOT, "proposed", "20261105100000_intelligence_activation_evaluations.down.sql");
const LOG_MIG = path.join(ROOT, "migrations", "20261104130000_intelligence_activation_log.sql");

const rec: any[] = []; let failInsert: string | null = null;
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => {
  if (t === "intelligence_activation_log") return { select: () => { const c: any = { eq: () => c, order: () => c, limit: async () => ({ data: [], error: null }) }; return c; }, insert: async () => ({ error: null }) };
  if (t !== "intelligence_activation_evaluations") throw new Error("unexpected table " + t);
  return { insert: async (row: any) => {
    if (failInsert === "throw") throw new Error("network down");
    if (failInsert) return { error: { code: failInsert, message: "scripted failure" } };
    if (rec.some(r => r.evaluation_key === row.evaluation_key)) return { error: { code: "23505", message: "duplicate key" } };
    rec.push(row); return { error: null };
  } };
} } }));
import { evaluateAll, recordEvaluation, unreadableFacts, EVALUATION_LOG_SWITCH, isEvaluationLogEnabled, ACTIVATION_MECHANISM_SWITCH, evaluateReadiness } from "../../src/lib/intelligenceActivation";
import { RESOLVER_CONSUMERS } from "../../src/lib/obligationAssessment";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
beforeEach(() => { rec.length = 0; failInsert = null; vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("the evaluation writer (behind its own default-OFF switch)", () => {
  const facts = () => unreadableFacts("2026-11-05T10:00:00.000Z", {});
  it("is OFF by default and then writes nothing: evaluation and transition behaviour are exactly as before", async () => {
    expect(isEvaluationLogEnabled({})).toBe(false); expect(EVALUATION_LOG_SWITCH).toBe("INTELLIGENCE_EVALUATION_LOG");
    const out = await evaluateAll({ env: {}, facts: facts() });
    expect(out.results).toHaveLength(6); expect(rec).toHaveLength(0);
    expect(out.results.every(r => r.applied.outcome === "report_only")).toBe(true);
  });
  it("when ON it records EVERY evaluation, including 'not ready, nothing done', one row per consumer, with the mechanism state and no transition", async () => {
    const out = await evaluateAll({ env: { [EVALUATION_LOG_SWITCH]: "true" }, facts: facts(), now: new Date("2026-11-05T10:00:00Z") });
    expect(rec.map(r => r.consumer).sort()).toEqual([...RESOLVER_CONSUMERS].sort());
    for (const r of rec) { expect(r).toMatchObject({ outcome: "not_ready", mechanism_enabled: false, activation_log_id: null }); expect(r.conditions.length).toBeGreaterThan(0); }
    expect(out.results.every(r => r.applied.outcome === "report_only")).toBe(true);
    expect(rec.every(r => r.mechanism_enabled === false)).toBe(true);
  });
  it("records the activation mechanism state truthfully", async () => {
    await evaluateAll({ env: { [EVALUATION_LOG_SWITCH]: "true", [ACTIVATION_MECHANISM_SWITCH]: "true" }, facts: facts() });
    expect(rec.every(r => r.mechanism_enabled === true)).toBe(true);
  });
  it("is idempotent: evaluating again the same day with the same result adds nothing; a new day adds one row per consumer", async () => {
    const env = { [EVALUATION_LOG_SWITCH]: "true" };
    await evaluateAll({ env, facts: facts(), now: new Date("2026-11-05T09:00:00Z") }); await evaluateAll({ env, facts: facts(), now: new Date("2026-11-05T17:00:00Z") });
    expect(rec).toHaveLength(6);
    await evaluateAll({ env, facts: facts(), now: new Date("2026-11-06T09:00:00Z") }); expect(rec).toHaveLength(12);
  });
  it("stores counts and explanations only: no identifier appears in anything it writes", async () => {
    await evaluateAll({ env: { [EVALUATION_LOG_SWITCH]: "true" }, facts: facts() });
    for (const r of rec) expect(UUID.test(JSON.stringify([r.conditions, r.qualifying_counts]))).toBe(false);
  });
  it("is FAIL-SOFT: a refused, failing or throwing write never changes or breaks an evaluation", async () => {
    const env = { [EVALUATION_LOG_SWITCH]: "true" };
    for (const mode of ["42P01", "23514", "throw"]) {
      failInsert = mode; const out = await evaluateAll({ env, facts: facts() });
      expect(out.results).toHaveLength(6); expect(out.results.every(r => r.ready === false)).toBe(true);
      const r0 = out.results[0]; expect(await recordEvaluation(r0, r0.applied, env)).toBe("failed");
    }
    expect(rec).toHaveLength(0);
  });
  it("the source never reads or sets the switch outside the documented helper, and the activation decision does not depend on the record", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "intelligenceActivation.ts"), "utf8");
    expect(src).toContain("export const isEvaluationLogEnabled"); expect(/process\.env\.INTELLIGENCE_EVALUATION_LOG\s*=/.test(src)).toBe(false);
    const apply = src.slice(src.indexOf("export async function applyReadiness"), src.indexOf("// ── Evaluation record"));
    expect(apply).not.toMatch(/intelligence_activation_evaluations|recordEvaluation/);   // a transition never waits on, or reads, the evaluation record
    expect(evaluateReadiness("ranking", facts()).ready).toBe(false);
  });
});

describe("the PROPOSED migration on a real PostgreSQL engine (PGlite) - not applied anywhere", () => {
  let dbs: PGlite[] = []; afterEach(async () => { for (const d of dbs) await d.close(); dbs = []; });
  async function boot(): Promise<PGlite> {
    const db = await bootBase(); dbs.push(db);
    await db.exec(upSql("M1"));                                 // supplies evidence_block_mutation()
    await db.exec(fs.readFileSync(LOG_MIG, "utf8"));            // the applied activation log this table references
    await db.exec(fs.readFileSync(PROPOSED, "utf8"));
    return db;
  }
  const row = (key: string, over: Record<string, unknown> = {}) => ({ consumer: "ranking", outcome: "not_ready", mechanism_enabled: false, conditions: JSON.stringify([{ id: "x", met: false, detail: "0 members with dated evidence" }]), counts: JSON.stringify({ unitsMeetingFloor: 0 }), key, ...over });
  const ins = (db: PGlite, r: ReturnType<typeof row>, logId: number | null = null) => db.query(`INSERT INTO public.intelligence_activation_evaluations (consumer, outcome, mechanism_enabled, conditions, qualifying_counts, implementation_version, evaluation_key, activation_log_id) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,'activation-v1',$6,$7)`, [r.consumer, r.outcome, r.mechanism_enabled, r.conditions, r.counts, r.key, logId]);
  const fails = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e: any) { return e as { message: string; code?: string }; } };

  it("accepts an evaluation with no transition, refuses a duplicate key (idempotency), and rejects an unknown consumer or outcome", async () => {
    const db = await boot(); await ins(db, row("k1"));
    expect((await fails(() => ins(db, row("k1"))))?.code).toBe("23505");
    expect((await fails(() => ins(db, row("k2", { consumer: "lending" }))))?.code).toBe("23514"); expect((await fails(() => ins(db, row("k3", { outcome: "maybe" }))))?.code).toBe("23514");
    expect((await db.query<any>("select count(*)::int n from public.intelligence_activation_evaluations")).rows[0].n).toBe(1);
  });
  it("REFUSES any identifier: a UUID in the conditions or in the counts is a check violation, so no person or group can be named", async () => {
    const db = await boot(); const id = "123e4567-e89b-12d3-a456-426614174000";
    expect((await fails(() => ins(db, row("c1", { conditions: JSON.stringify([{ id: "x", met: false, detail: `member ${id} drifted` }]) }))))?.code).toBe("23514");
    expect((await fails(() => ins(db, row("c2", { counts: JSON.stringify({ groups: [id] }) }))))?.code).toBe("23514");
  });
  it("is append-only for EVERY role: update, delete and truncate are refused", async () => {
    const db = await boot(); await ins(db, row("a1"));
    for (const sql of ["UPDATE public.intelligence_activation_evaluations SET outcome = 'ready'", "DELETE FROM public.intelligence_activation_evaluations", "TRUNCATE public.intelligence_activation_evaluations"]) expect(await fails(() => db.exec(sql)), sql).not.toBeNull();
    expect((await db.query<any>("select count(*)::int n from public.intelligence_activation_evaluations")).rows[0].n).toBe(1);
  });
  it("is readable and writable only by the backend role: anon and authenticated get nothing", async () => {
    const db = await boot();
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`SET ROLE ${role}`);
      expect(await fails(() => db.query("select 1 from public.intelligence_activation_evaluations")), role + " select").not.toBeNull();
      expect(await fails(() => ins(db, row("r" + role))), role + " insert").not.toBeNull(); await db.exec("RESET ROLE");
    }
    await db.exec("SET ROLE service_role"); await ins(db, row("svc")); expect((await db.query<any>("select count(*)::int n from public.intelligence_activation_evaluations")).rows[0].n).toBe(1); await db.exec("RESET ROLE");
  });
  it("links to the transition log only through a real row (foreign key), and a transition-free evaluation needs none", async () => {
    const db = await boot(); await ins(db, row("f0"), null);
    expect((await fails(() => ins(db, row("f1"), 999)))?.code).toBe("23503");
  });
  it("the rollback drops only this table and leaves the activation log intact", async () => {
    const db = await boot(); await db.exec(fs.readFileSync(DOWN, "utf8"));
    expect((await db.query<any>("select to_regclass('public.intelligence_activation_evaluations') r")).rows[0].r).toBeNull();
    expect((await db.query<any>("select to_regclass('public.intelligence_activation_log') r")).rows[0].r).not.toBeNull();
  });
  it("the file is a tracked migration with its rollback in supabase/proposed, and its header states exactly where it is applied", () => {
    expect(fs.existsSync(PROPOSED)).toBe(true); expect(fs.existsSync(DOWN)).toBe(true); expect(fs.existsSync(path.join(ROOT, "proposed", "20261105100000_intelligence_activation_evaluations.sql"))).toBe(false);
    const sql = fs.readFileSync(PROPOSED, "utf8"); expect(sql).toMatch(/APPLIED to Chiuba-dev on 2026-11-06/); expect(sql).toMatch(/NOT applied to production/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.intelligence_activation_evaluations FROM PUBLIC, anon, authenticated, service_role;/);   // exact least privilege
  });
});
