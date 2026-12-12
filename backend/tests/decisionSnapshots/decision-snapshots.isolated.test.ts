import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { bootBase } from "../evidence/harness";

// Stage 2 decision snapshots on a REAL PostgreSQL engine (PGlite, in-process; single session, so true concurrency is covered by the live file
// decision-snapshots.live.test.ts, which needs the local cluster). The migration under test is the TRACKED file; fixtures carry only the columns it reads.
// The TypeScript module talks to this database through a small adapter that runs every call as the backend role (service_role).

const holder = vi.hoisted(() => ({ rpc: async (_n: string, _a: any): Promise<any> => ({ data: null, error: { message: "no adapter" } }), from: (_t: string): any => { throw new Error("no from"); } }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { rpc: (n: string, a: any) => holder.rpc(n, a), from: (t: string) => holder.from(t) } }));
vi.mock("../../src/lib/groupRotation", () => ({ getRotationInfo: async () => ({ rotationNumber: 1, startCycle: 1 }) }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ getOutstandingDebtSummary: async () => ({ hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }) }));
vi.mock("../../src/lib/groupLimits", () => ({ countGroupsLed: async () => 0, countActiveMemberships: async () => 0 }));

import { buildPayoutRanking, decidePayoutOrderRecorded, recordDecisionSnapshot, reproduceLeadershipDecision, recordLeadershipDecision, explainRanking, digest16, type CapturedRankingInputs, type SnapshotHeader, type LeadershipInputs } from "../../src/lib/decisionSnapshots";
import { rankPayoutOrder } from "../../src/lib/rules";
import { rankByCriteria } from "../../src/lib/payoutRanking";
import { fakeSupabase, db as fdb, resetAll } from "../helpers/fakeMoney";

const MIG = path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261101100000_decision_snapshots.sql");
// R-01 (Day 107): the mutation tests below replace multi-line SQL text ("...\n  RETURNING..."); a CRLF checkout would make those replacements silently not apply and the "mutation must break" assertions fail, so the migration text is normalised to LF.
const migSql = () => fs.readFileSync(MIG, "utf8").replace(/\r\n/g, "\n");
const CONF_MIG = path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261105110000_decision_snapshot_trust_confidence_and_window.sql");
const CONF_DOWN = path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261105110000_decision_snapshot_trust_confidence_and_window.down.sql");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const G = "11111111-1111-4111-8111-111111111111";

async function boot(mutate?: (sql: string) => string): Promise<PGlite> {
  const db = await bootBase();
  await db.exec(`
    ALTER TABLE groups ADD COLUMN IF NOT EXISTS migration_checkpoint_id uuid;
    ALTER TABLE group_members ADD COLUMN IF NOT EXISTS total_contributions_made integer DEFAULT 0;
    ALTER TABLE group_members ADD COLUMN IF NOT EXISTS total_contributions_missed integer DEFAULT 0;
    CREATE TABLE IF NOT EXISTS group_migration_members (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), checkpoint_id uuid, user_id uuid, claimed_payout_received boolean DEFAULT false);
    CREATE TABLE IF NOT EXISTS group_behavior_metrics (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, window_type text, group_behavior_score numeric, computed_at timestamptz);
    CREATE TABLE IF NOT EXISTS trust_engine (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, window_type text NOT NULL DEFAULT '30_day', trust_band text, maturity_stage text,
      chiuba_trust_score numeric, raw_trust_score numeric, trust_model_version text, computation_version text, computed_at timestamptz, window_start timestamptz, window_end timestamptz,
      account_age_days integer, total_circles_completed integer, minimum_inputs_reached boolean DEFAULT true, is_cold_start boolean DEFAULT false, severe_violation boolean DEFAULT false,
      in_recovery_mode boolean DEFAULT false, score_velocity_cap numeric, max_single_drop numeric, recovery_cap numeric, velocity_cap_hit boolean DEFAULT false,
      display_message text, inputs_snapshot jsonb, UNIQUE (user_id, window_type));
    -- columns the 20261105110000 function reads (the live columns; trust_engine.confidence_band really defaults to 'low' on Chiuba-dev, reproduced here)
    ALTER TABLE trust_engine ADD COLUMN IF NOT EXISTS confidence_band text DEFAULT 'low'; ALTER TABLE trust_engine ADD COLUMN IF NOT EXISTS confidence_score numeric DEFAULT 0;
    ALTER TABLE group_behavior_metrics ADD COLUMN IF NOT EXISTS window_start timestamptz; ALTER TABLE group_behavior_metrics ADD COLUMN IF NOT EXISTS window_end timestamptz;`);
  await db.exec(mutate ? mutate(migSql()) : migSql());
  await db.exec(fs.readFileSync(CONF_MIG, "utf8"));   // 20261105110000: confidence + observation window in the ranking inputs
  holder.rpc = async (name: string, args: any) => {
    const sql: Record<string, string> = {
      record_decision_snapshot: "SELECT * FROM public.record_decision_snapshot($1::jsonb, $2::jsonb)",
      decision_payout_ranking_inputs: "SELECT public.decision_payout_ranking_inputs($1::uuid) AS decision_payout_ranking_inputs",
      link_decision_snapshots: "SELECT public.link_decision_snapshots($1::uuid, $2::uuid, $3, $4, $5::uuid) AS link_decision_snapshots",
    };
    const params: Record<string, unknown[]> = {
      record_decision_snapshot: [JSON.stringify(args.p_header), JSON.stringify(args.p_candidates ?? [])],
      decision_payout_ranking_inputs: [args.p_group_id],
      link_decision_snapshots: [args.p_from, args.p_to, args.p_type, args.p_note ?? null, args.p_actor ?? null],
    };
    try {
      await db.exec("SET ROLE service_role");
      const r = await db.query<any>(sql[name], params[name]);
      return { data: name === "decision_payout_ranking_inputs" ? r.rows[0].decision_payout_ranking_inputs : name === "link_decision_snapshots" ? r.rows[0].link_decision_snapshots : r.rows, error: null };
    } catch (e: any) { return { data: null, error: { message: e.message, code: e.code } }; }
    finally { await db.exec("RESET ROLE"); }
  };
  return db;
}
const q = async (db: PGlite, sql: string, p: unknown[] = []) => (await db.query<any>(sql, p)).rows;
const fails = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e: any) { return e as { message: string; code?: string }; } };
const seedGroup = async (db: PGlite, members: { n: number; made?: number; missed?: number; trust?: number | null; behavior?: number | null; trustAt?: string; behAt?: string }[]) => {
  await db.query(`INSERT INTO groups (id, name, created_by, contribution_amount, contribution_frequency, start_date) VALUES ($1, 'G', $2, 5000, 'weekly', '2026-01-01')`, [G, U(999)]);
  for (const m of members) {
    await db.query(`INSERT INTO group_members (id, group_id, user_id, status, total_contributions_made, total_contributions_missed) VALUES ($1, $2, $3, 'active', $4, $5)`, [U(5000 + m.n), G, U(m.n), m.made ?? 0, m.missed ?? 0]);
    if (m.trust !== null && m.trust !== undefined) await db.query(`INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band, computed_at) VALUES ($1, $2, 'emerging', $3)`, [U(m.n), m.trust, m.trustAt ?? "2026-10-31T00:00:00Z"]);
    if (m.behavior !== null && m.behavior !== undefined) await db.query(`INSERT INTO group_behavior_metrics (user_id, window_type, group_behavior_score, computed_at) VALUES ($1, 'lifetime', $2, $3)`, [U(m.n), m.behavior, m.behAt ?? "2026-10-31T00:00:00Z"]);
  }
};
const hdr = (key: string, over: Partial<SnapshotHeader> = {}): SnapshotHeader => ({
  decision_key: key, category: "ranking", decision_type: "payout_order_test", group_id: G, decided_at: "2026-11-01T10:00:00Z", outcome: "order_decided", outcome_detail: { order: [] },
  inputs: { a: 1 }, engine_version: "v1", reason_codes: ["X"], explanation: "because", responsible_process: "test", ...over,
});
const cand = (n: number, rank: number | null, over: Record<string, unknown> = {}) => ({ subject_user_id: U(n), member_id: null, eligible: rank !== null, exclusion_reasons: rank === null ? [{ rule: "R", detail: "d" }] : [], inputs: {}, criteria: [], draw_key: null, rank, ...over });

