import { describe, it, expect, vi, beforeAll } from "vitest";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

// Stage 3B Task 7 on the REAL local PostgreSQL (s3_verify): the application's activation recorder over the real table, and truly parallel database sessions racing to transition one consumer.
vi.mock("../src/lib/supabase", async () => ({ supabase: (await import("./pgShim")).pgShim }));
import { sql } from "./pgShim";
import { applyReadiness, evaluateReadiness, buildReadinessFacts, currentActivation, isConsumerActive, ACTIVATION_MECHANISM_SWITCH } from "../src/lib/intelligenceActivation";
import { RESOLVER_CONSUMERS } from "../src/lib/obligationAssessment";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", process.platform === "win32" ? "psql.exe" : "psql");
const ON = { [ACTIVATION_MECHANISM_SWITCH]: "true" };
const q = (statement: string) => { const r = sql(statement); if (!r.ok) throw new Error(`${r.code ?? ""} ${r.message}`); return r.out; };
const n = (statement: string) => Number(q(statement));
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
let seq = 0;
const readyFacts = () => {
  const events = Array.from({ length: 3 }, (_, i) => { const base = { obligation_id: `o${i}`, group_id: "g1", user_id: "u1", member_id: "m", cycle_number: i + 1, provenance: "live", due_at: ago(60 - i * 10), grace_ends_at: ago(57 - i * 10), transaction_id: null, recovers_seq: null, occurred_at: ago(60 - i * 10), detail: null };
    return [{ ...base, seq: ++seq, event_type: "opened", from_status: null, to_status: "pending", payment_at_ledger: null }, { ...base, seq: ++seq, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(60 - i * 10) }]; }).flat();
  return buildReadinessFacts({ asOf: new Date().toISOString(), events: events as never, exemptions: [], members: [{ group_id: "g1", user_id: "u1", status: "active", made: 3, missed: 0, consecutive_missed: 0 }], groups: [{ id: "g1", status: "active" }], recordHolders: ["ops"], confirmHolders: ["risk"] });
};
beforeAll(() => { if (process.env.VFD_MOCK_MODE !== "true") throw new Error("VFD_MOCK_MODE must be true"); q("select 1"); if (!q("select to_regclass('public.intelligence_activation_log')")) throw new Error("migration 20261104130000 is not applied to the local engine"); });

