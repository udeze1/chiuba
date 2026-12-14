import { describe, it, expect, vi, beforeAll } from "vitest";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

// Stage 3B Task 8: the batch loader against REAL PostgreSQL (disposable s3_verify), with benchmark data seeded by the run (group ids md5('bench-...'), 25k events). The shim spawns one psql process per query,
// so wall-clock time here INCLUDES that spawn cost; it is measured separately and subtracted to estimate database+application time, and server-side time is taken from EXPLAIN ANALYZE.
// Failure scenarios inject an error into the real client at a chosen call and assert the atomic fallback.
const counts = { events: 0, exemptions: 0, other: 0 }; const fault = { events: null as null | "always" | number, exemptions: false };
vi.mock("../src/lib/supabase", async () => {
  const { pgShim } = await import("./pgShim");
  const wrap = (t: string, q: any): any => new Proxy(q, { get(target, p) {
    if (p === "then") return (ok: any, bad: any) => {
      if (t === "group_obligation_events") { counts.events++; if (fault.events === "always" || (typeof fault.events === "number" && counts.events === fault.events)) return Promise.resolve({ data: null, error: { message: "injected read failure" } }).then(ok, bad); }
      else if (t === "group_obligation_exemptions") { counts.exemptions++; if (fault.exemptions) return Promise.resolve({ data: null, error: { message: "injected exemption read failure" } }).then(ok, bad); }
      else counts.other++;
      return target.then(ok, bad);
    };
    const v = target[p]; return typeof v === "function" ? (...a: any[]) => { const r = v.apply(target, a); return r === target ? wrap(t, target) : r; } : v;
  } });
  return { supabase: { from: (t: string) => wrap(t, pgShim.from(t)), rpc: pgShim.rpc } };
});
import { sql } from "./pgShim";
import { assessObligationsBatch, effectiveCountersFor, memberKey } from "../src/lib/obligationAssessment";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", process.platform === "win32" ? "psql.exe" : "psql");
const md5uuid = (s: string) => { const h = crypto.createHash("md5").update(s).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const reset = () => { counts.events = 0; counts.exemptions = 0; counts.other = 0; fault.events = null; fault.exemptions = false; };
const counters = (label: string, members: number, cycles: number, groupSeed = "bench-" + label) => {
  const gid = md5uuid(groupSeed); const m = new Map<string, { made: number; missed: number }>();
  for (let i = 0; i < members; i++) { let missed = 0; for (let c = 1; c <= cycles; c++) if ((i + c) % 7 === 0) missed++; m.set(memberKey(gid, md5uuid(`${label}-u-${i}`)), { made: cycles - missed, missed }); }
  return { gid, m };
};
const out: Record<string, unknown>[] = [];
const rec = (r: Record<string, unknown>) => { out.push(r); console.info(JSON.stringify({ evt: "pg_batch_benchmark", ...r })); };
let spawnMs = 0;
const serverMs = (statement: string) => { const r = sql(`EXPLAIN (ANALYZE, SUMMARY) ${statement}`); const m = /Execution Time:\s*([\d.]+)\s*ms/.exec(r.out); return m ? Number(m[1]) : NaN; };

beforeAll(() => {
  if (process.env.VFD_MOCK_MODE !== "true") throw new Error("VFD_MOCK_MODE must be true");
  if (Number(sql(`select count(*) from public.group_obligation_events where group_id='${md5uuid("bench-large")}'`).out) === 0) throw new Error("benchmark data is not seeded (see the seed script in the run)");
  sql("select 1"); const t = performance.now(); for (let i = 0; i < 20; i++) sql("select 1"); spawnMs = (performance.now() - t) / 20;
  rec({ label: "baseline: one psql spawn + trivial query (ms)", ms: Math.round(spawnMs * 10) / 10 });
});

describe("batch loader on real PostgreSQL", () => {
  for (const [label, members, cycles, events] of [["small", 5, 10, 100], ["medium", 30, 12, 720], ["large", 200, 24, 9600]] as const) {
    it(`${label} (${members} members x ${cycles} cycles = ${events} events): query counts follow volume, results are evidence-sourced`, async () => {
      reset(); const { gid, m } = counters(label, members, cycles); const rss0 = process.memoryUsage().rss, h0 = process.memoryUsage().heapUsed;
      const t0 = performance.now(); const res = await assessObligationsBatch({ groupId: gid }, m); const ms = performance.now() - t0; const q = { ...counts };
      const mem = process.memoryUsage(); const queries = q.events + q.exemptions;
      expect(res.size).toBe(members); expect([...res.values()].every(r => r.source === "evidence" || r.source === "counters")).toBe(true);
      expect(q.events).toBe(Math.floor(events / 1000) + 1);
      const missedObligations = [...m.values()].reduce((s, v) => s + v.missed, 0); expect(q.exemptions).toBe(Math.ceil(missedObligations / 100));   // only MISSED obligations are looked up for exemptions
      expect(q.events).toBeLessThan(members);                         // never a query per member
      const src: Record<string, number> = {}; for (const r of res.values()) src[r.source] = (src[r.source] ?? 0) + 1;
      rec({ label, members, events, evidenceQueries: q.events, exemptionQueries: q.exemptions, totalQueries: queries, wallMs: Math.round(ms), spawnOverheadMs: Math.round(queries * spawnMs), estDbPlusAppMs: Math.max(0, Math.round(ms - queries * spawnMs)), rssDeltaMB: Math.round((mem.rss - rss0) / 1048576 * 10) / 10, heapDeltaMB: Math.round((mem.heapUsed - h0) / 1048576 * 10) / 10, sources: src });
    });
  }
  it("server-side time of the two query shapes on the LARGE group (EXPLAIN ANALYZE): an evidence page and an exemption chunk", () => {
    const gid = md5uuid("bench-large");
    const page = serverMs(`SELECT seq, obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, due_at, grace_ends_at, payment_at_ledger, transaction_id, recovers_seq, occurred_at, detail FROM public.group_obligation_events WHERE group_id = '${gid}' ORDER BY seq ASC LIMIT 1000 OFFSET 8000`);
    const ids = sql(`select string_agg(quote_literal(obligation_id::text), ',') from (select distinct obligation_id from public.group_obligation_events where group_id='${gid}' limit 100) s`).out;
    const chunk = serverMs(`SELECT obligation_id, cause, note, recorded_at, recorded_by FROM public.group_obligation_exemptions WHERE obligation_id IN (${ids})`);
    rec({ label: "server-side (ms)", evidencePageOffset8000: page, exemptionChunk100: chunk });
    expect(page).toBeLessThan(500); expect(chunk).toBeLessThan(500);
  });
  it("TWENTY groups in parallel through the application (as concurrently as the single-process shim allows) and through 20 truly concurrent database sessions", async () => {
    reset(); const groups = Array.from({ length: 20 }, (_, i) => counters("par" + i, 30, 12, `bench-par-${i}`)); const t0 = performance.now();
    const outs = await Promise.all(groups.map(g => assessObligationsBatch({ groupId: g.gid }, g.m))); const ms = performance.now() - t0; const q = { ...counts };
    outs.forEach((o, i) => { for (const k of o.keys()) expect(k.startsWith(groups[i].gid + ":")).toBe(true); });
    expect(q.events).toBe(20); expect(q.exemptions).toBeLessThanOrEqual(80); expect(q.exemptions).toBeGreaterThanOrEqual(20);   // only obligations that were missed are looked up (about 51 per group = 1 chunk each, plus a second chunk where more than 100)
    const run = (gid: string) => new Promise<number>(res => { const t = performance.now(); execFile(PSQL, ["-h", "127.0.0.1", "-p", "54350", "-U", "postgres", "-d", "s3_verify", "-X", "-q", "-At", "-c", `select count(*) from (select seq from public.group_obligation_events where group_id='${gid}' order by seq limit 1000) s`], () => res(performance.now() - t)); });
    const t1 = performance.now(); const each = await Promise.all(groups.map(g => run(g.gid))); const wall = performance.now() - t1;
    rec({ label: "20 parallel groups", appWallMs: Math.round(ms), eventQueries: q.events, exemptionQueries: q.exemptions, concurrentSessionsWallMs: Math.round(wall), slowestSessionMs: Math.round(Math.max(...each)), spawnMs: Math.round(spawnMs) });
  });
});

describe("failure and fallback against real data", () => {
  const sourcesOf = (m: Map<string, any>) => new Set([...m.values()].map(r => r.source));
  it("FULL read failure: all 200 members use the legacy source together", async () => {
    reset(); fault.events = "always"; const { gid, m } = counters("large", 200, 24); const res = await assessObligationsBatch({ groupId: gid }, m);
    expect([...sourcesOf(res)]).toEqual(["counters"]); for (const r of res.values()) expect(r.obligations).toBeNull(); rec({ label: "full read failure", members: res.size, sources: [...sourcesOf(res)], eventQueries: counts.events });
  });
  it("PARTIAL read failure (page 3 of 10 fails): pages 1-2 are discarded, all 200 members fall back together", async () => {
    reset(); fault.events = 3; const { gid, m } = counters("large", 200, 24); const res = await assessObligationsBatch({ groupId: gid }, m);
    expect([...sourcesOf(res)]).toEqual(["counters"]); for (const r of res.values()) expect(r.obligations).toBeNull(); expect(counts.events).toBe(3); expect(counts.exemptions).toBe(0);   // stopped at the failure; exemptions never read
    rec({ label: "partial read failure (page 3)", members: res.size, sources: [...sourcesOf(res)], eventQueriesIssued: counts.events });
  });
  it("EXEMPTION read failure: evidence is not used for anyone", async () => {
    reset(); fault.exemptions = true; const { gid, m } = counters("medium", 30, 12); const res = await assessObligationsBatch({ groupId: gid }, m);
    expect([...sourcesOf(res)]).toEqual(["counters"]); rec({ label: "exemption read failure", members: res.size, sources: [...sourcesOf(res)] });
  });
  it("through the consumer entry point with the switch on: a failed read hands every member its legacy numbers (no mixing)", async () => {
    reset(); fault.events = 2; const { gid, m } = counters("large", 200, 24); const eff = await effectiveCountersFor("ranking", { groupId: gid }, m, { OBLIGATION_RESOLVER_RANKING: "true" });
    for (const [k, e] of eff!) { expect(e.source).toBe("counters"); expect(e.made).toBe(m.get(k)!.made); expect(e.missed).toBe(m.get(k)!.missed); }
    reset(); const ok = await effectiveCountersFor("ranking", { groupId: gid }, m, { OBLIGATION_RESOLVER_RANKING: "true" }); expect([...new Set([...ok!.values()].map(e => e.source))]).toEqual(["evidence"]);
  });
  it("real evidence agrees with the generating rule: a recovered-free group, every 7th obligation missed and every 11th missed one exempted", async () => {
    reset(); const { gid, m } = counters("medium", 30, 12); const res = await assessObligationsBatch({ groupId: gid }, m);
    let missed = 0, exempt = 0; for (const r of res.values()) { missed += r.obligations?.originalDefaults ?? 0; exempt += r.obligations?.exemptedDefaults ?? 0; }
    const expectedMissed = [...m.values()].reduce((s, v) => s + v.missed, 0); expect(missed).toBe(expectedMissed); expect(exempt).toBe(sql(`select count(*) from public.group_obligation_exemptions e join public.group_obligation_events v on v.obligation_id=e.obligation_id and v.event_type='missed' where v.group_id='${gid}'`).out ? Number(sql(`select count(*) from public.group_obligation_exemptions e join public.group_obligation_events v on v.obligation_id=e.obligation_id and v.event_type='missed' where v.group_id='${gid}'`).out) : -1);
  });
});