let dbs: PGlite[] = [];
const open = async (m?: (s: string) => string) => { const d = await boot(m); dbs.push(d); return d; };
afterEach(async () => { for (const d of dbs) await d.close(); dbs = []; });
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("decision snapshot storage on real PostgreSQL", () => {
  it("records header and candidates atomically, preserves every input exactly, and a retry returns the SAME snapshot (no duplicate)", async () => {
    const db = await open();
    const header = hdr("payout_ranking:activation:g1:rotation-1:abc", { inputs: { members: [{ user_id: U(1), made: 3 }], note: "exact" }, thresholds: { cap: 2 }, policy_versions: { engine: "v1" }, missing_evidence: [{ item: "x", status: "missing" }] });
    const a = await recordDecisionSnapshot(header, [cand(1, 1), cand(2, 2), cand(3, null)] as any);
    const b = await recordDecisionSnapshot(header, [cand(1, 1), cand(2, 2), cand(3, null)] as any);
    expect(a.replayed).toBe(false); expect(b.replayed).toBe(true); expect(b.snapshotId).toBe(a.snapshotId);
    expect(await q(db, "select count(*)::int n from decision_snapshots where category = 'ranking'")).toEqual([{ n: 1 }]); expect(await q(db, "select count(*)::int n from decision_snapshot_candidates")).toEqual([{ n: 3 }]);
    const [row] = await q(db, "select * from decision_snapshots");
    expect(row.inputs).toEqual(header.inputs); expect(row.thresholds).toEqual({ cap: 2 }); expect(row.policy_versions).toEqual({ engine: "v1" }); expect(row.missing_evidence).toEqual(header.missing_evidence);
    expect(row.reason_codes).toEqual(["X"]); expect(row.db_txid).toBeTruthy(); expect(row.inputs_hash).toHaveLength(32);
  });

  it("the same key with DIFFERENT content is refused (DS409) and the original is untouched", async () => {
    const db = await open(); const k = "payout_ranking:activation:g1:rotation-1:zzz";
    await recordDecisionSnapshot(hdr(k, { inputs: { v: 1 } }), [cand(1, 1)] as any);
    const e = await fails(() => recordDecisionSnapshot(hdr(k, { inputs: { v: 2 } }), [cand(1, 1)] as any));
    expect(e?.message).toMatch(/decision_snapshot_conflict/); expect((e as any).sqlstate).toBe("DS409");
    expect((await q(db, "select inputs from decision_snapshots"))[0].inputs).toEqual({ v: 1 });
  });

  it("a failure while writing candidates rolls the whole decision back: no header without its candidates (duplicate rank)", async () => {
    const db = await open();
    const e = await fails(() => recordDecisionSnapshot(hdr("payout_ranking:activation:g1:rotation-1:dup"), [cand(1, 1), cand(2, 1)] as any));
    expect(e).not.toBeNull(); expect(await q(db, "select count(*)::int n from decision_snapshots where category = 'ranking'")).toEqual([{ n: 0 }]); expect(await q(db, "select count(*)::int n from decision_snapshot_candidates")).toEqual([{ n: 0 }]);
  });

  it("malformed or fabricated-looking records are rejected: bad category, empty reasons, empty explanation, missing key, non-object inputs", async () => {
    await open();
    for (const bad of [hdr("payout_ranking:x:1:1:1", { category: "bogus" as any }), hdr("payout_ranking:x:1:1:2", { reason_codes: [] }), hdr("payout_ranking:x:1:1:3", { explanation: "" }), hdr("short", {}), hdr("payout_ranking:x:1:1:5", { inputs: [] as any })]) {
      expect(await fails(() => recordDecisionSnapshot(bad, []))).not.toBeNull();
    }
  });

  it("APPEND-ONLY: update, delete and truncate are refused on all four tables, even for the table owner and a superuser session", async () => {
    const db = await open();
    const { snapshotId } = await recordDecisionSnapshot(hdr("payout_ranking:activation:g1:rotation-1:imm"), [cand(1, 1)] as any);
    await db.query("select public.link_decision_snapshots($1::uuid, null, 'review', 'looked', null)", [snapshotId]);
    await db.exec("INSERT INTO decision_snapshot_failures (decision_key, decision_type) VALUES ('k', 't')");
    for (const t of ["decision_snapshots", "decision_snapshot_candidates", "decision_snapshot_links", "decision_snapshot_failures"]) {
      for (const stmt of [`UPDATE ${t} SET id = DEFAULT`, `DELETE FROM ${t}`, `TRUNCATE ${t} CASCADE`]) {
        const e = await fails(() => db.exec(stmt)); expect(e?.message, `${stmt}`).toMatch(/decision_snapshot_immutable/);
      }
    }
    await db.exec("SET session_replication_role = replica");   // a replica session skips ORIGIN triggers; ALWAYS triggers still fire
    expect((await fails(() => db.exec("DELETE FROM decision_snapshots")))?.message).toMatch(/decision_snapshot_immutable/);
    await db.exec("SET session_replication_role = origin");
  });

  it("ACCESS: API roles read and write nothing; the backend role can read and call the recorder, but cannot INSERT or UPDATE directly; the recorder is not callable by anon", async () => {
    const db = await open();
    await recordDecisionSnapshot(hdr("payout_ranking:activation:g1:rotation-1:acl"), [cand(1, 1)] as any);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`SET ROLE ${role}`);
      expect((await fails(() => db.query("select * from decision_snapshots")))?.message).toMatch(/permission denied/);
      expect((await fails(() => db.query("select * from record_decision_snapshot('{}'::jsonb, '[]'::jsonb)")))?.message).toMatch(/permission denied/);
      await db.exec("RESET ROLE");
    }
    await db.exec("SET ROLE service_role");
    expect((await q(db, "select count(*)::int n from decision_snapshots where category = 'ranking'"))[0].n).toBe(1);
    expect((await fails(() => db.exec("INSERT INTO decision_snapshots (decision_key) VALUES ('x')")))?.message).toMatch(/permission denied/);
    expect((await fails(() => db.exec("UPDATE decision_snapshots SET outcome = 'x'")))?.message).toMatch(/permission denied/);
    await db.exec("RESET ROLE");
    const defs = await q(db, `select proname, prosecdef, coalesce(array_to_string(proconfig, ','), '') cfg from pg_proc where proname in ('record_decision_snapshot','link_decision_snapshots','decision_payout_ranking_inputs','capture_trust_change_snapshot')`);
    expect(defs).toHaveLength(4); for (const f of defs) { expect(f.prosecdef).toBe(true); expect(f.cfg).toMatch(/search_path=pg_catalog, public/); }
  });

  it("links: a correction or review is a NEW linked record; the original snapshot is untouched; a self-link is refused", async () => {
    const db = await open();
    const a = await recordDecisionSnapshot(hdr("payout_ranking:activation:g1:rotation-1:a"), [cand(1, 1)] as any);
    const b = await recordDecisionSnapshot(hdr("payout_ranking:activation:g1:rotation-1:b", { inputs: { a: 2 } }), [cand(1, 1)] as any);
    const before = JSON.stringify(await q(db, "select * from decision_snapshots order by decision_key"));
    const r = await holder.rpc("link_decision_snapshots", { p_from: a.snapshotId, p_to: b.snapshotId, p_type: "superseded_by", p_note: "inputs corrected", p_actor: null });
    expect(r.error).toBeNull();
    expect((await holder.rpc("link_decision_snapshots", { p_from: a.snapshotId, p_to: a.snapshotId, p_type: "review" })).error).not.toBeNull();
    expect((await holder.rpc("link_decision_snapshots", { p_from: a.snapshotId, p_to: b.snapshotId, p_type: "edit" })).error).not.toBeNull();
    expect(JSON.stringify(await q(db, "select * from decision_snapshots order by decision_key"))).toBe(before);
    expect((await q(db, "select link_type from decision_snapshot_links")).map(x => x.link_type)).toEqual(["superseded_by"]);
  });
});

