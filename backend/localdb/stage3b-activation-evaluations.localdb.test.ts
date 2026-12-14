import { describe, it, expect, vi, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";

// Task: the activation-evaluation record (migration 20261105100000) on the REAL local PostgreSQL (s3_verify, disposable): the application writer over the real table, repeated and failing
// evaluations, truly parallel sessions, immutability, exact privileges, and proof that recording an evaluation activates nothing. Local engine ONLY; Chiuba-dev is never touched by this file.
vi.mock("../src/lib/supabase", async () => ({ supabase: (await import("./pgShim")).pgShim }));
import { sql } from "./pgShim";
import { evaluateAll, recordEvaluation, unreadableFacts, evaluateReadiness, isConsumerActive, EVALUATION_LOG_SWITCH, ACTIVATION_MECHANISM_SWITCH } from "../src/lib/intelligenceActivation";
import { RESOLVER_CONSUMERS } from "../src/lib/obligationAssessment";

const BIN = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin"); const EXE = process.platform === "win32" ? ".exe" : "";
const PSQL = path.join(BIN, "psql" + EXE);
const MIGRATION = path.join(__dirname, "..", "..", "supabase", "migrations", "20261105100000_intelligence_activation_evaluations.sql");
const BASE = ["-h", "127.0.0.1", "-p", "54350", "-U", "postgres", "-d", "s3_verify", "-X", "-q", "-v", "ON_ERROR_STOP=1"];
const q = (statement: string) => { const r = sql(statement); if (!r.ok) throw new Error(`${r.code ?? ""} ${r.message}`); return r.out; };
const n = (statement: string) => Number(q(statement));
const T = "public.intelligence_activation_evaluations";
const ON = { [EVALUATION_LOG_SWITCH]: "true" };
// Unique calendar days per run: the evaluation record is idempotent per (consumer, result, UTC day), so fixed dates would make a second run on the same disposable engine add nothing.
const SEED = Math.floor(Math.random() * 60000);
const iso = (k: number, time: string) => new Date(Date.UTC(2200, 0, 1) + (SEED + k) * 86400000).toISOString().slice(0, 10) + "T" + time;
const session = (statement: string) => new Promise<{ ok: boolean; err: string }>(res => execFile(PSQL, [...BASE, "-v", "VERBOSITY=verbose", "-c", statement], (e, _o, se) => res({ ok: !e, err: String(se) })));

beforeAll(() => {
  if (process.env.VFD_MOCK_MODE !== "true") throw new Error("VFD_MOCK_MODE must be true");
  q("select 1");
  if (!q("select to_regclass('public.intelligence_activation_log')")) throw new Error("the activation log must exist on the local engine first");
  if (!q(`select to_regclass('${T}')`)) execFileSync(PSQL, [...BASE, "-f", MIGRATION]);   // the disposable engine only
});

describe("evaluation record on the real engine", () => {
  it("records every evaluation of the six consumers (including 'not ready, nothing done') and ACTIVATES NOTHING", async () => {
    const logBefore = n("select count(*) from public.intelligence_activation_log"); const evBefore = n(`select count(*) from ${T}`);
    const activeBefore = Object.fromEntries(await Promise.all(RESOLVER_CONSUMERS.map(async c => [c, await isConsumerActive(c, { [ACTIVATION_MECHANISM_SWITCH]: "true" })])));   // this disposable engine already holds earlier activation tests' state
    const out = await evaluateAll({ env: { ...ON }, facts: unreadableFacts(iso(0, "10:00:00.000Z"), {}), now: new Date(iso(0, "10:00:00Z")) });
    expect(out.results).toHaveLength(6); expect(n(`select count(*) from ${T}`)).toBe(evBefore + 6);
    expect(n(`select count(distinct consumer) from ${T} where evaluated_at > now() - interval '1 minute'`)).toBe(6);
    expect(n("select count(*) from public.intelligence_activation_log")).toBe(logBefore);                            // no transition was written
    for (const c of RESOLVER_CONSUMERS) expect(await isConsumerActive(c, { [ACTIVATION_MECHANISM_SWITCH]: "true" }), c).toBe(activeBefore[c]);   // recording an evaluation changes NO consumer's state
    expect(out.results.every(r => r.ready === false && r.applied.outcome === "report_only")).toBe(true);
  });
  it("REPEATED evaluation the same day with the same result adds nothing; a later day adds one row per consumer", async () => {
    const env = { ...ON }; const facts = unreadableFacts(iso(1, "10:00:00.000Z"), {});
    const base = n(`select count(*) from ${T}`);
    await evaluateAll({ env, facts, now: new Date(iso(1, "09:00:00Z")) }); await evaluateAll({ env, facts, now: new Date(iso(1, "17:00:00Z")) }); await evaluateAll({ env, facts, now: new Date(iso(1, "21:00:00Z")) });
    expect(n(`select count(*) from ${T}`)).toBe(base + 6);
    await evaluateAll({ env, facts, now: new Date(iso(2, "09:00:00Z")) }); expect(n(`select count(*) from ${T}`)).toBe(base + 12);
  });
  it("a FAILING write (the database refuses the row) never breaks or changes the evaluation", async () => {
    const r = evaluateReadiness("ranking", unreadableFacts(iso(3, "10:00:00.000Z"), {}));
    const bad = { ...r, conditions: [] as never };                       // an empty condition list violates the table's CHECK
    const before = n(`select count(*) from ${T}`);
    expect(await recordEvaluation(bad as never, { consumer: "ranking", outcome: "report_only", detail: "" }, { ...ON })).toBe("failed");
    expect(n(`select count(*) from ${T}`)).toBe(before);
    const ok = await evaluateAll({ env: { ...ON }, facts: unreadableFacts(iso(3, "10:00:00.000Z"), {}), now: new Date(iso(3, "10:00:00Z")) });
    expect(ok.results.every(x => x.ready === false)).toBe(true);
  });
  it("PARALLEL sessions inserting the SAME evaluation: exactly one row, the others get a unique violation (23505)", async () => {
    const key = "concurrency-" + Date.now();
    const stmt = `insert into ${T}(consumer,outcome,mechanism_enabled,conditions,qualifying_counts,implementation_version,evaluation_key) values ('ranking','not_ready',false,'[{"id":"c","met":false,"detail":"0 members"}]','{}','activation-v1','${key}')`;
    const rs = await Promise.all(Array.from({ length: 8 }, () => session(stmt)));
    expect(rs.filter(r => r.ok)).toHaveLength(1); for (const r of rs.filter(x => !x.ok)) expect(r.err).toMatch(/23505|duplicate key/);
    expect(n(`select count(*) from ${T} where evaluation_key='${key}'`)).toBe(1);
  });
  it("PARALLEL application writers for the same evaluation also collapse to one row per consumer", async () => {
    const facts = unreadableFacts(iso(4, "10:00:00.000Z"), {}); const base = n(`select count(*) from ${T}`);
    await Promise.all(Array.from({ length: 6 }, () => evaluateAll({ env: { ...ON }, facts, now: new Date(iso(4, "10:00:00Z")) })));
    expect(n(`select count(*) from ${T}`)).toBe(base + 6);
  });
  it("is append-only for every role and refuses any identifier", () => {
    for (const stmt of [`UPDATE ${T} SET outcome='ready'`, `DELETE FROM ${T}`, `TRUNCATE ${T}`]) expect(sql(stmt).ok, stmt).toBe(false);
    const withId = sql(`insert into ${T}(consumer,outcome,mechanism_enabled,conditions,qualifying_counts,implementation_version,evaluation_key) values ('ranking','not_ready',false,'[{"detail":"member 123e4567-e89b-12d3-a456-426614174000"}]','{}','v','uuid-${Date.now()}')`);
    expect(withId.ok).toBe(false); expect(String(withId.code ?? withId.message)).toMatch(/23514|check/i);
  });
  it("EXACT privileges: the backend role has only SELECT and INSERT; API roles have nothing; RLS is on", () => {
    expect(q(`select string_agg(distinct privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_schema='public' and table_name='intelligence_activation_evaluations' and grantee='service_role'`)).toBe("INSERT,SELECT");
    expect(n(`select count(*) from information_schema.role_table_grants where table_schema='public' and table_name='intelligence_activation_evaluations' and grantee in ('anon','authenticated','PUBLIC')`)).toBe(0);
    expect(q(`select relrowsecurity::text from pg_class where oid='${T}'::regclass`)).toBe("true");
  });
});
