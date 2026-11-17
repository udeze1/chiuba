import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import os from "node:os";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// LIVE application-path verification of Decision Snapshots with the switch ON, in a CONTROLLED, ISOLATED test environment: the REAL route handlers
// (routes/groups.ts) and the real admission library run against the LOCAL disposable database (real Chiuba table definitions + the snapshot migration) through
// PostgREST. The switch is set only inside this test process (process.env), never in any configuration file, and tests/setup.live.ts refuses to run this
// against Chiuba-dev or anything not local. This is the procedure the release gate (docs/CHiUBA_REAL_DEVICE_TESTING.md, "Decision Snapshots - Mandatory
// Pre-Release Verification") repeats in the release candidate's test environment. Run: ~/chiuba-tools/s1live/run_live_s1.sh tests/decisionSnapshots/decision-paths.live.test.ts
// Prerequisite: 20261101100000_decision_snapshots.sql applied to the local evid_test database.

vi.mock("../../src/middleware/auth", async (orig) => ({ ...(await orig() as object), authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-test-user"]; next(); } }));

import { supabase } from "../../src/lib/supabase";
import { insertAccountsFixture } from "../helpers/financialFixtures";
import groupRoutes from "../../src/routes/groups";
import { admitPendingMember } from "../../src/lib/groupAdmission";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const psql = (sql: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("evid_test"), "-v", "ON_ERROR_STOP=1", "-At", "-c", sql], { encoding: "utf8" }).replace(/\r/g, "").trim();
const made = { users: [] as string[], groups: [] as string[] };
let server: Server; let base = "";

async function user(trust?: number): Promise<string> {
  const { data, error } = await supabase.auth.admin.createUser({ email: `zz-ds-${randomUUID()}@chiuba.test`, password: "TestPass123!", email_confirm: true });
  if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
  const id = data.user.id; made.users.push(id);
  await supabase.from("users").insert({ id, phone_number: `+23455${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}` });
  if (trust !== undefined) {
    const t = await supabase.from("trust_engine").insert({ user_id: id, window_type: "30_day", window_start: new Date(Date.now() - 30 * 864e5).toISOString(), window_end: new Date().toISOString(), chiuba_trust_score: trust, trust_band: trust >= 0.4 ? "trusted" : "emerging", computed_at: new Date().toISOString() });
    if (t.error) throw new Error(`trust: ${t.error.message}`);
  }
  return id;
}
/** A group with n active members (the first is the leader), consistent counts, status as given. */
async function group(n: number, status: "forming" | "active", opts: { trust?: (i: number) => number | undefined } = {}) {
  const users: string[] = []; for (let i = 0; i < n; i++) users.push(await user(opts.trust?.(i)));
  const id = randomUUID(); made.groups.push(id);
  const g = await supabase.from("groups").insert({ id, name: `ZZ_TEST_DS_${id.slice(0, 6)}`, created_by: users[0], contribution_amount: 5000, contribution_frequency: "weekly", start_date: "2027-01-04", status, current_cycle: status === "active" ? 1 : 0, current_member_count: n, max_members: n, total_cycles_planned: n });
  if (g.error) throw new Error(`group: ${g.error.message}`);
  const members: string[] = [];
  for (let i = 0; i < n; i++) {
    const m = await supabase.from("group_members").insert({ group_id: id, user_id: users[i], role: i === 0 ? "leader" : "member", status: "active", joined_at: new Date(Date.now() + i).toISOString(), total_contributions_made: i, total_contributions_missed: 0 }).select("id").single();
    if (m.error) throw new Error(`member: ${m.error.message}`);
    members.push(m.data.id as string);
  }
  for (const [type, ownerId] of [["group_pool", id], ["group_emergency_fund", id]] as const) {
    const a = await insertAccountsFixture({ account_number: `ZZD${randomUUID().replace(/-/g, "").slice(0, 10)}`, owner_id: ownerId, owner_type: "group", account_type: type, account_status: "active", balance: 0 });
    if (a.error) throw new Error(`account: ${a.error.message}`);
  }
  return { id, users, members };
}
const call = (method: "POST", p: string, as: string, body: unknown = {}) => fetch(`${base}/groups${p}`, { method, headers: { "Content-Type": "application/json", "x-test-user": as }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) as any }));
const snaps = async (filter: Record<string, string>) => { let q = supabase.from("decision_snapshots").select("*"); for (const [k, v] of Object.entries(filter)) q = q.eq(k, v); return ((await q.order("recorded_at", { ascending: true })).data ?? []) as any[]; };
const candidates = async (id: string) => ((await supabase.from("decision_snapshot_candidates").select("*").eq("snapshot_id", id).order("rank", { ascending: true })).data ?? []) as any[];