describe("Trust band and maturity changes are captured by the database in the same transaction", () => {
  const trust = (db: PGlite, u: number, band: string, score: number, at: string, mat = "seed") =>
    db.query(`INSERT INTO trust_engine (user_id, chiuba_trust_score, raw_trust_score, trust_band, maturity_stage, trust_model_version, computation_version, computed_at, account_age_days, total_circles_completed)
              VALUES ($1, $2, $2, $3, $4, 'tm-1', 'cv-1', $5, 120, 1)
              ON CONFLICT (user_id, window_type) DO UPDATE SET chiuba_trust_score = EXCLUDED.chiuba_trust_score, raw_trust_score = EXCLUDED.raw_trust_score, trust_band = EXCLUDED.trust_band,
                maturity_stage = EXCLUDED.maturity_stage, computed_at = EXCLUDED.computed_at`, [U(u), score, band, mat, at]);

  it("first assignment, promotion and demotion each create ONE snapshot with the exact stored inputs; an unchanged band creates none", async () => {
    const db = await open();
    await trust(db, 1, "emerging", 0.1, "2026-10-01T00:00:00Z");
    await trust(db, 1, "emerging", 0.15, "2026-10-02T00:00:00Z");           // score moved, band did not
    await trust(db, 1, "trusted", 0.45, "2026-10-03T00:00:00Z");           // promotion
    await trust(db, 1, "known", 0.3, "2026-10-04T00:00:00Z");               // demotion
    const rows = await q(db, "select decision_type, outcome, outcome_detail, inputs, reason_codes, engine_version, policy_versions from decision_snapshots order by decided_at");
    expect(rows.map(r => r.outcome)).toEqual(["first_assignment", "promotion", "demotion"]);
    expect(rows[1].outcome_detail).toMatchObject({ previous_band: "emerging", new_band: "trusted", new_trust_score: "0.45" });
    expect(rows[1].inputs).toMatchObject({ trust_band: "trusted", chiuba_trust_score: 0.45, trust_model_version: "tm-1" });
    expect(rows[1].reason_codes).toEqual(["TRUST_BAND_PROMOTION"]); expect(rows[1].engine_version).toBe("tm-1"); expect(rows[1].policy_versions).toMatchObject({ computation_version: "cv-1" });
    expect(rows[2].reason_codes).toEqual(["TRUST_BAND_DEMOTION"]);
  });

  it("a maturity-stage change is its own decision; a later score or band change never alters an earlier snapshot", async () => {
    const db = await open();
    await trust(db, 2, "known", 0.3, "2026-10-01T00:00:00Z", "seed");
    await trust(db, 2, "known", 0.31, "2026-10-02T00:00:00Z", "growing");
    const snap1 = JSON.stringify(await q(db, "select * from decision_snapshots order by decision_key"));
    expect((await q(db, "select decision_type from decision_snapshots order by decided_at")).map(r => r.decision_type)).toEqual(["trust_band_change", "trust_maturity_change"]);
    await trust(db, 2, "respected", 0.7, "2026-10-09T00:00:00Z", "growing");
    const after = await q(db, "select * from decision_snapshots order by decision_key");
    const early = after.filter(r => JSON.stringify(r) && snap1.includes(r.id));
    expect(JSON.stringify(early)).toBe(snap1);          // the first two rows are byte-identical to before
    expect(after).toHaveLength(3);
  });

  it("if the snapshot cannot be written, the Trust write STILL succeeds and the failure is recorded (derived-decision policy); no silent loss", async () => {
    const db = await open();
    await trust(db, 3, "emerging", 0.1, "2026-10-01T00:00:00Z");
    await db.exec("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID");
    await trust(db, 3, "trusted", 0.5, "2026-10-02T00:00:00Z");
    expect((await q(db, "select trust_band from trust_engine where user_id = $1", [U(3)]))[0].trust_band).toBe("trusted");
    const f = await q(db, "select decision_type, source_table, sqlstate from decision_snapshot_failures");
    expect(f).toEqual([{ decision_type: "trust_band_change", source_table: "trust_engine", sqlstate: "23514" }]);
  });
});

