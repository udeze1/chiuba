import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { bootBase } from "../evidence/harness";

// Stage 2 completion: eligibility (create / join / lead), leader succession, payout-to-ranking link, Trust snapshot gap detection and reconciliation.
// Real PostgreSQL engine (PGlite) for the database parts; the TypeScript module reaches it through a small backend-role adapter. The rule engine's live answer is
// scripted per test (it is the authority being RECORDED; its own behaviour is covered by the existing rules tests).

const w = vi.hoisted(() => ({
  rpc: async (_n: string, _a: any): Promise<any> => ({ data: null, error: { message: "no adapter" } }),
  from: (_t: string): any => { throw new Error("no from"); },
  ef: { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }, led: 0, active: 0,
  efByUser: {} as Record<string, { hasOutstanding: boolean; totalOutstanding: number; debtCount: number }>,
  live: {} as Record<string, { allowed: boolean; ruleId: string | null; reason: string }>,   // userId:action -> live answer
  trust: {} as Record<string, number | undefined>,
}));
vi.mock("../../src/lib/supabase", () => ({ supabase: { rpc: (n: string, a: any) => w.rpc(n, a), from: (t: string) => w.from(t) } }));
vi.mock("../../src/lib/groupRotation", () => ({ getRotationInfo: async () => ({ rotationNumber: 1, startCycle: 1 }) }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ getOutstandingDebtSummary: async (u: string) => w.efByUser[u] ?? w.ef }));
vi.mock("../../src/lib/groupLimits", () => ({ countGroupsLed: async () => w.led, countActiveMemberships: async () => w.active }));
vi.mock("../../src/lib/rules", async (orig) => {
  const real: any = await orig();
  return { ...real, enforceRules: async (u: string, a: string) => w.live[`${u}:${a}`] ? { decision: w.live[`${u}:${a}`].allowed ? "allow" : "restrict_action", riskSeverity: "low", ...w.live[`${u}:${a}`] } : { allowed: true, decision: "allow", reason: "All rules passed", ruleId: null, riskSeverity: "low" } };
});

import { reproduceCreateDecision, reproduceJoinDecision, enforceRulesRecorded, decideSuccessor, findOriginatingRankingDecision, DecisionSnapshotError, type CreateInputs } from "../../src/lib/decisionSnapshots";

const MIG = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261101100000_decision_snapshots.sql"), "utf8");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const G = "11111111-1111-4111-8111-111111111111";
const LIM = "b1c2d3e4-0016-0000-0000-000000000016", DEBT = "b1c2d3e4-0018-0000-0000-000000000018", RISK = "b1c2d3e4-0011-0000-0000-000000000011", ACTIVE = "b1c2d3e4-0015-0000-0000-000000000015";

async function boot(install = true): Promise<PGlite> {
  const db = await bootBase();
  await db.exec(`
    ALTER TABLE groups ADD COLUMN IF NOT EXISTS migration_checkpoint_id uuid;
    ALTER TABLE group_members ADD COLUMN IF NOT EXISTS total_contributions_made integer DEFAULT 0;
    ALTER TABLE group_members ADD COLUMN IF NOT EXISTS total_contributions_missed integer DEFAULT 0;
    CREATE TABLE IF NOT EXISTS group_migration_members (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), checkpoint_id uuid, user_id uuid, claimed_payout_received boolean DEFAULT false);
    CREATE TABLE IF NOT EXISTS group_behavior_metrics (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, window_type text, group_behavior_score numeric, computed_at timestamptz);
    CREATE TABLE IF NOT EXISTS trust_engine (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, window_type text NOT NULL DEFAULT '30_day', trust_band text, maturity_stage text,
      chiuba_trust_score numeric, raw_trust_score numeric, trust_model_version text, computation_version text, computed_at timestamptz, account_age_days integer, total_circles_completed integer,
      minimum_inputs_reached boolean DEFAULT true, is_cold_start boolean DEFAULT false, severe_violation boolean DEFAULT false, in_recovery_mode boolean DEFAULT false, display_message text, inputs_snapshot jsonb, UNIQUE (user_id, window_type));
    CREATE TABLE IF NOT EXISTS trust_engine_history (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, window_type text, trust_band text, computed_at timestamptz);`);
  if (install) await db.exec(MIG);
  w.rpc = async (name: string, args: any) => {
    const m: Record<string, [string, unknown[]]> = {
      record_decision_snapshot: ["SELECT * FROM public.record_decision_snapshot($1::jsonb, $2::jsonb)", [JSON.stringify(args.p_header), JSON.stringify(args.p_candidates ?? [])]],
      decision_payout_ranking_inputs: ["SELECT public.decision_payout_ranking_inputs($1::uuid) AS v", [args.p_group_id]],
    };
    try {
      await db.exec("SET ROLE service_role");
      const r = await db.query<any>(m[name][0], m[name][1]);
      return { data: name === "decision_payout_ranking_inputs" ? r.rows[0].v : r.rows, error: null };
    } catch (e: any) { return { data: null, error: { message: e.message, code: e.code } }; } finally { await db.exec("RESET ROLE"); }
  };
  return db;
}
const q = async (db: PGlite, sql: string, p: unknown[] = []) => (await db.query<any>(sql, p)).rows;
let dbs: PGlite[] = [];
const open = async (install = true) => { const d = await boot(install); dbs.push(d); return d; };
afterEach(async () => { for (const d of dbs) await d.close(); dbs = []; delete process.env.ENABLE_DECISION_SNAPSHOTS; });
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); w.ef = { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }; w.led = 0; w.active = 0; w.efByUser = {}; w.live = {}; });

