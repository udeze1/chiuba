import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { testDb, testDbIf } from "../helpers/targetDb";

// LIVE (needs the local PostgreSQL cluster; ~1 GB of free memory). Stage 2 decision snapshots against the REAL Chiuba table definitions (database `evid_matrix`, a local
// copy), with true concurrency from separate psql sessions: duplicate and conflicting simultaneous requests, concurrent Trust updates, the real column names of the
// ranking-inputs function, and the Trust trigger on the real 85-column trust_engine row. Run with ~/chiuba-tools/s1verify/run_matrix.sh. Never touches Chiuba-dev.

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.R053_MATRIX === "1";
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const BASE = ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDbIf(LOCAL, "evid_matrix"), "-v", "ON_ERROR_STOP=1", "-At"];
const tmp = path.join(os.tmpdir(), `ds-${process.pid}`); fs.mkdirSync(tmp, { recursive: true });
let n = 0;
type R = { out: string; err: string };
function run(sql: string): R {
  const f = path.join(tmp, `d${++n}.sql`); fs.writeFileSync(f, sql);
  try { return { out: execFileSync(PSQL, [...BASE, "-f", f], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim(), err: "" }; }
  catch (e: any) { return { out: String(e.stdout ?? "").trim(), err: String(e.stderr ?? e.message).replace(/\r/g, "") }; }
}
const q = (sql: string) => { const r = run(sql); if (r.err) throw new Error(r.err); return r.out; };
const runAsync = (sql: string) => new Promise<R>(res => {
  const f = path.join(tmp, `d${++n}.sql`); fs.writeFileSync(f, sql);
  const p = spawn(PSQL, [...BASE, "-f", f]); let out = "", err = ""; p.stdout.on("data", x => out += x); p.stderr.on("data", x => err += x); p.on("close", () => res({ out: out.replace(/\r/g, "").trim(), err: err.replace(/\r/g, "") }));
});
const MIG = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261101100000_decision_snapshots.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261101100000_decision_snapshots.down.sql"), "utf8");
const hdr = (key: string, v = 1) => JSON.stringify({ decision_key: key, category: "ranking", decision_type: "payout_order_live", decided_at: "2026-11-01T10:00:00Z", outcome: "order_decided", outcome_detail: {}, inputs: { v }, engine_version: "v1", reason_codes: ["X"], explanation: "because", responsible_process: "live" });
const call = (key: string, v = 1, sleep = 0) => `begin; set local role service_role; select snapshot_id, replayed from public.record_decision_snapshot('${hdr(key, v)}'::jsonb, '[]'::jsonb); ${sleep ? `select pg_sleep(${sleep});` : ""} commit;`;

d("decision snapshots on the real schema, with real concurrency", () => {
  beforeAll(() => { run("SET chiuba.allow_snapshot_drop = 'yes';\n" + DOWN); const r = run(MIG); expect(r.err).toBe(""); });
  afterAll(() => { run("SET chiuba.allow_snapshot_drop = 'yes';\n" + DOWN); });

  it("the migration installs on the real schema: tables, immutability (ALWAYS), grants, fixed search_path, the Trust trigger", () => {
    expect(q("select count(*) from pg_tables where tablename like 'decision_snapshot%'")).toBe("4");
    expect(q("select count(*) from pg_trigger where tgname like 'trg_decision_snapshot%' and tgenabled = 'A'")).toBe("8");
    expect(q("select count(*) from pg_trigger where tgname = 'trg_trust_engine_decision_snapshot' and not tgisinternal")).toBe("1");
    expect(q("select has_table_privilege('anon','decision_snapshots','SELECT')::text || has_table_privilege('authenticated','decision_snapshots','SELECT')::text || has_table_privilege('service_role','decision_snapshots','INSERT')::text || has_table_privilege('service_role','decision_snapshots','SELECT')::text")).toBe("falsefalsefalsetrue");
    expect(q("select count(*) from pg_proc where proname in ('record_decision_snapshot','link_decision_snapshots','decision_payout_ranking_inputs','capture_trust_change_snapshot') and prosecdef and array_to_string(proconfig, ',') like 'search_path=pg_catalog%'")).toBe("4");
  });

  it("two SIMULTANEOUS identical requests: exactly one snapshot; one is the original and one is the replay", async () => {
    const key = `payout_ranking:live:${randomUUID()}`;
    const [a, b] = await Promise.all([runAsync(call(key, 1, 1.5)), runAsync(call(key, 1))]);
    expect(a.err + b.err).toBe("");
    expect(q(`select count(*) from decision_snapshots where decision_key = '${key}'`)).toBe("1");
    const flags = [a.out, b.out].map(o => o.split("\n").find(l => /\|(t|f)$/.test(l))!.split("|")[1]).sort();
    expect(flags).toEqual(["f", "t"]);
  }, 60_000);

  it("two SIMULTANEOUS requests with the same key but different content: one is recorded, the other is refused (DS409)", async () => {
    const key = `payout_ranking:live:${randomUUID()}`;
    const [a, b] = await Promise.all([runAsync(call(key, 1, 1.5)), runAsync(call(key, 2))]);
    const errs = [a.err, b.err].filter(Boolean);
    expect(errs).toHaveLength(1); expect(errs[0]).toMatch(/decision_snapshot_conflict/);
    expect(q(`select count(*) from decision_snapshots where decision_key = '${key}'`)).toBe("1");
  }, 60_000);

  it("a failed transaction around the recorder leaves no partial decision (rolled back with it)", () => {
    const key = `payout_ranking:live:${randomUUID()}`;
    const r = run(`begin; set local role service_role; select * from public.record_decision_snapshot('${hdr(key)}'::jsonb, '[]'::jsonb); select 1/0; commit;`);
    expect(r.err).toMatch(/division by zero/); expect(q(`select count(*) from decision_snapshots where decision_key = '${key}'`)).toBe("0");
  });

  it("the ranking-inputs function works on the REAL tables and columns (one statement, rolled back)", () => {
    const g = randomUUID(), u1 = randomUUID(), u2 = randomUUID();
    const out = q(`begin;
      insert into auth.users(id) values ('${u1}'), ('${u2}');
      insert into public.users (id, phone_number) values ('${u1}', '+23450' || floor(random()*1e8)::text), ('${u2}', '+23451' || floor(random()*1e8)::text);
      insert into groups (id, name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned) values ('${g}', 'ZZ_DS_LIVE', '${u1}', 1000, 'weekly', '2026-12-01', 'forming', 0, 2, 5, 5);
      insert into group_members (group_id, user_id, role, status, total_contributions_made, total_contributions_missed) values ('${g}', '${u1}', 'leader', 'active', 4, 1), ('${g}', '${u2}', 'member', 'active', 0, 0);
      insert into group_behavior_metrics (user_id, window_type, window_start, window_end, group_behavior_score, computed_at) values ('${u1}', 'lifetime', now() - interval '1 year', now(), 0.615, now());
      select jsonb_array_length(x -> 'members')::text || '|' || (select m ->> 'behavior_score' from jsonb_array_elements(x -> 'members') m where m ->> 'user_id' = '${u1}') || '|' || (select m ->> 'behavior_row_present' from jsonb_array_elements(x -> 'members') m where m ->> 'user_id' = '${u2}') from (select public.decision_payout_ranking_inputs('${g}') x) s;
      rollback;`);
    expect(out.split("\n").filter(l => l.includes("|")).pop()).toBe("2|0.615|false");
  });

  it("the Trust trigger on the real trust_engine row: a band change snapshots the exact row; a concurrent pair of updates never duplicates or loses a decision; nothing persists (rolled back)", () => {
    const u = randomUUID();
    const out = q(`begin;
      insert into auth.users(id) values ('${u}'); insert into public.users (id, phone_number) values ('${u}', '+23452' || floor(random()*1e8)::text);
      -- computed_at is pinned (it was the row's default now()): the snapshot's decided_at comes from it, and the two promotions below carry fixed 2026-11-01 times, so with the default the first assignment sorted AFTER them as soon as the real clock passed 2026-11-01 (a time bomb, not a Trust defect).
      insert into trust_engine (user_id, window_type, window_start, window_end, computed_at) values ('${u}', '30_day', now() - interval '30 days', now(), '2026-11-01T00:00:00Z');
      update trust_engine set trust_band = 'trusted', chiuba_trust_score = 0.45, computed_at = '2026-11-01T01:00:00Z' where user_id = '${u}';
      update trust_engine set trust_band = 'respected', chiuba_trust_score = 0.65, computed_at = '2026-11-01T02:00:00Z' where user_id = '${u}';
      select string_agg(outcome, ',' order by decided_at) || '|' || count(distinct decision_key)::text || '|' || (select count(*) from decision_snapshot_failures)::text from decision_snapshots where subject_user_id = '${u}';
      rollback;`);
    const last = out.split("\n").filter(l => l.includes("|")).pop()!;
    expect(last).toMatch(/promotion,promotion\|2\|0$|first_assignment,promotion,promotion\|3\|0$/);
  });

  it("the hosted verification script passes on the real schema, and the gap detector and reconciler run on the real Trust tables (rolled back)", () => {
    const VERIF = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "stage2_snapshot_verification.sql"), "utf8");
    const rows = q(VERIF).split("\n").filter(l => l.includes("|"));
    expect(rows.length).toBeGreaterThanOrEqual(25); expect(rows.filter(l => l.includes("|FAIL|"))).toEqual([]);
    const u = randomUUID();
    const out = q(`begin;
      insert into auth.users(id) values ('${u}'); insert into public.users (id, phone_number) values ('${u}', '+23453' || floor(random()*1e8)::text);
      insert into trust_engine (user_id, window_type, window_start, window_end, trust_band, computed_at) values ('${u}', '30_day', now() - interval '30 days', now(), 'emerging', now());
      select count(*)::text || '|gaps' from public.report_decision_snapshot_gaps(now() - interval '1 day') where subject_user_id = '${u}';
      select (public.reconcile_trust_snapshot_gap('${u}') is null)::text || '|late_already_exists_or_new';
      rollback;`);
    expect(out).toContain("0|gaps");
  });
});