describe("payout ranking: recorded, reproducible, equivalent to the live ranking", () => {
  it("decision_payout_ranking_inputs returns one consistent read including missing rows and migration claims", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, missed: 1, trust: 0.5, behavior: 70 }, { n: 2, trust: null, behavior: null }]);
    const r = await holder.rpc("decision_payout_ranking_inputs", { p_group_id: G });
    expect(r.error).toBeNull(); const m = r.data.members;
    expect(m).toHaveLength(2);
    expect(m.find((x: any) => x.user_id === U(1))).toMatchObject({ made: 4, missed: 1, trust_row_present: true, trust_score: 0.5, behavior_row_present: true, behavior_score: 70 });
    expect(m.find((x: any) => x.user_id === U(2))).toMatchObject({ trust_row_present: false, trust_score: null, behavior_row_present: false });
  });

  it("end to end: ranks, preserves every input and a retry with identical inputs returns the same snapshot; the stored data reproduces the order", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 5, trust: 0.45, behavior: 60 }, { n: 2, made: 5, trust: 0.9, behavior: 60 }, { n: 3, made: 1, missed: 1, trust: 0.1, behavior: 80 }, { n: 4, trust: null, behavior: null, trustAt: "2026-01-01T00:00:00Z" }]);
    const now = () => new Date("2026-11-01T10:00:00Z");
    const r1 = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "test", now });
    const r2 = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "test", now });
    expect(r2.replayed).toBe(true); expect(r2.snapshotId).toBe(r1.snapshotId); expect(r2.order).toEqual(r1.order);
    expect(await q(db, "select count(*)::int n from decision_snapshots where category = 'ranking'")).toEqual([{ n: 1 }]);
    expect(r1.order[0].userId).toBe(U(3));                                           // highest Group Behaviour score wins first
    const stored = await q(db, "select subject_user_id, eligible, rank, criteria, inputs from decision_snapshot_candidates order by rank");
    expect(stored.map(s => s.subject_user_id)).toEqual(r1.order.map(o => o.userId));
    // reproduction from the STORED criteria alone
    const re = rankByCriteria(stored.map(s => ({ entity: s.subject_user_id, criteria: s.criteria.map((c: any) => ({ value: c.value, direction: c.direction })) })));
    expect(re).toEqual(r1.order.map(o => o.userId));
    // missing and stale evidence is explicit
    const [h] = await q(db, "select missing_evidence, thresholds, policy_versions, reason_codes from decision_snapshots where category = 'ranking'");
    expect(h.missing_evidence.some((m: any) => m.user_id === U(4) && m.item === "trust_score" && m.status === "missing" && m.treated_as === 0)).toBe(true);
    expect(h.thresholds.criteria_order[0]).toMatch(/group_behavior_score/); expect(h.policy_versions.ranking_engine).toBe("payout-rank-lexicographic-v1");
    expect(explainRanking(stored as any, U(3))).toMatch(/Ranked 1st of 4/);
    expect(explainRanking(stored as any, U(4))).toMatch(/Ranked 4 of 4/);
  });

  it("historical snapshots are unchanged after members' counters, scores and the group change; a changed input is a NEW decision, the old one stays", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 2, trust: 0.3, behavior: 50 }, { n: 2, made: 2, trust: 0.3, behavior: 50 }]);
    const now = () => new Date("2026-11-01T10:00:00Z");
    const first = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const frozen = JSON.stringify(await q(db, "select * from decision_snapshots")) + JSON.stringify(await q(db, "select * from decision_snapshot_candidates order by id"));
    await db.exec(`UPDATE group_members SET total_contributions_made = 9; UPDATE trust_engine SET chiuba_trust_score = 0.99; UPDATE group_behavior_metrics SET group_behavior_score = 1`);
    expect(JSON.stringify(await q(db, "select * from decision_snapshots")) + JSON.stringify(await q(db, "select * from decision_snapshot_candidates order by id"))).toBe(frozen);
    const second = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    expect(second.snapshotId).not.toBe(first.snapshotId); expect(await q(db, "select count(*)::int n from decision_snapshots where category = 'ranking'")).toEqual([{ n: 2 }]);
  });

  it("migrated group: members who claim an earlier real-world payout are recorded as EXCLUDED with their reason, only in the initial rotation", async () => {
    const db = await open();
    const ck = U(7777);
    await seedGroup(db, [{ n: 1, made: 1, trust: 0.2, behavior: 10 }, { n: 2, made: 1, trust: 0.2, behavior: 10 }]);
    await db.query("UPDATE groups SET migration_checkpoint_id = $1 WHERE id = $2", [ck, G]);
    await db.query("INSERT INTO group_migration_members (checkpoint_id, user_id, claimed_payout_received) VALUES ($1, $2, true)", [ck, U(2)]);
    const r = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t" });
    expect(r.order.map(o => o.userId)).toEqual([U(1)]);
    const ex = await q(db, "select subject_user_id, eligible, rank, exclusion_reasons from decision_snapshot_candidates where not eligible");
    expect(ex).toEqual([{ subject_user_id: U(2), eligible: false, rank: null, exclusion_reasons: [{ rule: "MIGRATION_ALREADY_PAID", detail: expect.stringContaining("before joining Chiuba") }] }]);
  });

  it("FAIL CLOSED: if the snapshot cannot be persisted, no order is returned", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, trust: 0.2, behavior: 10 }]);
    await db.exec("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID");
    await expect(decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t" })).rejects.toThrow(/decision snapshot not recorded/);
  });
});

// A seeded pseudo-random generator so the property test is reproducible.
const prng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

describe("EQUIVALENCE: the recorded ranking equals the live rankPayoutOrder on the same data (200 seeded cohorts)", () => {
  it("same order for random cohorts including ties, missing score rows, no history and migrated exclusions", async () => {
    const rnd = prng(20261101); const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    holder.from = (t: string) => fakeSupabase.from(t);
    let mismatches = 0;
    for (let iter = 0; iter < 200; iter++) {
      resetAll();
      const n = 2 + Math.floor(rnd() * 7); const migrated = rnd() < 0.3; const ck = migrated ? "ck-1" : null;
      const members: any[] = [];
      for (let i = 1; i <= n; i++) {
        members.push({ n: i, made: pick([0, 0, 1, 2, 5, 9]), missed: pick([0, 0, 0, 1, 3]), trust: pick([undefined, 0, 0.19, 0.2, 0.45, 0.8, 0.95]), behavior: pick([undefined, 0, 40, 40, 75]), paid: migrated && rnd() < 0.4 });
      }
      (fdb as any).groups = [{ id: G, migration_checkpoint_id: ck }];
      (fdb as any).group_members = members.map(m => ({ id: U(5000 + m.n), group_id: G, user_id: U(m.n), status: "active", total_contributions_made: m.made, total_contributions_missed: m.missed, joined_at: "2026-01-01" }));
      (fdb as any).trust_engine = members.filter(m => m.trust !== undefined).map(m => ({ user_id: U(m.n), chiuba_trust_score: m.trust }));
      (fdb as any).group_behavior_metrics = members.filter(m => m.behavior !== undefined).map(m => ({ user_id: U(m.n), window_type: "lifetime", group_behavior_score: m.behavior }));
      (fdb as any).group_migration_members = members.filter(m => m.paid).map(m => ({ checkpoint_id: ck, user_id: U(m.n), claimed_payout_received: true }));
      const live = await rankPayoutOrder(G);
      const captured: CapturedRankingInputs = { read_at: "2026-11-01T00:00:00Z", group_id: G, migration_checkpoint_id: ck, members: members.map(m => ({
        member_id: U(5000 + m.n), user_id: U(m.n), made: m.made, missed: m.missed, joined_at: "2026-01-01", trust_row_present: m.trust !== undefined, trust_score: m.trust ?? null, trust_computed_at: null,
        behavior_row_present: m.behavior !== undefined, behavior_score: m.behavior ?? null, behavior_computed_at: null, migration_paid_claim: !!m.paid })) };
      const built = buildPayoutRanking(captured, 1, "2026-11-01T00:00:00Z");
      if (JSON.stringify(live.map(l => l.userId)) !== JSON.stringify(built.order.map(o => o.userId))) mismatches++;
    }
    expect(mismatches).toBe(0);
  }, 120_000);
});