// supabase.from("trust_engine").select(..).eq("user_id", u).maybeSingle() over the PGlite database (what captureCreateInputs reads)
const trustFrom = (db: PGlite) => (table: string) => {
  if (table !== "trust_engine") throw new Error("unexpected table " + table);
  let uid: unknown; const b: any = { select: () => b, eq: (_c: string, v: unknown) => { uid = v; return b; },
    maybeSingle: async () => ({ data: (await db.query<any>("select chiuba_trust_score from trust_engine where user_id = $1", [uid])).rows[0] ?? null, error: null }) };
  return b;
};
const create = (over: Partial<CreateInputs> = {}): CreateInputs => ({ trust_row_present: true, trust_score_used: 0.5, trust_band: "trusted", min_score_group_create: 0.4, bands_allowed_to_create: ["trusted", "respected", "elder"],
  outstanding_ef_debt: { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }, requested_contribution: 5000, band_ceiling: 20000, groups_led_now: 0, max_groups_led: 2, active_memberships: 0, max_active_groups: 2, ...over });

describe("pure reproductions follow the rule order of enforceRules", () => {
  it("group_create: trust minimum, band, EF debt, ceiling, led limit, membership limit", () => {
    expect(reproduceCreateDecision(create())).toMatchObject({ allowed: true });
    expect(reproduceCreateDecision(create({ trust_score_used: 0.39, trust_band: "known" }))).toMatchObject({ allowed: false, reasonCode: "TRUST_BELOW_CREATE_MINIMUM" });
    expect(reproduceCreateDecision(create({ trust_score_used: 0.45, trust_band: "known" }))).toMatchObject({ reasonCode: "BAND_NOT_ALLOWED_TO_CREATE" });
    expect(reproduceCreateDecision(create({ outstanding_ef_debt: { hasOutstanding: true, totalOutstanding: 1, debtCount: 1 }, groups_led_now: 2 }))).toMatchObject({ reasonCode: "EF_DEBT_OUTSTANDING" });
    expect(reproduceCreateDecision(create({ requested_contribution: 20001 }))).toMatchObject({ reasonCode: "CONTRIBUTION_ABOVE_BAND_CEILING" });
    expect(reproduceCreateDecision(create({ groups_led_now: 2, active_memberships: 2 }))).toMatchObject({ reasonCode: "LEADERSHIP_LIMIT_REACHED" });
    expect(reproduceCreateDecision(create({ active_memberships: 2 }))).toMatchObject({ reasonCode: "ACTIVE_GROUP_LIMIT_REACHED" });
  });
  it("group_join: EF debt first, then the active-membership limit", () => {
    const base = { outstanding_ef_debt: { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }, active_memberships: 1, max_active_groups: 2 };
    expect(reproduceJoinDecision(base)).toMatchObject({ allowed: true });
    expect(reproduceJoinDecision({ ...base, active_memberships: 2 })).toMatchObject({ reasonCode: "ACTIVE_GROUP_LIMIT_REACHED" });
    expect(reproduceJoinDecision({ ...base, active_memberships: 2, outstanding_ef_debt: { hasOutstanding: true, totalOutstanding: 5, debtCount: 1 } })).toMatchObject({ reasonCode: "EF_DEBT_OUTSTANDING" });
  });
});