beforeAll(async () => {
  process.env.ENABLE_DECISION_SNAPSHOTS = "true";     // this process only
  const app = express(); app.use(express.json()); app.use("/groups", groupRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server?.close(); delete process.env.ENABLE_DECISION_SNAPSHOTS; });

// This file breaks and repairs a constraint in the evid_test database DIRECTLY (psql) to prove the routes fail closed, so the application under test must be talking to that same database: the
// S1 stack (PostgREST on 127.0.0.1:54341 -> evid_test). Run on any other stack it cannot make its failure injection reach the app, so it is skipped there rather than reported as a false failure.
const ON_S1_STACK = (process.env.SUPABASE_URL ?? "").startsWith("http://127.0.0.1:54341");
describe.skipIf(!ON_S1_STACK)("Decision Snapshots with the switch ON: the real application decision paths (local disposable database)", () => {
  it("PAYOUT RANKING at activation: the group is activated with EXACTLY the recorded order, every member is a candidate, the inputs are preserved", async () => {
    const g = await group(5, "forming", { trust: i => (i === 1 ? 0.5 : i === 2 ? 0.25 : undefined) });
    const r = await call("POST", `/${g.id}/activate`, g.users[0]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [s] = await snaps({ group_id: g.id, decision_type: "payout_order_activation" });
    expect(s).toBeTruthy(); expect(s.category).toBe("ranking"); expect(s.engine_version).toBe("payout-rank-lexicographic-v1"); expect(s.rotation_number).toBe(1);
    const cands = await candidates(s.id); expect(cands).toHaveLength(5); expect(cands.every(c => c.eligible)).toBe(true);
    const { data: stored } = await supabase.from("group_members").select("user_id, payout_position").eq("group_id", g.id);
    for (const c of cands) expect(stored!.find(m => m.user_id === c.subject_user_id)!.payout_position, "the live schedule equals the recorded order").toBe(c.rank);
    expect(s.inputs.members).toHaveLength(5);
    expect(s.missing_evidence.some((m: any) => m.item === "group_behavior_score" && m.status === "missing")).toBe(true);        // no behaviour rows: recorded as missing, not invented
  }, 120_000);

  it("LEADERSHIP hand-over: approval is recorded with its inputs and the leadership really moved", async () => {
    const g = await group(5, "active");
    const r = await call("POST", `/${g.id}/transfer-leadership`, g.users[0], { newLeaderUserId: g.users[1] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [s] = await snaps({ group_id: g.id, decision_type: "leader_transfer_eligibility" });
    expect(s).toMatchObject({ category: "leadership", outcome: "eligible", subject_user_id: g.users[1] });
    expect(s.outcome_detail.consistent).toBe(true); expect(s.thresholds.MAX_GROUPS_LED_BY_USER).toBeGreaterThan(0);
    const { data: lead } = await supabase.from("group_members").select("user_id").eq("group_id", g.id).eq("role", "leader").eq("status", "active");
    expect(lead!.map(l => l.user_id)).toEqual([g.users[1]]);
  }, 120_000);

  it("LEADER SUCCESSION on a voluntary leave: the ranking and the chosen successor's eligibility are recorded, and that successor leads", async () => {
    const g = await group(5, "active", { trust: i => (i === 3 ? 0.6 : undefined) });
    const r = await call("POST", `/${g.id}/leave`, g.users[0]);
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    const rank = await snaps({ group_id: g.id, decision_type: "leader_succession_ranking" });
    expect(rank).toHaveLength(1); expect((await candidates(rank[0].id)).some(c => c.subject_user_id === g.users[0])).toBe(true);   // the leaver is ranked but skipped as successor
    const elig = await snaps({ group_id: g.id, decision_type: "leader_succession_eligibility" });
    expect(elig.length).toBeGreaterThanOrEqual(1); expect(elig.at(-1).outcome).toBe("eligible");
    const { data: lead } = await supabase.from("group_members").select("user_id").eq("group_id", g.id).eq("role", "leader").eq("status", "active");
    expect(lead).toHaveLength(1); expect(lead![0].user_id).toBe(elig.at(-1).subject_user_id);
  }, 120_000);

  it("CREATE eligibility: an approval and a refusal are both recorded (a refusal is explained from the stored rule inputs)", async () => {
    const ok = await user(0.5), low = await user(0.1);
    const body = (n: string) => ({ name: `ZZ_TEST_DS_${n}`, contributionAmount: 5000, frequency: "weekly", maxMembers: 5, startDate: "2027-02-01", visibility: "private" });
    const a = await call("POST", "/create", ok, body("a")); expect(a.status, JSON.stringify(a.body)).toBeLessThan(300);
    const b = await call("POST", "/create", low, body("b")); expect(b.status).toBe(403);
    const [sa] = await snaps({ subject_user_id: ok, decision_type: "group_create_eligibility" }); expect(sa).toMatchObject({ category: "eligibility", outcome: "eligible" });
    const [sb] = await snaps({ subject_user_id: low, decision_type: "group_create_eligibility" }); expect(sb).toMatchObject({ outcome: "ineligible" }); expect(sb.reason_codes).toContain("TRUST_BELOW_CREATE_MINIMUM");
    expect(sb.inputs).toMatchObject({ trust_score_used: 0.1, min_score_group_create: 0.4 });
    made.groups.push(...((await supabase.from("groups").select("id").eq("created_by", ok)).data ?? []).map(x => x.id as string));
  }, 120_000);

  it("JOIN / ADMISSION eligibility (the shared admission library): the approval is recorded and the member is admitted", async () => {
    const g = await group(5, "forming"); const newcomer = await user();
    await supabase.from("groups").update({ max_members: 6, total_cycles_planned: 6 }).eq("id", g.id);
    const m = await supabase.from("group_members").insert({ group_id: g.id, user_id: newcomer, role: "member", status: "requested", joined_at: new Date().toISOString() }).select("id").single();
    const r = await admitPendingMember({ memberId: m.data!.id as string, userId: newcomer });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const [s] = await snaps({ subject_user_id: newcomer, decision_type: "group_join_eligibility" }); expect(s).toMatchObject({ category: "eligibility", outcome: "eligible", group_id: g.id });
    expect(s.responsible_process).toMatch(/admitPendingMember/);
  }, 120_000);

  it("FAIL CLOSED and VISIBLE: with snapshot writes failing, activation and hand-over are refused (503) with NOTHING changed; Trust writes are unaffected and the failure is recorded; recovery works", async () => {
    const forming = await group(5, "forming"), active = await group(5, "active");
    psql("ALTER TABLE decision_snapshots ADD CONSTRAINT zz_break CHECK (false) NOT VALID");
    try {
      const act = await call("POST", `/${forming.id}/activate`, forming.users[0]);
      expect(act.status).toBe(503); expect(act.body.code).toBe("DECISION_SNAPSHOT_UNAVAILABLE");
      expect((await supabase.from("groups").select("status").eq("id", forming.id).single()).data!.status).toBe("forming");
      expect(((await supabase.from("group_members").select("payout_position").eq("group_id", forming.id)).data ?? []).every(m => m.payout_position === null)).toBe(true);
      const tr = await call("POST", `/${active.id}/transfer-leadership`, active.users[0], { newLeaderUserId: active.users[1] });
      expect(tr.status).toBe(503);
      const { data: lead } = await supabase.from("group_members").select("user_id").eq("group_id", active.id).eq("role", "leader").eq("status", "active");
      expect(lead!.map(l => l.user_id)).toEqual([active.users[0]]);
      // an unrelated Trust write is not blocked; the capture failure is recorded
      const u = await user(); await supabase.from("trust_engine").insert({ user_id: u, window_type: "30_day", window_start: new Date(Date.now() - 864e5).toISOString(), window_end: new Date().toISOString(), trust_band: "emerging", chiuba_trust_score: 0.1, computed_at: new Date().toISOString() });
      const up = await supabase.from("trust_engine").update({ trust_band: "trusted", chiuba_trust_score: 0.45, computed_at: new Date().toISOString() }).eq("user_id", u);
      expect(up.error).toBeNull();
      const { data: f } = await supabase.from("decision_snapshot_failures").select("decision_type, source_table").eq("source_table", "trust_engine");
      expect((f ?? []).length).toBeGreaterThanOrEqual(1);
    } finally { psql("ALTER TABLE decision_snapshots DROP CONSTRAINT zz_break"); }
    // recovery: the same requests now succeed and record
    const act2 = await call("POST", `/${forming.id}/activate`, forming.users[0]); expect(act2.status, JSON.stringify(act2.body)).toBe(200);
    expect((await snaps({ group_id: forming.id, decision_type: "payout_order_activation" })).length).toBe(1);
  }, 180_000);

  it("SWITCH OFF: the same paths behave as before and record nothing", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "false";
    try {
      const before = Number(psql("select count(*) from decision_snapshots"));
      const g = await group(5, "active"); const forming = await group(5, "forming");
      expect((await call("POST", `/${g.id}/transfer-leadership`, g.users[0], { newLeaderUserId: g.users[1] })).status).toBe(200);
      expect((await call("POST", `/${forming.id}/activate`, forming.users[0])).status).toBe(200);
      expect(Number(psql("select count(*) from decision_snapshots"))).toBe(before);
    } finally { process.env.ENABLE_DECISION_SNAPSHOTS = "true"; }
  }, 120_000);

  it("APPEND-ONLY and AUDITABILITY through the real tables: recorded decisions cannot be altered or removed by any application role; the Trust gap detector reports the earlier simulated capture failure", async () => {
    const [s] = await snaps({ decision_type: "payout_order_activation" });
    expect(psql(`select count(*) from decision_snapshots where id = '${s.id}'`)).toBe("1");
    expect(() => psql(`update decision_snapshots set outcome = 'x' where id = '${s.id}'`)).toThrow();
    expect(() => psql(`delete from decision_snapshots where id = '${s.id}'`)).toThrow();
    const gaps = await (supabase as any).rpc("report_decision_snapshot_gaps", { p_since: new Date(Date.now() - 36e5).toISOString() });
    expect(gaps.error).toBeNull();
    const kinds = (gaps.data as any[]).map(x => x.gap_type);
    expect(kinds).toContain("capture_failure");                  // the failure recorded in the fail-closed test is visible
    // (A brand-new user whose EVERY capture failed has no earlier snapshot or pre-window history to compare with, so only the failure record exposes it: a known limit of the band-gap detector, documented in the design doc.)
  }, 60_000);
});