describe("leadership eligibility", () => {
  const inp = (over: Partial<LeadershipInputs> = {}): LeadershipInputs => ({ outstanding_ef_debt: { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }, groups_led_now: 0, max_groups_led: 2, ...over });
  it("reproduces the two rules in order: Emergency Fund debt first, then the leadership limit", () => {
    expect(reproduceLeadershipDecision(inp())).toMatchObject({ allowed: true, reasonCode: "ALL_LEADERSHIP_RULES_PASSED" });
    expect(reproduceLeadershipDecision(inp({ groups_led_now: 2 }))).toMatchObject({ allowed: false, reasonCode: "LEADERSHIP_LIMIT_REACHED" });
    expect(reproduceLeadershipDecision(inp({ outstanding_ef_debt: { hasOutstanding: true, totalOutstanding: 500, debtCount: 1 }, groups_led_now: 2 }))).toMatchObject({ allowed: false, reasonCode: "EF_DEBT_OUTSTANDING" });
  });
  it("records an approval and a rejection with inputs, thresholds, rule ids and explanation; a retry with the same request key is the same snapshot; an inconsistency is flagged, not hidden", async () => {
    const db = await open();
    const base = { userId: U(1), groupId: G, decisionType: "leader_transfer_eligibility", responsibleProcess: "test", now: () => new Date("2026-11-01T10:00:00Z") };
    const ok = await recordLeadershipDecision({ ...base, requestKey: "req-1", inputs: inp(), live: { allowed: true, ruleId: null, reason: "All rules passed" } });
    const again = await recordLeadershipDecision({ ...base, requestKey: "req-1", inputs: inp(), live: { allowed: true, ruleId: null, reason: "All rules passed" } });
    expect(again.replayed).toBe(true); expect(again.snapshotId).toBe(ok.snapshotId); expect(ok.consistent).toBe(true);
    const no = await recordLeadershipDecision({ ...base, requestKey: "req-2", inputs: inp({ groups_led_now: 2 }), live: { allowed: false, ruleId: "b1c2d3e4-0016-0000-0000-000000000016", reason: "limit" } });
    expect(no.consistent).toBe(true);
    const drift = await recordLeadershipDecision({ ...base, requestKey: "req-3", inputs: inp({ groups_led_now: 2 }), live: { allowed: true, ruleId: null, reason: "All rules passed" } });
    expect(drift.consistent).toBe(false);
    const rows = await q(db, "select outcome, reason_codes, thresholds, explanation, outcome_detail from decision_snapshots order by decision_key");
    expect(rows.map(r => r.outcome)).toEqual(["eligible", "ineligible", "eligible"]);
    expect(rows[1].reason_codes).toEqual(["LEADERSHIP_LIMIT_REACHED"]); expect(rows[1].thresholds).toEqual({ MAX_GROUPS_LED_BY_USER: 2 }); expect(rows[1].explanation).toMatch(/already leading the maximum number of groups/);
    expect(rows[2].reason_codes).toContain("INPUTS_CHANGED_DURING_DECISION"); expect(rows[2].outcome_detail.consistent).toBe(false);
  });
});

describe("explanation digest", () => { it("digest16 is stable regardless of key order", () => { expect(digest16({ a: 1, b: { c: 2, d: 3 } })).toBe(digest16({ b: { d: 3, c: 2 }, a: 1 })); }); });

// ── MUTATION TESTS: each safeguard is deliberately broken in the migration text, and a test must then FAIL (the safeguard is real, not decorative). ──
describe("mutation tests: breaking a safeguard makes its test fail", () => {
  const immutableHolds = async (db: PGlite) => {
    await recordDecisionSnapshot(hdr("payout_ranking:activation:g1:rotation-1:mut"), [cand(1, 1)] as any);
    await db.exec("SET session_replication_role = replica");
    const e = await fails(() => db.exec("DELETE FROM decision_snapshots")); await db.exec("SET session_replication_role = origin");
    return e !== null;
  };
  it("M1: without ENABLE ALWAYS the immutability trigger can be bypassed by a replica session", async () => {
    expect(await immutableHolds(await open())).toBe(true);
    const bad = await open(s => s.replace("EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER trg_%s_immutable_row', t, t);", "NULL;"));
    expect(await immutableHolds(bad)).toBe(false);
  });
  it("M2: without the content-hash check a conflicting decision silently reuses the old snapshot", async () => {
    const run = async (db: PGlite) => { await recordDecisionSnapshot(hdr("payout_ranking:x:1:1:m2", { inputs: { v: 1 } }), []); return (await fails(() => recordDecisionSnapshot(hdr("payout_ranking:x:1:1:m2", { inputs: { v: 2 } }), []))) !== null; };
    expect(await run(await open())).toBe(true);
    const bad = await open(s => s.replace("IF v_existing_hash IS DISTINCT FROM v_hash THEN", "IF false THEN"));
    expect(await run(bad)).toBe(false);
  });
  it("M3: without ON CONFLICT DO NOTHING a retry fails instead of returning the same snapshot", async () => {
    const run = async () => { const h = hdr("payout_ranking:x:1:1:m3"); await recordDecisionSnapshot(h, []); return (await fails(() => recordDecisionSnapshot(h, []))) === null; };
    await open(); expect(await run()).toBe(true);
    await open(s => s.replace("ON CONFLICT (decision_key) DO NOTHING\n  RETURNING id INTO v_id;", "RETURNING id INTO v_id;"));
    expect(await run()).toBe(false);
  });
  it("M4: granting INSERT to the backend role lets anyone fabricate a snapshot directly", async () => {
    const tryDirect = async (db: PGlite) => { await db.exec("SET ROLE service_role"); const e = await fails(() => db.exec(`INSERT INTO decision_snapshots (decision_key, category, decision_type, decided_at, outcome, outcome_detail, inputs, engine_version, reason_codes, explanation, responsible_process, inputs_hash) VALUES ('fabricated-key-1', 'ranking', 'payout_order_x', now(), 'o', '{}', '{}', 'v', ARRAY['X'], 'invented', 'p', 'h')`)); await db.exec("RESET ROLE"); return e !== null; };
    expect(await tryDirect(await open())).toBe(true);
    expect(await tryDirect(await open(s => s.replace("GRANT SELECT ON TABLE public.%I TO service_role", "GRANT SELECT, INSERT ON TABLE public.%I TO service_role")))).toBe(false);
  });
  it("M5: without the capture exception handler a snapshot failure blocks the Trust write", async () => {
    const run = async (db: PGlite) => { await db.exec("INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band) VALUES ('" + U(1) + "', 0.1, 'emerging')"); await db.exec("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID"); return (await fails(() => db.exec("UPDATE trust_engine SET trust_band = 'trusted'"))) === null; };
    expect(await run(await open())).toBe(true);
    expect(await run(await open(s => s.replace("EXCEPTION WHEN OTHERS THEN", "EXCEPTION WHEN no_data_found THEN")))).toBe(false);
  });
  it("M6: without the candidates atomicity (rank uniqueness) two members can share a rank", async () => {
    const run = async (db: PGlite) => (await fails(() => recordDecisionSnapshot(hdr("payout_ranking:x:1:1:m6"), [cand(1, 1), cand(2, 1)] as any))) !== null;
    expect(await run(await open())).toBe(true);
    expect(await run(await open(s => s.replace("CREATE UNIQUE INDEX IF NOT EXISTS decision_snapshot_candidates_rank_uniq", "CREATE INDEX IF NOT EXISTS decision_snapshot_candidates_rank_uniq")))).toBe(false);
  });
});