describe("enforceRulesRecorded", () => {
  it("switch OFF: exactly enforceRules, nothing written (no snapshot tables are even touched)", async () => {
    const db = await open();
    const r = await enforceRulesRecorded(U(1), "group_join", { groupId: G }, { requestKey: "r1", process: "t", decisionType: "group_join_eligibility" });
    expect(r.allowed).toBe(true); expect((r as any).snapshotId).toBeUndefined();
    expect(await q(db, "select count(*)::int n from decision_snapshots")).toEqual([{ n: 0 }]);
  });
  it("switch ON: join approval and refusal, create approval, are recorded with inputs, reasons and a consistent reproduction; a retry with the same key is one snapshot", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; const db = await open(); w.from = trustFrom(db);
    w.active = 1;
    const ok = await enforceRulesRecorded(U(1), "group_join", { groupId: G }, { requestKey: "r1", process: "t", decisionType: "group_join_eligibility" });
    const again = await enforceRulesRecorded(U(1), "group_join", { groupId: G }, { requestKey: "r1", process: "t", decisionType: "group_join_eligibility" });
    expect(ok.snapshotId).toBe(again.snapshotId);
    w.active = 2; w.live[`${U(2)}:group_join`] = { allowed: false, ruleId: ACTIVE, reason: "limit" };
    const no = await enforceRulesRecorded(U(2), "group_join", { groupId: G }, { requestKey: "r2", process: "t", decisionType: "group_join_eligibility" });
    expect(no.allowed).toBe(false);
    await db.query("INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band) VALUES ($1, 0.5, 'trusted')", [U(3)]);
    w.active = 0;
    const cr = await enforceRulesRecorded(U(3), "group_create", { amount: 5000 }, { requestKey: "r3", process: "t", decisionType: "group_create_eligibility" });
    expect(cr.snapshotId).toBeTruthy();
    const rows = await q(db, "select decision_type, category, outcome, reason_codes, outcome_detail, inputs from decision_snapshots where category <> 'promotion' order by decision_key");
    expect(rows.map((r: any) => [r.decision_type, r.outcome])).toEqual([["group_create_eligibility", "eligible"], ["group_join_eligibility", "eligible"], ["group_join_eligibility", "ineligible"]]);
    const create_ = rows.find((r: any) => r.decision_type === "group_create_eligibility");
    expect(create_.inputs).toMatchObject({ trust_score_used: 0.5, trust_band: "trusted", requested_contribution: 5000, min_score_group_create: 0.4 }); expect(create_.category).toBe("eligibility");
    const refused = rows.filter((r: any) => r.outcome === "ineligible")[0];
    expect(refused.reason_codes).toEqual(["ACTIVE_GROUP_LIMIT_REACHED"]); expect(refused.outcome_detail.consistent).toBe(true);
  });
  it("a block by a rule that runs BEFORE the action rules is recorded as outside the snapshot's scope (not as drift), and a create with no Trust row records the missing evidence", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; const db = await open(); w.from = trustFrom(db);
    w.live[`${U(4)}:group_create`] = { allowed: false, ruleId: RISK, reason: "restricted account" };
    await enforceRulesRecorded(U(4), "group_create", { amount: 1000 }, { requestKey: "r4", process: "t", decisionType: "group_create_eligibility" });
    const [row] = await q(db, "select reason_codes, outcome_detail, missing_evidence, inputs from decision_snapshots where subject_user_id = $1", [U(4)]);
    expect(row.reason_codes).toContain("BLOCKED_BY_RULE_OUTSIDE_SNAPSHOT_SCOPE"); expect(row.outcome_detail.consistent).toBe(true); expect(row.outcome_detail.out_of_scope_block).toBe(true);
    expect(row.missing_evidence[0]).toMatchObject({ item: "trust_score", status: "missing", treated_as: 0 }); expect(row.inputs.trust_row_present).toBe(false);
  });
  it("FAIL CLOSED: an approval whose snapshot cannot be persisted throws; a refusal is returned unchanged", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; const db = await open();
    await db.exec("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID");
    await expect(enforceRulesRecorded(U(5), "group_join", { groupId: G }, { requestKey: "r5", process: "t", decisionType: "group_join_eligibility" })).rejects.toBeInstanceOf(DecisionSnapshotError);
    w.live[`${U(6)}:group_join`] = { allowed: false, ruleId: ACTIVE, reason: "limit" };
    const refused = await enforceRulesRecorded(U(6), "group_join", { groupId: G }, { requestKey: "r6", process: "t", decisionType: "group_join_eligibility" });
    expect(refused.allowed).toBe(false);
  });
});