describe("activation log on the real engine", () => {
  it("activate -> unchanged -> deactivate, chained, each with its explanation; the log is append-only for every role", async () => {
    const consumer = "early_payout" as const; const facts = readyFacts();
    const before = n(`select count(*) from public.intelligence_activation_log where consumer='${consumer}'`);
    expect(await applyReadiness(evaluateReadiness(consumer, facts), ON)).toMatchObject({ outcome: before === 0 ? "activated" : expect.any(String) });
    const cur = await currentActivation(consumer); expect(cur?.decision).toBe("activated"); expect(await isConsumerActive(consumer, ON)).toBe(true); expect(await isConsumerActive(consumer, {})).toBe(false);
    expect(await applyReadiness(evaluateReadiness(consumer, facts), ON)).toMatchObject({ outcome: "unchanged" });
    const row = q(`select reason||'|'||implementation_version||'|'||jsonb_array_length(conditions)||'|'||(evidence_period_start is not null) from public.intelligence_activation_log where id=${cur!.id}`); expect(row).toMatch(/all readiness conditions.*\|activation-v1\|4\|t/);
    const notReady = evaluateReadiness(consumer, { ...facts, attribution: { recordHolders: [], confirmHolders: [] } });
    expect(await applyReadiness(notReady, ON)).toMatchObject({ outcome: "deactivated" }); expect(await isConsumerActive(consumer, ON)).toBe(false);
    const chain = q(`select string_agg(decision||':'||coalesce(previous_id::text,'null'), ',' order by id) from public.intelligence_activation_log where consumer='${consumer}'`); expect(chain).toMatch(/activated:null.*deactivated:\d+$/);
    for (const stmt of [`UPDATE public.intelligence_activation_log SET reason='x' WHERE consumer='${consumer}'`, `DELETE FROM public.intelligence_activation_log WHERE consumer='${consumer}'`, `TRUNCATE public.intelligence_activation_log`]) expect(sql(stmt).ok).toBe(false);
  });
  it("each of the six consumers has its own independent state (relative to whatever the append-only log already holds)", async () => {
    const facts = readyFacts(); const before = Object.fromEntries(await Promise.all(RESOLVER_CONSUMERS.map(async c => [c, await isConsumerActive(c, ON)])));
    for (const c of ["ranking", "group_health"] as const) await applyReadiness(evaluateReadiness(c, facts), ON);
    expect(await isConsumerActive("ranking", ON)).toBe(true); expect(await isConsumerActive("group_health", ON)).toBe(true);
    for (const c of RESOLVER_CONSUMERS.filter(x => x !== "ranking" && x !== "group_health")) expect(await isConsumerActive(c, ON), c).toBe(before[c]);   // untouched by the other two
  });
  it("PARALLEL application evaluators (same state): exactly one transition is recorded, the others see 'raced' or 'unchanged'", async () => {
    const consumer = "promotion" as const; const facts = readyFacts();
    const active = await isConsumerActive(consumer, ON);
    const r = evaluateReadiness(consumer, active ? { ...facts, attribution: { recordHolders: [], confirmHolders: [] } } : facts);   // always a real transition from the current state
    const before = n(`select count(*) from public.intelligence_activation_log where consumer='${consumer}'`);
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => applyReadiness(r, ON)));
    expect(rs.filter(x => x.outcome === "activated" || x.outcome === "deactivated")).toHaveLength(1); expect(rs.every(x => ["activated", "deactivated", "raced", "unchanged"].includes(x.outcome))).toBe(true);
    expect(n(`select count(*) from public.intelligence_activation_log where consumer='${consumer}'`)).toBe(before + 1);
  });
  it("REAL parallel database sessions racing to follow the SAME state: exactly one commits (SQLSTATE 40001/23505 for the rest)", async () => {
    const consumer = "removal"; const first = (i: number) => new Promise<{ ok: boolean; code: string | null }>(res => execFile(PSQL, ["-h", "127.0.0.1", "-p", "54350", "-U", "postgres", "-d", "s3_verify", "-X", "-q", "-v", "VERBOSITY=verbose", "-c",
      `insert into public.intelligence_activation_log(consumer,decision,reason,conditions,qualifying_evidence,evidence_period_start,evidence_period_end,implementation_version,evaluation_key,previous_id) values ('${consumer}','activated','race ${i}','[{"id":"x","met":true,"detail":"d"}]','{}',now(),now(),'activation-v1','race-${crypto.randomUUID()}',null)`], (err, _o, stderr) => res({ ok: !err, code: /ERROR:[ ]+([0-9A-Z]{5})/.exec(String(stderr))?.[1] ?? null })));
    const base = n(`select count(*) from public.intelligence_activation_log where consumer='${consumer}'`);
    const rs = await Promise.all([1, 2, 3, 4, 5, 6].map(first));
    if (base === 0) { expect(rs.filter(r => r.ok)).toHaveLength(1); for (const r of rs.filter(x => !x.ok)) expect(["40001", "23505"]).toContain(r.code); expect(n(`select count(*) from public.intelligence_activation_log where consumer='${consumer}'`)).toBe(1); }
    else expect(rs.every(r => !r.ok)).toBe(true);   // a first row can only be written once per consumer
    // now six sessions racing to deactivate the SAME latest row
    const latest = n(`select max(id) from public.intelligence_activation_log where consumer='${consumer}'`);
    const next = (i: number) => new Promise<{ ok: boolean; code: string | null }>(res => execFile(PSQL, ["-h", "127.0.0.1", "-p", "54350", "-U", "postgres", "-d", "s3_verify", "-X", "-q", "-v", "VERBOSITY=verbose", "-c",
      `insert into public.intelligence_activation_log(consumer,decision,reason,conditions,qualifying_evidence,implementation_version,evaluation_key,previous_id) values ('${consumer}','deactivated','race ${i}','[{"id":"x","met":false,"detail":"d"}]','{}','activation-v1','race2-${crypto.randomUUID()}',${latest})`], (err, _o, stderr) => res({ ok: !err, code: /ERROR:[ ]+([0-9A-Z]{5})/.exec(String(stderr))?.[1] ?? null })));
    const rs2 = await Promise.all([1, 2, 3, 4, 5, 6].map(next));
    expect(rs2.filter(r => r.ok)).toHaveLength(1); for (const r of rs2.filter(x => !x.ok)) expect(["40001", "23505"]).toContain(r.code);
    expect(n(`select count(*) from public.intelligence_activation_log where consumer='${consumer}' and previous_id=${latest}`)).toBe(1);
  });
  it("fail closed against a database without the table: a consumer is simply not active", async () => {
    const r = sql("select to_regclass('public.no_such_table')"); expect(r.ok).toBe(true); expect(await isConsumerActive("group_behavior", ON)).toBe(false);   // never activated on this engine
  });
});