// ── Stage 3B alignment: each snapshot states which intelligence components contributed, which did not, and what was unknown. Real PostgreSQL engine (PGlite) + the tracked migration. ──────────────
import { explainDecision, COMPONENT_NAMES, COMPONENT_BLOCK_VERSION } from "../../src/lib/decisionComponents";
describe("decision snapshots state which intelligence components contributed (Stage 3B alignment)", () => {
  const now = () => new Date("2026-11-01T10:00:00Z");
  const header = async (db: PGlite) => (await q(db, "select * from decision_snapshots where category = 'ranking'"))[0];

  it("a payout-ranking snapshot lists exactly the components the ranking reads and says the others did NOT contribute", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 5, trust: 0.45, behavior: 60 }, { n: 2, made: 3, trust: 0.2, behavior: 40 }]);
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "test", now });
    const b = (await header(db)).inputs.intelligence_components;
    expect(b.block_version).toBe(COMPONENT_BLOCK_VERSION);
    expect(b.contributed.map((c: any) => c.component)).toEqual(["obligation_evidence", "group_behaviour", "trust"]);
    expect([...b.did_not_contribute].sort()).toEqual(["capital_intelligence", "financial_capacity", "financial_identity", "group_health", "verified_identity"]);
    for (const n of b.did_not_contribute) expect(COMPONENT_NAMES).toContain(n);
    expect(b.contributed.find((c: any) => c.component === "trust")).toMatchObject({ kind: "calculated_assessment", window: "30_day", state: "measured" });
    expect(b.contributed.find((c: any) => c.component === "obligation_evidence")).toMatchObject({ kind: "observed_behaviour" });
    expect(b.separation_note).toMatch(/not merged into one number/);
  });

  it("UNKNOWN STAYS UNKNOWN: a member with no Trust row, no Group Behaviour row and no history is recorded as unknown (with what the decision treated it as), never as measured", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: 0.5, behavior: 70 }, { n: 2, trust: null, behavior: null }]);
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "test", now });
    const b = (await header(db)).inputs.intelligence_components;
    const trust = b.contributed.find((c: any) => c.component === "trust");
    expect(trust.subjects_by_state).toEqual({ measured: 1, unknown: 1 }); expect(trust.state).not.toBe("measured");
    expect(b.unknown_or_insufficient).toEqual(expect.arrayContaining([
      { component: "trust", subjects: 1, treated_as: "score 0 (no Trust row)" },
      { component: "group_behaviour", subjects: 1, treated_as: "score 0 (no lifetime Group Behaviour row)" },
      { component: "obligation_evidence", subjects: 1, treated_as: expect.stringContaining("neutral contribution consistency 0.5") }]));
  });

  it("with three-state enforcement, a Trust record without recorded input states is INSUFFICIENT in the snapshot (no band), and the legacy path says it used the stored band as stored", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: 0.5, behavior: 70 }, { n: 2, made: 4, trust: 0.4, behavior: 60 }]);
    const prev = process.env.TRUST_THREE_STATE_ENFORCEMENT; const prevFrom = holder.from;
    // The three-state path reads the stored Trust rows through supabase.from(); give it the SAME database (no reliance on a stub left by another test).
    holder.from = (_t: string): any => ({ select: (_c: string) => ({ in: async (_k: string, ids: string[]) => ({ data: await q(db, "select user_id, chiuba_trust_score, inputs_snapshot from trust_engine where user_id = any($1::uuid[])", [ids]), error: null }) }) });
    try {
      delete process.env.TRUST_THREE_STATE_ENFORCEMENT;
      await decidePayoutOrderRecorded(G, { purpose: "legacy", responsibleProcess: "test", now });
      process.env.TRUST_THREE_STATE_ENFORCEMENT = "true";
      await decidePayoutOrderRecorded(G, { purpose: "three_state", responsibleProcess: "test", now });
    } finally { holder.from = prevFrom; if (prev === undefined) delete process.env.TRUST_THREE_STATE_ENFORCEMENT; else process.env.TRUST_THREE_STATE_ENFORCEMENT = prev; }
    const rows = await q(db, "select decision_type, inputs from decision_snapshots where category = 'ranking' order by decision_type");
    const legacy = rows.find(r => r.decision_type === "payout_order_legacy")!.inputs.intelligence_components.contributed.find((c: any) => c.component === "trust");
    const three = rows.find(r => r.decision_type === "payout_order_three_state")!.inputs.intelligence_components.contributed.find((c: any) => c.component === "trust");
    expect(legacy).toMatchObject({ state: "measured", version: null }); expect(legacy.note).toMatch(/three-state enforcement was off/);
    expect(three).toMatchObject({ state: "insufficient", version: "trust-three-state-v1" }); expect(three.subjects_by_state).toEqual({ insufficient: 2 });
    expect(three.note).toMatch(/no band, never a low band/);
  });

  it("the component block does not change a decision's identity: an identical retry still returns the same snapshot", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 2, trust: 0.3, behavior: 50 }]);
    const a = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const b = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    expect(b.replayed).toBe(true); expect(b.snapshotId).toBe(a.snapshotId);
  });

  it("the stored block is HISTORICAL: later score changes do not alter it, and the snapshot table refuses edits", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 2, trust: 0.3, behavior: 50 }]);
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const before = JSON.stringify((await header(db)).inputs.intelligence_components);
    await db.exec(`UPDATE trust_engine SET chiuba_trust_score = 0.99; DELETE FROM group_behavior_metrics`);
    expect(JSON.stringify((await header(db)).inputs.intelligence_components)).toBe(before);
    await db.exec("SET ROLE service_role");
    const e = await fails(async () => { await db.exec("UPDATE decision_snapshots SET outcome = 'changed'"); });
    await db.exec("RESET ROLE");
    expect(e).not.toBeNull();
  });

  it("explainDecision answers from the STORED snapshot: components, versions, windows, consumer and what was not captured; a pre-alignment snapshot reports 'not_recorded' instead of inventing a block", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 2, trust: 0.3, behavior: 50 }]);
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const e = explainDecision(await header(db));
    expect(e.components_that_contributed).toHaveLength(3); expect((e.components_that_did_not_contribute as string[])).toContain("financial_capacity");
    expect(e.rules_and_versions).toMatchObject({ engine_version: "payout-rank-lexicographic-v1", component_block_version: COMPONENT_BLOCK_VERSION });
    expect(e.observation_period).toEqual(expect.arrayContaining([expect.objectContaining({ component: "trust", window: "30_day", as_of: expect.any(String) })]));
    expect(e.confidence).toMatchObject({ recorded: 0, not_recorded: 1 });   /* the seeded Trust row has no evidence block, so its confidence is UNKNOWN (not the column default) */ expect(e.downstream_consumer).toMatchObject({ name: "payout_ranking" });
    expect(e.reproducible_from_stored_inputs).toBe(true);
    await recordDecisionSnapshot(hdr("payout_ranking:old:1:1:m9"), [cand(1, 1)] as any);
    const old = explainDecision((await q(db, "select * from decision_snapshots where decision_key = 'payout_ranking:old:1:1:m9'"))[0]);
    expect(old.components_that_contributed).toBe("not_recorded"); expect(old.components_that_did_not_contribute).toBe("not_recorded"); expect(old.unknown_or_insufficient).toBe("not_recorded"); expect(old.downstream_consumer).toBe("not_recorded");
  });

  it("a correction is a NEW linked record: the original decision and its component block stay as they were", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 2, trust: 0.3, behavior: 50 }]);
    const first = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    await db.exec("UPDATE group_members SET total_contributions_made = 9");
    const second = await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const link = await holder.rpc("link_decision_snapshots", { p_from: second.snapshotId, p_to: first.snapshotId, p_type: "correction", p_note: "re-decided after a corrected contribution count", p_actor: null });
    expect(link.error).toBeNull();
    const rows = await q(db, "select id, inputs from decision_snapshots where category = 'ranking' order by recorded_at");
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.id === first.snapshotId)!.inputs.members[0].made).toBe(2);   // the original still shows the original count
    expect(await q(db, "select link_type from decision_snapshot_links")).toEqual([{ link_type: "correction" }]);
  });
});