describe("leader succession", () => {
  const seedMembers = async (db: PGlite) => {
    await db.query(`INSERT INTO groups (id, name, created_by, contribution_amount, contribution_frequency, start_date) VALUES ($1, 'G', $2, 5000, 'weekly', '2026-01-01')`, [G, U(900)]);
    for (const [n, made, beh] of [[1, 5, 0.9], [2, 5, 0.7], [3, 5, 0.5]] as const) {
      await db.query(`INSERT INTO group_members (id, group_id, user_id, status, total_contributions_made) VALUES ($1, $2, $3, 'active', $4)`, [U(5000 + n), G, U(n), made]);
      await db.query(`INSERT INTO group_behavior_metrics (user_id, window_type, group_behavior_score, computed_at) VALUES ($1, 'lifetime', $2, now())`, [U(n), beh]);
    }
  };
  it("records the ranking once, then each candidate's leadership decision in rank order; skips the leaving member and anyone the rule refuses; picks the first allowed", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; const db = await open(); await seedMembers(db);
    w.live[`${U(1)}:group_lead_transfer`] = { allowed: false, ruleId: DEBT, reason: "debt" }; w.efByUser[U(1)] = { hasOutstanding: true, totalOutstanding: 800, debtCount: 1 };
    const r = await decideSuccessor({ groupId: G, leavingMemberId: U(5000 + 3), process: "t", requestKey: "leave-1" });
    expect(r.successor?.userId).toBe(U(2));
    const rows = await q(db, "select decision_type, subject_user_id, outcome from decision_snapshots where category <> 'promotion' order by decision_type, outcome");
    expect(rows.filter((x: any) => x.decision_type === "leader_succession_ranking")).toHaveLength(1);
    const elig = rows.filter((x: any) => x.decision_type === "leader_succession_eligibility").map((x: any) => [x.subject_user_id, x.outcome]).sort();
    expect(elig).toEqual([[U(1), "ineligible"], [U(2), "eligible"]].sort());
    const retry = await decideSuccessor({ groupId: G, leavingMemberId: U(5000 + 3), process: "t", requestKey: "leave-1" });
    expect(retry.rankingSnapshotId).toBe(r.rankingSnapshotId); expect(await q(db, "select count(*)::int n from decision_snapshots where category <> 'promotion'")).toEqual([{ n: 3 }]);
  });
  it("no eligible successor: returns null (leaderless / refusal handled by the caller as before); fail-closed when the chosen successor's record cannot be persisted", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; const db = await open(); await seedMembers(db);
    for (const n of [1, 2]) w.live[`${U(n)}:group_lead_transfer`] = { allowed: false, ruleId: LIM, reason: "limit" };
    w.led = 2;
    expect((await decideSuccessor({ groupId: G, leavingMemberId: U(5000 + 3), process: "t", requestKey: "leave-2" })).successor).toBeNull();
    await db.exec("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID");
    w.live = {};
    await expect(decideSuccessor({ groupId: G, leavingMemberId: U(5000 + 3), process: "t", requestKey: "leave-3" })).rejects.toBeInstanceOf(DecisionSnapshotError);
  });
  it("switch OFF: the old behaviour, nothing recorded", async () => {
    const db = await open(); await seedMembers(db);
    // rankPayoutOrder reads through supabase.from, which this file does not provide: the OFF path is covered by the existing succession tests; here we prove nothing is written when it runs
    w.from = () => { throw new Error("not available in this test"); };
    await expect(decideSuccessor({ groupId: G, leavingMemberId: U(5000 + 3), process: "t", requestKey: "x" })).rejects.toThrow();
    expect(await q(db, "select count(*)::int n from decision_snapshots")).toEqual([{ n: 0 }]);
  });
});

describe("payout transaction link to its ranking decision", () => {
  const chain = (db: PGlite) => (table: string) => {
    const f: [string, unknown][] = []; const b: any = {
      select: () => b, eq: (c: string, v: unknown) => { f.push([c, v]); return b; }, order: () => b,
      limit: async () => { const where = f.map(([c], i) => `${c} = $${i + 1}`).join(" and "); const r = await db.query<any>(`select id, decided_at from ${table} where ${where} order by decided_at desc limit 1`, f.map(([, v]) => v)); return { data: r.rows, error: null }; },
    };
    return b;
  };
  it("finds the latest activation-order snapshot for the group's current rotation; none when the switch is off or no snapshot exists", async () => {
    const db = await open(); w.from = chain(db);
    const hdr = (key: string, type: string) => ({ decision_key: key, category: "ranking", decision_type: type, group_id: G, rotation_number: 1, decided_at: "2026-11-01T10:00:00Z", outcome: "order_decided", outcome_detail: {}, inputs: { k: key }, engine_version: "v", reason_codes: ["X"], explanation: "e", responsible_process: "t" });
    await w.rpc("record_decision_snapshot", { p_header: hdr("payout_ranking:activation:g:rotation-1:aaaa", "payout_order_activation"), p_candidates: [] });
    await w.rpc("record_decision_snapshot", { p_header: hdr("payout_ranking:succession:g:rotation-1:bbbb", "leader_succession_ranking"), p_candidates: [] });
    expect(await findOriginatingRankingDecision(G)).toBeNull();                                  // switch off
    process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    const found = await findOriginatingRankingDecision(G);
    expect(found?.id).toBe((await q(db, "select id from decision_snapshots where decision_type = 'payout_order_activation'"))[0].id);   // never the succession ranking
    expect(await findOriginatingRankingDecision("22222222-2222-4222-8222-222222222222")).toBeNull();                                      // legacy group: no snapshot
  });
});

describe("Trust snapshot gaps: detection and reconciliation", () => {
  const trust = (db: PGlite, band: string, at: string) => db.query(`INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band, computed_at) VALUES ($1, 0.3, $2, $3)
      ON CONFLICT (user_id, window_type) DO UPDATE SET trust_band = EXCLUDED.trust_band, computed_at = EXCLUDED.computed_at`, [U(1), band, at]);
  const gaps = async (db: PGlite, since = "2026-10-15T00:00:00Z") => q(db, "select * from public.report_decision_snapshot_gaps($1)", [since]);
  it("no gap when every band change has its snapshot; a recorded capture failure is reported", async () => {
    const db = await open();
    await trust(db, "emerging", "2026-10-20T00:00:00Z"); await trust(db, "trusted", "2026-10-21T00:00:00Z");
    expect(await gaps(db)).toEqual([]);
    await db.exec("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID");
    await trust(db, "respected", "2026-10-22T00:00:00Z");                 // capture fails: failure recorded, Trust write succeeds
    const g = await gaps(db);
    expect(g.map((x: any) => x.gap_type).sort()).toEqual(["capture_failure", "trust_band_without_snapshot"]);
    expect(g.find((x: any) => x.gap_type === "trust_band_without_snapshot").detail).toMatchObject({ current_band: "respected", expected_previous_band: "trusted" });
  });
  it("a change whose failure record was ALSO lost is still found from the Trust history; reconciliation writes a clearly labelled LATE snapshot and the gap closes; nothing existing is altered", async () => {
    const db = await open();
    await db.query("INSERT INTO trust_engine_history (user_id, window_type, trust_band, computed_at) VALUES ($1, '30_day', 'emerging', '2026-10-01T00:00:00Z')", [U(1)]);
    await db.query(`INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band, computed_at) VALUES ($1, 0.5, 'trusted', '2026-10-20T00:00:00Z')`, [U(1)]);
    await db.exec("DELETE FROM decision_snapshots WHERE false");                       // (immutable: nothing to delete) the first-assignment snapshot exists from the trigger
    // simulate a lost capture: a user whose Trust row was written while the trigger was absent
    await db.exec("ALTER TABLE trust_engine DISABLE TRIGGER trg_trust_engine_decision_snapshot");
    await db.query(`UPDATE trust_engine SET trust_band = 'respected', computed_at = '2026-10-25T00:00:00Z' WHERE user_id = $1`, [U(1)]);
    await db.exec("ALTER TABLE trust_engine ENABLE TRIGGER trg_trust_engine_decision_snapshot");
    const before = JSON.stringify(await q(db, "select * from decision_snapshots order by decision_key"));
    const g = await gaps(db); expect(g).toHaveLength(1); expect(g[0].gap_type).toBe("trust_band_without_snapshot");
    const id = (await q(db, "select public.reconcile_trust_snapshot_gap($1) as id", [U(1)]))[0].id;
    expect(id).toBeTruthy(); expect(await gaps(db)).toEqual([]);
    const late = (await q(db, "select outcome, reason_codes, explanation, missing_evidence from decision_snapshots where id = $1", [id]))[0];
    expect(late.outcome).toBe("late_capture"); expect(late.reason_codes).toEqual(["TRUST_BAND_CAPTURED_LATE"]); expect(late.explanation).toMatch(/not known/); expect(late.missing_evidence[0].item).toBe("original_capture");
    expect(JSON.stringify((await q(db, "select * from decision_snapshots order by decision_key")).filter((r: any) => before.includes(r.id)))).toBe(before);   // earlier rows unchanged
    expect((await q(db, "select public.reconcile_trust_snapshot_gap($1) as id", [U(1)]))[0].id).toBeNull();                                                 // idempotent
  });
  it("the detector and reconciler are not callable by API roles", async () => {
    const db = await open();
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`SET ROLE ${role}`);
      await expect(db.query("select * from public.report_decision_snapshot_gaps(now())")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.reconcile_trust_snapshot_gap(gen_random_uuid())")).rejects.toThrow(/permission denied/);
      await db.exec("RESET ROLE");
    }
  });
});