describe("eligibility snapshots state which components contributed", () => {
  it("leadership and join decisions use verified facts only (Trust did NOT contribute); creating a group also reads the stored Trust score, unknown when no row exists", async () => {
    const { eligibilityComponents } = await import("../../src/lib/decisionComponents");
    const lead = eligibilityComponents("group_lead_transfer", {}, "leadership-eligibility-v1");
    expect(lead.contributed.map(c => c.component)).toEqual(["emergency_fund_debt", "group_membership_counts"]); expect(lead.did_not_contribute).toContain("trust");
    const withTrust = eligibilityComponents("group_create", { trust_row_present: true }, "v"); const noTrust = eligibilityComponents("group_create", { trust_row_present: false }, "v");
    expect(withTrust.contributed.find(c => c.component === "trust")).toMatchObject({ state: "measured", kind: "calculated_assessment" });
    expect(noTrust.contributed.find(c => c.component === "trust")).toMatchObject({ state: "unknown", kind: "unknown" });
    expect(noTrust.unknown_or_insufficient).toEqual([{ component: "trust", subjects: 1, treated_as: "score 0 (no Trust row)" }]);
    for (const b of [lead, withTrust, noTrust]) for (const n of ["financial_capacity", "capital_intelligence", "group_health", "financial_identity"]) expect(b.did_not_contribute).toContain(n as never);
  });
});

// ── Snapshot confidence and observation period (migration 20261105110000). Real PostgreSQL engine (PGlite). Nothing is invented: unknown stays unknown. ───────────────────────────────────────
import { summariseTrustRecords } from "../../src/lib/decisionComponents";
describe("ranking snapshots preserve Trust confidence and observation period; unknown stays unknown", () => {
  const now = () => new Date("2026-11-01T10:00:00Z");
  const header = async (db: PGlite) => (await q(db, "select * from decision_snapshots where category = 'ranking'"))[0];
  /** make a Trust row look like one the evidence-recording engine really computed */
  const engineRow = (db: PGlite, n: number, o: { band?: string; score?: number; start?: string | null; end?: string | null; cold?: boolean } = {}) =>
    db.query(`UPDATE trust_engine SET inputs_snapshot = '{"evidence":{"note":"engine"}}'::jsonb, confidence_band = $2, confidence_score = $3, window_start = $4, window_end = $5, is_cold_start = $6, trust_model_version = 1 WHERE user_id = $1`,
      [U(n), o.band ?? "high", o.score ?? 0.75, o.start === undefined ? "2026-10-02T10:00:00Z" : o.start, o.end === undefined ? "2026-11-01T09:00:00Z" : o.end, o.cold ?? false]);

  it("an engine-computed Trust row: confidence and observation window are captured as stored, in the inputs AND summarised in the component block", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: 0.45, behavior: 60 }, { n: 2, made: 4, trust: 0.35, behavior: 50 }]);
    await engineRow(db, 1, { band: "high", score: 0.75 }); await engineRow(db, 2, { band: "very_high", score: 0.9, start: "2026-09-20T00:00:00Z", end: "2026-10-20T00:00:00Z" });
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const h = await header(db); const m1 = h.inputs.members.find((m: any) => m.user_id === U(1));
    expect(m1).toMatchObject({ trust_evidence_recorded: true, trust_confidence_band: "high", trust_cold_start: false }); expect(Number(m1.trust_model_version)).toBe(1);   // (the fixture column is text; live it is an integer)
    expect(Number(m1.trust_confidence_score)).toBeCloseTo(0.75, 6); expect(new Date(m1.trust_window_start).toISOString()).toBe("2026-10-02T10:00:00.000Z");
    const trust = h.inputs.intelligence_components.contributed.find((c: any) => c.component === "trust");
    expect(trust.confidence).toMatchObject({ recorded: 2, not_recorded: 0, bands: { high: 1, very_high: 1 }, cold_start_subjects: 0 });
    expect(trust.confidence.scores.min).toBeCloseTo(0.75, 6); expect(trust.confidence.scores.max).toBeCloseTo(0.9, 6);
    expect(trust.observation).toEqual({ recorded: 2, unknown: 0, earliest_start: "2026-09-20T00:00:00.000Z", latest_end: "2026-11-01T09:00:00.000Z" });
    const e = explainDecision(h); expect(e.confidence).toMatchObject({ recorded: 2 }); expect(JSON.stringify(e.observation_period)).toContain("2026-09-20T00:00:00.000Z");
  });

  it("UNKNOWN STAYS UNKNOWN: a Trust row the engine did not compute reports NO confidence even though the column holds the default 'low'; the observation start is null, never a date", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: 0.45, behavior: 60 }, { n: 2, made: 4, trust: 0.35, behavior: 50 }]);
    // user 2 is a legacy / directly-seeded row: the column default confidence_band = 'low' is present, the evidence block is not; give it a window too
    await db.query("UPDATE trust_engine SET window_start = '2026-10-01T00:00:00Z', window_end = '2026-10-31T00:00:00Z' WHERE user_id = $1", [U(2)]);
    await engineRow(db, 1);
    expect((await q(db, "select confidence_band from trust_engine where user_id = $1", [U(2)]))[0].confidence_band).toBe("low");   // the default really is there
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const h = await header(db); const m2 = h.inputs.members.find((m: any) => m.user_id === U(2));
    expect(m2).toMatchObject({ trust_evidence_recorded: false, trust_confidence_band: null, trust_confidence_score: null, trust_window_start: null, trust_window_end: null, trust_cold_start: null });
    const trust = h.inputs.intelligence_components.contributed.find((c: any) => c.component === "trust");
    expect(trust.confidence).toMatchObject({ recorded: 1, not_recorded: 1, bands: { high: 1 } }); expect(trust.confidence.bands.low).toBeUndefined();
    expect(trust.observation).toMatchObject({ recorded: 1, unknown: 1 });
    expect(h.inputs.intelligence_components.not_captured.join(" | ")).toMatch(/confidence for 1 member.*unknown \(not defaulted\)/);
    expect(h.inputs.intelligence_components.not_captured.join(" | ")).toMatch(/observation window for 1 member.*unknown \(not replaced by a date\)/);
  });

  it("a member with NO Trust row at all stays unknown in every new field", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: null, behavior: 60 }]);
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const h = await header(db); expect(h.inputs.members[0]).toMatchObject({ trust_row_present: false, trust_evidence_recorded: false, trust_confidence_band: null, trust_window_start: null });
    expect(h.inputs.intelligence_components.contributed.find((c: any) => c.component === "trust").confidence).toMatchObject({ recorded: 0, not_recorded: 1 });
  });

  it("INCONSISTENT input: an observation window that ends before it starts is listed as inconsistent and treated as unknown (not repaired, not used)", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: 0.45, behavior: 60 }]);
    await engineRow(db, 1, { start: "2026-11-01T00:00:00Z", end: "2026-10-01T00:00:00Z" });
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const b = (await header(db)).inputs.intelligence_components; const trust = b.contributed.find((c: any) => c.component === "trust");
    expect(b.inconsistent_inputs.join(" ")).toMatch(/ends before it starts/); expect(trust.observation).toEqual({ recorded: 0, unknown: 1, earliest_start: null, latest_end: null });
    expect(trust.confidence.recorded).toBe(1);                       // the confidence itself is not contradicted
  });

  it("STALE input: a Trust score computed more than 48 hours before the decision is flagged stale AND its recorded confidence is still preserved as it was", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: 0.45, behavior: 60, trustAt: "2026-10-20T00:00:00Z" }]);
    await engineRow(db, 1, { band: "moderate", score: 0.55 });
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const h = await header(db);
    expect(h.missing_evidence.some((m: any) => m.item === "trust_score" && m.status === "stale")).toBe(true);
    expect(h.inputs.intelligence_components.contributed.find((c: any) => c.component === "trust").confidence.bands).toEqual({ moderate: 1 });
  });

  it("evidence sufficiency is stated honestly: the legacy path says it is NOT assessed; the cold-start count is preserved", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 1, trust: 0.2, behavior: 10 }, { n: 2, made: 1, trust: 0.2, behavior: 10 }]);
    await engineRow(db, 1, { band: "low", score: 0.15, cold: true }); await engineRow(db, 2, { band: "low", score: 0.15, cold: false });
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const trust = (await header(db)).inputs.intelligence_components.contributed.find((c: any) => c.component === "trust");
    expect(trust.sufficiency).toMatch(/not assessed in this decision/); expect(trust.confidence.cold_start_subjects).toBe(1);
  });

  it("HISTORICAL REPRODUCIBILITY: later changes to the Trust row do not change a stored snapshot, and explainDecision reads only the stored snapshot", async () => {
    const db = await open();
    await seedGroup(db, [{ n: 1, made: 4, trust: 0.45, behavior: 60 }]); await engineRow(db, 1, { band: "high", score: 0.75 });
    await decidePayoutOrderRecorded(G, { purpose: "activation", responsibleProcess: "t", now });
    const before = JSON.stringify(explainDecision(await header(db)));
    await db.exec("UPDATE trust_engine SET confidence_band = 'low', confidence_score = 0.1, window_start = '2020-01-01T00:00:00Z', inputs_snapshot = null");
    expect(JSON.stringify(explainDecision(await header(db)))).toBe(before);
  });

  it("older snapshots (before the migration, block v1) are NOT rewritten and say 'not captured' rather than inventing a confidence", async () => {
    const db = await open();
    await recordDecisionSnapshot(hdr("payout_ranking:v1:1:1:z", { inputs: { members: [], intelligence_components: { block_version: "intelligence-components-v1", decision_type: "payout_ranking", consumer: { name: "payout_ranking", reads: "x" }, contributed: [{ component: "trust", contributed: true, kind: "calculated_assessment", state: "measured", version: null, note: "x" }], did_not_contribute: [], unknown_or_insufficient: [], not_captured: ["trust confidence band"], separation_note: "x" } } }), [cand(1, 1)] as any);
    const e = explainDecision((await q(db, "select * from decision_snapshots where decision_key = 'payout_ranking:v1:1:1:z'"))[0]);
    expect(e.confidence).toBe("not_captured_in_this_block_version"); expect(e.inconsistent_inputs).toEqual([]);
    expect(JSON.stringify(e.evidence_sufficiency)).toContain("not_captured_in_this_block_version");
  });

  it("the function change is additive: every earlier key is still returned with the same meaning, and the grants are unchanged (service role only)", async () => {
    const db = await open(); await seedGroup(db, [{ n: 1, made: 4, trust: 0.45, behavior: 60 }]);
    const r = await holder.rpc("decision_payout_ranking_inputs", { p_group_id: G }); expect(r.error).toBeNull(); const m = r.data.members[0];
    for (const k of ["member_id", "user_id", "made", "missed", "joined_at", "trust_row_present", "trust_score", "trust_computed_at", "behavior_row_present", "behavior_score", "behavior_computed_at", "migration_paid_claim"]) expect(m, k).toHaveProperty(k);
    expect(m).toMatchObject({ made: 4, trust_row_present: true, behavior_row_present: true });
    for (const role of ["anon", "authenticated"]) expect((await q(db, `select has_function_privilege('${role}', 'public.decision_payout_ranking_inputs(uuid)', 'EXECUTE') p`))[0].p, role).toBe(false);
    expect((await q(db, "select has_function_privilege('service_role', 'public.decision_payout_ranking_inputs(uuid)', 'EXECUTE') p"))[0].p).toBe(true);
  });

  it("the rollback restores the previous function exactly (the new keys disappear; everything else keeps working)", async () => {
    const db = await open(); await seedGroup(db, [{ n: 1, made: 4, trust: 0.45, behavior: 60 }]);
    await db.exec(fs.readFileSync(CONF_DOWN, "utf8"));
    const r = await holder.rpc("decision_payout_ranking_inputs", { p_group_id: G }); expect(r.error).toBeNull(); const m = r.data.members[0];
    expect(m).not.toHaveProperty("trust_confidence_band"); expect(m).toMatchObject({ trust_row_present: true, behavior_row_present: true });
    const k = await decidePayoutOrderRecorded(G, { purpose: "after_rollback", responsibleProcess: "t", now }); expect(k.order).toHaveLength(1);
  });
});

describe("the confidence / observation summary and the eligibility block (pure)", () => {
  it("a confidence value WITHOUT the engine's evidence block is treated as a possible column default: not recorded, and listed as inconsistent", () => {
    const s = summariseTrustRecords([{ trust_confidence_band: "low", trust_evidence_recorded: false }, { trust_confidence_band: "high", trust_evidence_recorded: true, trust_window_start: "2026-10-01T00:00:00Z", trust_window_end: "2026-10-31T00:00:00Z" }]);
    expect(s.confidence).toMatchObject({ recorded: 1, not_recorded: 1, bands: { high: 1 } }); expect(s.inconsistent.join(" ")).toMatch(/could be a column default/);
    expect(s.observation).toMatchObject({ recorded: 1, unknown: 1 });
  });
  it("no record at all, or a record with nothing captured, is entirely unknown (never a date, never a band)", () => {
    const s = summariseTrustRecords([{}, { trust_evidence_recorded: true }]);
    expect(s.confidence).toMatchObject({ recorded: 0, not_recorded: 2, bands: {} }); expect(s.observation).toEqual({ recorded: 0, unknown: 2, earliest_start: null, latest_end: null });
  });
  it("group-creation eligibility carries the captured confidence and window of the stored Trust record, and says nothing for a record the engine did not compute", async () => {
    const { eligibilityComponents } = await import("../../src/lib/decisionComponents");
    const rec = eligibilityComponents("group_create", { trust_row_present: true, trust_evidence_recorded: true, trust_confidence_band: "very_high", trust_confidence_score: 0.9, trust_window_start: "2026-10-01T00:00:00Z", trust_window_end: "2026-10-31T00:00:00Z", trust_state: "measured_favourable" }, "v");
    const t = rec.contributed.find(c => c.component === "trust")!; expect(t.confidence).toMatchObject({ recorded: 1, bands: { very_high: 1 } }); expect(t.observation).toMatchObject({ recorded: 1, earliest_start: "2026-10-01T00:00:00.000Z" }); expect(t.sufficiency).toMatch(/measured_favourable/);
    const unk = eligibilityComponents("group_create", { trust_row_present: true, trust_evidence_recorded: false }, "v").contributed.find(c => c.component === "trust")!;
    expect(unk.confidence).toMatchObject({ recorded: 0, not_recorded: 1 }); expect(unk.observation).toMatchObject({ recorded: 0, unknown: 1 });
  });
});