describe("hosted verification script (supabase/proposed/stage2_snapshot_verification.sql)", () => {
  const VERIF = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "stage2_snapshot_verification.sql"), "utf8");
  it("every check PASSES on a correctly installed database; a loosened grant makes a check FAIL (the script can detect drift)", async () => {
    const db = await open();
    const ok = await q(db, VERIF.replace(/;\s*$/, ""));
    expect(ok.length).toBeGreaterThanOrEqual(25); expect(ok.filter((r: any) => r.result !== "PASS")).toEqual([]);
    await db.exec("GRANT INSERT ON decision_snapshots TO service_role");
    const bad = await q(db, VERIF.replace(/;\s*$/, ""));
    expect(bad.filter((r: any) => r.result === "FAIL").map((r: any) => r.check_name)).toEqual(["backend role can only SELECT: decision_snapshots"]);
  });
});

describe("migration review: volume, repeated installation, rollback safety, failure recovery", () => {
  const DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261101100000_decision_snapshots.down.sql"), "utf8");
  const VERIF = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "stage2_snapshot_verification.sql"), "utf8").replace(/;\s*$/, "");
  const seedTrust = (db: PGlite, n: number) => db.exec(`INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band, maturity_stage, computed_at)
      SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 0.1, 'emerging', 'seed', '2026-10-01T00:00:00Z' FROM generate_series(1, ${n}) g`);

  it("EXISTING Trust rows are NOT given first-assignment snapshots: after install, 3,000 ordinary Trust writes (band and maturity unchanged) record NOTHING", async () => {
    const db = await open(false);
    await seedTrust(db, 3000);                       // the pre-existing population
    await db.exec(MIG);                               // install afterwards, as on Chiuba-dev
    await db.exec("UPDATE trust_engine SET chiuba_trust_score = 0.15, computed_at = '2026-11-02T00:00:00Z'");
    expect(await q(db, "select count(*)::int n from decision_snapshots")).toEqual([{ n: 0 }]);
    expect(await q(db, "select count(*)::int n from decision_snapshot_failures")).toEqual([{ n: 0 }]);
  }, 120_000);

  it("a mass band change (3,000 users promoted in one statement) records exactly one snapshot per user with distinct keys, and every row carries previous and new band", async () => {
    const db = await open(false); await seedTrust(db, 3000); await db.exec(MIG);
    const t0 = Date.now();
    await db.exec("UPDATE trust_engine SET trust_band = 'trusted', chiuba_trust_score = 0.45, computed_at = '2026-11-02T00:00:00Z'");
    const ms = Date.now() - t0;
    const r = await q(db, "select count(*)::int n, count(distinct decision_key)::int k, count(*) filter (where outcome = 'promotion' and outcome_detail ->> 'previous_band' = 'emerging' and outcome_detail ->> 'new_band' = 'trusted')::int ok from decision_snapshots");
    expect(r[0]).toEqual({ n: 3000, k: 3000, ok: 3000 });
    expect(await q(db, "select count(*)::int n from decision_snapshot_failures")).toEqual([{ n: 0 }]);
    console.info(`[volume] 3,000 promotions in one statement: ${ms} ms on the in-process engine (informational)`);
    expect(ms).toBeLessThan(120_000);
  }, 180_000);

  it("REPEATED INSTALLATION with recorded decisions present: no error, rows untouched, all eight protection triggers still ALWAYS, verification still passes", async () => {
    const db = await open();
    await db.exec("INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band) VALUES ('" + U(1) + "', 0.1, 'emerging')");
    await db.exec("UPDATE trust_engine SET trust_band = 'trusted', computed_at = '2026-11-02T00:00:00Z'");
    const before = JSON.stringify(await q(db, "select * from decision_snapshots order by decision_key"));
    await db.exec(MIG); await db.exec(MIG);
    expect(JSON.stringify(await q(db, "select * from decision_snapshots order by decision_key"))).toBe(before);
    expect((await q(db, "select count(*)::int n from pg_trigger where tgname like 'trg_decision_snapshot%' and tgenabled = 'A'"))[0].n).toBe(8);
    expect((await q(db, VERIF)).filter((r: any) => r.result !== "PASS")).toEqual([]);
  });

  it("ROLLBACK is guarded: refused while any decision exists (history cannot be destroyed by accident), allowed on an empty install, allowed only with the explicit override", async () => {
    const db = await open();
    await db.exec("INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band) VALUES ('" + U(2) + "', 0.1, 'emerging')");
    await db.exec("UPDATE trust_engine SET trust_band = 'trusted'");
    await expect(db.exec(DOWN)).rejects.toThrow(/rollback refused/);
    await db.exec("ROLLBACK").catch(() => undefined);
    expect((await q(db, "select count(*)::int n from decision_snapshots"))[0].n).toBeGreaterThan(0);            // history intact
    await db.exec("SET chiuba.allow_snapshot_drop = 'yes'"); await db.exec(DOWN);
    expect((await q(db, "select to_regclass('public.decision_snapshots') is null as gone"))[0].gone).toBe(true);
    const empty = await open();
    await empty.exec(DOWN);                                                                                       // nothing recorded: no override needed
    expect((await q(empty, "select to_regclass('public.decision_snapshots') is null as gone"))[0].gone).toBe(true);
  });

  it("the non-destructive alternative stops capturing and keeps history: disabling the Trust trigger records nothing further and drops nothing", async () => {
    const db = await open();
    await db.exec("INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band) VALUES ('" + U(3) + "', 0.1, 'emerging')");
    await db.exec("UPDATE trust_engine SET trust_band = 'trusted'");
    const n1 = (await q(db, "select count(*)::int n from decision_snapshots"))[0].n;
    await db.exec("ALTER TABLE trust_engine DISABLE TRIGGER trg_trust_engine_decision_snapshot");
    await db.exec("UPDATE trust_engine SET trust_band = 'respected'");
    expect((await q(db, "select count(*)::int n from decision_snapshots"))[0].n).toBe(n1);
  });

  it("if the snapshot AND its failure record both fail, the Trust write still succeeds (a warning is raised) and the detector still finds the missed change from the Trust state", async () => {
    const db = await open();
    await db.exec("INSERT INTO trust_engine (user_id, chiuba_trust_score, trust_band, computed_at) VALUES ('" + U(4) + "', 0.1, 'emerging', '2026-10-20T00:00:00Z')");
    await db.exec("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID");
    await db.exec("ALTER TABLE decision_snapshot_failures ADD CONSTRAINT zz_break2 CHECK (false) NOT VALID");
    await db.exec("UPDATE trust_engine SET trust_band = 'trusted', computed_at = '2026-10-21T00:00:00Z'");
    expect((await q(db, "select trust_band from trust_engine"))[0].trust_band).toBe("trusted");
    expect((await q(db, "select count(*)::int n from decision_snapshot_failures"))[0].n).toBe(0);
    const g = await q(db, "select gap_type from public.report_decision_snapshot_gaps('2026-10-15T00:00:00Z')");
    expect(g.map((x: any) => x.gap_type)).toEqual(["trust_band_without_snapshot"]);
  });
});
