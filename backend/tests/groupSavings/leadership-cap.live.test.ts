import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { supabase } from "../../src/lib/supabase";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { testDb } from "../helpers/targetDb";

// LIVE (real PostgreSQL through PostgREST; guarded by tests/setup.live.ts, so it can only run against a local address or an
// approved test project, never Chiuba-dev). Audit open item C: the limit on how many groups one person may LEAD.
//
// transfer_group_leadership_atomic locks only the group, so two hand-overs of two DIFFERENT groups to the same person can
// both pass the application's count and both succeed. Each request below is a separate HTTP call and so a separate database
// connection: the overlap is real, not simulated.
//
// Without the trigger (supabase/migrations/20261028150000_leadership_cap_guard.sql) the first test DEMONSTRATES the
// defect and the second is skipped; with it applied (set EXPECT_LEADERSHIP_GUARD=1) the person ends at 2 leaders, never 3,
// and legitimate hand-overs and ordinary membership changes still work.

// The guard is detected from the database itself unless the variable says otherwise explicitly (EXPECT_LEADERSHIP_GUARD=0 forces the "unguarded" expectations, =1 the guarded ones): a batch runner never sets the variable.
const guardInstalled = (): boolean => execFileSync(path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe"), ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-At", "-c", "select count(*) from pg_trigger where tgname like '%leadership_cap%' and not tgisinternal"], { encoding: "utf8" }).trim() !== "0";
const GUARD = process.env.EXPECT_LEADERSHIP_GUARD === "1" || (process.env.EXPECT_LEADERSHIP_GUARD !== "0" && process.env.TWOPIN_LIVE === "1" && guardInstalled());
const CAP = 2;
const made = { groups: [] as string[], users: [] as string[] };

async function user(): Promise<string> {
  // tests/helpers/testUser creates a full onboarding user; the group tables only need an auth user id.
  const { data, error } = await supabase.auth.admin.createUser({ email: `zz-lead-${randomUUID()}@chiuba.test`, password: "TestPass123!", email_confirm: true });
  if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
  made.users.push(data.user.id);
  return data.user.id;
}
async function group(): Promise<string> {
  const id = randomUUID();
  const { error } = await supabase.from("groups").insert({ id, name: `ZZ_TEST_LEADCAP_${id.slice(0, 6)}`, created_by: made.users[0], contribution_amount: 1000, contribution_frequency: "weekly", max_members: 5, start_date: "2026-11-01", status: "forming", current_member_count: 0, total_cycles_planned: 5 });
  if (error) throw new Error(`group: ${error.message}`);
  made.groups.push(id);
  return id;
}
// The membership-limit guard (2 live groups) makes "one person belongs to 3 or 6 live groups" unreachable through normal paths, but it deliberately leaves people who are ALREADY over the limit
// alone (legacy data), and the leadership cap must still hold for them under simultaneous hand-overs. `legacy` builds that state with the guard bypassed (this disposable database only).
function legacyMember(groupId: string, userId: string, role: "leader" | "member"): string {
  const out = execFileSync(path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe"), ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c",
    `set session_replication_role = replica; insert into group_members (group_id, user_id, role, status, joined_at) values ('${groupId}', '${userId}', '${role}', 'active', now()) returning id`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const id = out.split(String.fromCharCode(10)).find(l => /^[0-9a-f-]{36}$/.test(l.trim()));
  if (!id) throw new Error("legacy member insert returned no id: " + out);
  return id.trim();
}
async function member(groupId: string, userId: string, role: "leader" | "member", status = "active", legacy = false): Promise<string> {
  if (legacy) return legacyMember(groupId, userId, role);
  const { data, error } = await supabase.from("group_members").insert({ group_id: groupId, user_id: userId, role, status, joined_at: new Date().toISOString() }).select("id").single();
  if (error) throw new Error(`member(${role}): ${error.message}`);
  return data.id as string;
}
const leaderCount = async (userId: string) => {
  const { count } = await supabase.from("group_members").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("role", "leader").eq("status", "active");
  return count ?? 0;
};
const handOver = (groupId: string, from: string, to: string) => (supabase as any).rpc("transfer_group_leadership_atomic", { p_group_id: groupId, p_from_member_id: from, p_to_member_id: to });

afterAll(async () => {
  // Local/approved test databases only (the guard guarantees it); remove what this file created.
  for (const g of made.groups) await supabase.from("group_members").delete().eq("group_id", g);
  for (const g of made.groups) await supabase.from("groups").delete().eq("id", g);
  for (const u of made.users) await supabase.auth.admin.deleteUser(u);
});

describe("leadership limit under simultaneous hand-overs (real database)", () => {
  it("reproduces: two simultaneous hand-overs to a person already leading one group (limit 2)", async () => {
    const [leaderA, leaderB, target] = [await user(), await user(), await user()];
    const [gHome, gA, gB] = [await group(), await group(), await group()];
    await member(gHome, target, "leader", "active", true);                    // target already leads 1 (legacy: also a member of gA and gB, over the membership limit)
    const aLead = await member(gA, leaderA, "leader");   const aTarget = await member(gA, target, "member", "active", true);
    const bLead = await member(gB, leaderB, "leader");   const bTarget = await member(gB, target, "member", "active", true);

    const results = await Promise.all([handOver(gA, aLead, aTarget), handOver(gB, bLead, bTarget)]);
    const statuses = results.map(r => (r.error ? `error:${r.error.code ?? r.error.message}` : r.data));
    const led = await leaderCount(target);

    if (GUARD) {
      expect(led).toBeLessThanOrEqual(CAP);
      expect(led).toBe(CAP);                                  // exactly one hand-over succeeded
      expect(statuses.filter(s => s === "ok")).toHaveLength(1);
      expect(statuses.filter(s => String(s).startsWith("error:"))).toHaveLength(1);
      // the refused hand-over rolled back whole: its group still has exactly one active leader (the original)
      for (const [g, lead] of [[gA, aLead], [gB, bLead]] as const) {
        const { data } = await supabase.from("group_members").select("id, role").eq("group_id", g).eq("role", "leader").eq("status", "active");
        expect((data ?? []).length).toBe(1);
        void lead;
      }
    } else {
      // No guard: this is the defect. Both succeed and the person leads 3 groups against a limit of 2.
      expect(statuses).toEqual(["ok", "ok"]);
      expect(led).toBe(CAP + 1);
    }
  });

  it("stress: six simultaneous hand-overs of six different groups to one person who leads none (limit 2)", async () => {
    const target = await user();
    const jobs: { g: string; from: string; to: string }[] = [];
    for (let i = 0; i < 6; i++) {
      const lead = await user(); const g = await group();
      jobs.push({ g, from: await member(g, lead, "leader"), to: await member(g, target, "member", "active", true) });
    }
    const results = await Promise.all(jobs.map(j => handOver(j.g, j.from, j.to)));
    const ok = results.filter(r => !r.error && r.data === "ok").length;
    const led = await leaderCount(target);
    if (GUARD) {
      expect(led).toBe(CAP);
      expect(ok).toBe(CAP);                                  // exactly two succeeded; the other four were refused whole
      for (const j of jobs) {
        const { data } = await supabase.from("group_members").select("id").eq("group_id", j.g).eq("role", "leader").eq("status", "active");
        expect((data ?? []).length).toBe(1);                 // no group was left without a leader or with two
      }
    } else {
      expect(led).toBeGreaterThan(CAP);                      // the defect, under heavier overlap
    }
  });

  it.skipIf(!GUARD)("a legitimate hand-over below the limit still works, and so do ordinary membership changes", async () => {
    const [lead, target] = [await user(), await user()];
    const g = await group();
    const leadRow = await member(g, lead, "leader"); const targetRow = await member(g, target, "member");
    const r = await handOver(g, leadRow, targetRow);
    expect(r.data).toBe("ok");
    expect(await leaderCount(target)).toBe(1);
    expect(await leaderCount(lead)).toBe(0);
    // ordinary changes that do not make anyone a leader are never blocked by the guard
    const { error: statusChange } = await supabase.from("group_members").update({ status: "left" }).eq("id", leadRow);
    expect(statusChange).toBeNull();
    const { error: joined } = await supabase.from("group_members").insert({ group_id: g, user_id: await user(), role: "member", status: "active", joined_at: new Date().toISOString() });
    expect(joined).toBeNull();
  });

  it.skipIf(!GUARD)("a person already at the limit cannot be made a third leader by any route into leadership (direct role change)", async () => {
    const [p, other] = [await user(), await user()];
    const [g1, g2, g3] = [await group(), await group(), await group()];
    await member(g1, p, "leader"); await member(g2, p, "leader");
    await member(g3, other, "leader");
    const pInG3 = await member(g3, p, "member", "active", true);   // legacy: a third live membership (see legacyMember)
    const { error } = await supabase.from("group_members").update({ role: "leader" }).eq("id", pInG3);
    expect(error?.code ?? error?.message).toBeTruthy();       // refused (check_violation)
    expect(await leaderCount(p)).toBe(CAP);
  });

  it.skipIf(!GUARD)("existing leaders are untouched, and demoting then re-promoting within the limit is fine", async () => {
    const p = await user(); const other = await user();
    const [g1, g2] = [await group(), await group()];
    const r1 = await member(g1, p, "leader"); await member(g2, p, "leader");
    await supabase.from("group_members").update({ role: "member" }).eq("id", r1);
    expect(await leaderCount(p)).toBe(1);
    const { error } = await supabase.from("group_members").update({ role: "leader" }).eq("id", r1);
    expect(error).toBeNull();
    expect(await leaderCount(p)).toBe(CAP);
    void other;
  });
});

// ── Added 2026-10-29: routes raced against each other, crossing hand-overs, same-group contention, dissolution and revival ──────────
// PREPARED, NOT YET RUN (needs the local multi-connection engine with the trigger applied and EXPECT_LEADERSHIP_GUARD=1; see
// docs/GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md section 14). Every call is a separate HTTP request and so a separate database
// connection: the overlap is real, which the in-process (PGlite) tests cannot provide.
const rand = () => randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
async function createViaRpc(creator: string) {
  const id = randomUUID(); made.groups.push(id);
  const r = await (supabase as any).rpc("create_group_with_pool", {
    p_group_id: id, p_name: `ZZ_TEST_LEADCAP_R_${id.slice(0, 6)}`, p_created_by: creator, p_contribution_amount: 1000, p_frequency: "weekly", p_max_members: 5,
    p_start_date: "2026-11-01", p_pool_account_number: `LC${rand()}${rand()}`, p_invite_code: `LCI${rand()}`, p_visibility: "private", p_location: null,
  });
  return { id, ...r };
}
const leaveWithSuccessor = (groupId: string, leaving: string, successor: string) =>
  (supabase as any).rpc("leave_group_with_succession_atomic", { p_group_id: groupId, p_leaving_member_id: leaving, p_successor_member_id: successor });
const setGroupStatus = (id: string, status: string) => supabase.from("groups").update({ status }).eq("id", id);
const statusOf = async (id: string) => (await supabase.from("groups").select("status").eq("id", id).single()).data?.status as string;
/** Active leader rows of live (non-dissolved) groups: the approved rule. */
const liveLed = async (userId: string) => {
  const { data } = await supabase.from("group_members").select("group_id").eq("user_id", userId).eq("role", "leader").eq("status", "active");
  const ids = (data ?? []).map(r => r.group_id as string);
  if (!ids.length) return 0;
  const { count } = await supabase.from("groups").select("id", { count: "exact", head: true }).in("id", ids).neq("status", "dissolved");
  return count ?? 0;
};
const activeLeaders = async (groupId: string) =>
  ((await supabase.from("group_members").select("user_id").eq("group_id", groupId).eq("role", "leader").eq("status", "active")).data ?? []).length;
const isDeadlock = (r: any) => r?.error?.code === "40P01";

describe("L1-L3, D1: leadership limit across routes, crossing hand-overs, same-group contention and revival (real database; needs the trigger)", () => {
  it.skipIf(!GUARD)("L1: a hand-over, a group creation and a leave-with-successor racing for the same person: exactly one lands, the rest roll back whole (3 repeats)", async () => {
    for (let rep = 0; rep < 3; rep++) {
      const [p, leaderA, leaderC] = [await user(), await user(), await user()];
      const gHome = await group(); await member(gHome, p, "leader");                         // p already leads 1 live group (limit 2)
      const gA = await group(); const aLead = await member(gA, leaderA, "leader"); const aP = await member(gA, p, "member", "active", true);
      const gC = await group(); const cLead = await member(gC, leaderC, "leader"); const cP = await member(gC, p, "member", "active", true);

      const [hand, created, left] = await Promise.all([handOver(gA, aLead, aP), createViaRpc(p), leaveWithSuccessor(gC, cLead, cP)]);
      const handOk = !hand.error && hand.data === "ok";
      const createOk = !created.error;
      const leaveOk = !left.error && left.data === "ok";
      expect([hand, created, left].some(isDeadlock)).toBe(false);
      expect([handOk, createOk, leaveOk].filter(Boolean)).toHaveLength(1);                   // limit 2, p led 1: room for exactly one
      expect(await leaderCount(p)).toBe(CAP);
      expect(await liveLed(p)).toBe(CAP);
      // each loser rolled back WHOLE
      if (!handOk) { expect(await activeLeaders(gA)).toBe(1); expect((await supabase.from("group_members").select("role").eq("id", aLead).single()).data?.role).toBe("leader"); }
      if (!leaveOk) { const r = (await supabase.from("group_members").select("role, status").eq("id", cLead).single()).data; expect(r).toEqual({ role: "leader", status: "active" }); }
      if (!createOk) {
        expect((await supabase.from("groups").select("id").eq("id", created.id)).data).toHaveLength(0);                     // no half-created group
        expect((await supabase.from("accounts").select("id").eq("owner_id", created.id)).data).toHaveLength(0);              // and no orphan pool account
      }
    }
  }, 300_000);

  it.skipIf(!GUARD)("L2: crossing hand-overs (A to B in one group, B to A in another) neither deadlock nor exceed the limit (3 repeats)", async () => {
    for (let rep = 0; rep < 3; rep++) {
      const [a, b] = [await user(), await user()];
      const g1 = await group(); const g2 = await group();
      const a1 = await member(g1, a, "leader"); const b1 = await member(g1, b, "member");
      const b2 = await member(g2, b, "leader"); const a2 = await member(g2, a, "member");
      const [r1, r2] = await Promise.all([handOver(g1, a1, b1), handOver(g2, b2, a2)]);
      expect([r1, r2].some(isDeadlock)).toBe(false);
      expect(r1.error).toBeNull(); expect(r2.error).toBeNull();
      expect([r1.data, r2.data]).toEqual(["ok", "ok"]);                                      // each person ends up leading one, so both are within the limit
      expect(await activeLeaders(g1)).toBe(1); expect(await activeLeaders(g2)).toBe(1);
      expect(await liveLed(a)).toBe(1); expect(await liveLed(b)).toBe(1);
    }
  }, 300_000);

  it.skipIf(!GUARD)("L3: a hand-over racing a leave on the SAME group ends with exactly one active leader and no half state (5 repeats)", async () => {
    const outcomes: string[] = [];
    for (let rep = 0; rep < 5; rep++) {
      const [l, m1, m2] = [await user(), await user(), await user()];
      const g = await group(); const lRow = await member(g, l, "leader"); const m1Row = await member(g, m1, "member"); const m2Row = await member(g, m2, "member");
      const [hand, leave] = await Promise.all([handOver(g, lRow, m1Row), leaveWithSuccessor(g, lRow, m2Row)]);
      outcomes.push(`${hand.error ? "err:" + (hand.error.code ?? "?") : hand.data}/${leave.error ? "err:" + (leave.error.code ?? "?") : leave.data}`);
      expect(await activeLeaders(g)).toBe(1);                                                // never zero, never two
      const lAfter = (await supabase.from("group_members").select("role, status").eq("id", lRow).single()).data!;
      expect(lAfter.role === "leader" && lAfter.status === "active").toBe(false);            // the original leader is no longer leading
    }
    console.log("[L3 outcomes hand-over/leave]", outcomes.join("  "));                       // a 40P01 is acceptable only as a clean abort; the state asserts above prove it was
  }, 300_000);

  it.skipIf(!GUARD)("D1a: dissolving frees a slot (member rows untouched), and reviving a dissolved group is refused while its leader leads two others", async () => {
    const p = await user(); const [gA, gB] = [await group(), await group()];
    const rowA = await member(gA, p, "leader"); await member(gB, p, "leader");
    const gC = await group(); const cLead = await member(gC, await user(), "leader"); const cP = await member(gC, p, "member", "active", true);
    expect((await handOver(gC, cLead, cP)).error).not.toBeNull();                            // at the limit: a third live group is refused
    await setGroupStatus(gA, "dissolved");
    expect((await supabase.from("group_members").select("role, status").eq("id", rowA).single()).data).toEqual({ role: "leader", status: "active" });   // history kept
    expect(await liveLed(p)).toBe(1);
    expect((await handOver(gC, cLead, cP)).data).toBe("ok");                                 // the freed slot is usable
    expect(await liveLed(p)).toBe(CAP);
    const revive = await setGroupStatus(gA, "active");                                       // p now leads 2 live: gA cannot come back
    expect(revive.error?.code ?? revive.error?.message).toBeTruthy();
    expect(await statusOf(gA)).toBe("dissolved");
    await setGroupStatus(gC, "dissolved");                                                   // free a slot again
    expect((await setGroupStatus(gA, "active")).error).toBeNull();
    expect(await liveLed(p)).toBe(CAP);
  }, 300_000);

  it.skipIf(!GUARD)("D1b: two dissolved groups of one leader revived at the same instant: only as many as fit come back (limit 2, one live already)", async () => {
    for (let rep = 0; rep < 3; rep++) {
      const p = await user(); const live = await group(); await member(live, p, "leader");
      const [d1, d2] = [await group(), await group()];
      // A forming group counts as live, so each is dissolved before the next leader row is added (live + d1 is already the limit).
      await member(d1, p, "leader"); await setGroupStatus(d1, "dissolved");
      await member(d2, p, "leader"); await setGroupStatus(d2, "dissolved");
      const rs = await Promise.all([setGroupStatus(d1, "active"), setGroupStatus(d2, "active")]);
      expect(rs.filter(r => !r.error)).toHaveLength(1);                                      // exactly one fits beside the live group
      expect(await liveLed(p)).toBe(CAP);
      expect([await statusOf(d1), await statusOf(d2)].filter(s => s === "dissolved")).toHaveLength(1);
    }
  }, 300_000);

  it.skipIf(!GUARD)("D1c: a revival racing a hand-over into the same person: exactly one lands (limit 2, one live already)", async () => {
    for (let rep = 0; rep < 3; rep++) {
      const p = await user(); const live = await group(); await member(live, p, "leader");
      const dead = await group(); await member(dead, p, "leader"); await setGroupStatus(dead, "dissolved");
      const gA = await group(); const aLead = await member(gA, await user(), "leader"); const aP = await member(gA, p, "member");
      const [rev, hand] = await Promise.all([setGroupStatus(dead, "active"), handOver(gA, aLead, aP)]);
      const revOk = !rev.error; const handOk = !hand.error && hand.data === "ok";
      expect([revOk, handOk].filter(Boolean)).toHaveLength(1);
      expect(await liveLed(p)).toBe(CAP);
      if (!handOk) expect(await activeLeaders(gA)).toBe(1);                                  // the loser rolled back whole
      if (!revOk) expect(await statusOf(dead)).toBe("dissolved");
    }
  }, 300_000);
});

// ── Admin freeze/unfreeze: Option A (HTTP 501) on a real database (docs/ADMIN_GROUP_FREEZE_PROPOSAL.md) ──
// Not gated on the trigger: needs only the local engine. Never runs against Chiuba-dev (tests/setup.live.ts). The unapproved freeze module is NOT exercised.
describe("admin group freeze on a real database", () => {
  const ORG = randomUUID();
  const mk = async (status: string) => { const g = await group(); await supabase.from("groups").update({ status }).eq("id", g); return g; };
  const statusOf2 = async (id: string) => (await supabase.from("groups").select("status").eq("id", id).single()).data?.status as string;

  it("F1/F2 (why the old routes never worked): the two writes /freeze used to make are rejected by PostgreSQL", async () => {
    const g = await mk("active");
    const bad = await supabase.from("groups").update({ status: "frozen" }).eq("id", g);
    expect(bad.error?.code).toBe("22P02");                                                  // invalid input value for enum group_status
    const up = await supabase.from("group_admin_state").upsert({ group_id: g, org_id: ORG, status: "frozen" }, { onConflict: "group_id" });
    expect(up.error?.code).toBe("42P10");                                                   // no unique or exclusion constraint matching ON CONFLICT
    expect(await statusOf2(g)).toBe("active");                                              // nothing froze
  });

  it("the REAL admin router answers 501 to /freeze and /unfreeze for a group in every status, and the database is byte-for-byte unchanged", async () => {
    const { default: adminRoutes } = await import("../../src/routes/admin");
    const app = express(); app.use(express.json());
    app.use((req: any, _res, next) => { req.adminRole = { name: "t", permissions: { freeze_group: true } }; req.userId = "00000000-0000-0000-0000-000000000001"; next(); });
    app.use("/admin", adminRoutes);
    let server!: Server; await new Promise<void>(r => { server = app.listen(0, r); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const statuses = ["forming", "active", "paused", "completed", "dissolved"];
      const ids: string[] = []; for (const st of statuses) ids.push(await mk(st));
      const snap = async () => JSON.stringify([
        (await supabase.from("groups").select("*").in("id", ids).order("id")).data,
        (await supabase.from("group_admin_state").select("*").in("group_id", ids).order("id")).data,
        (await supabase.from("group_admin_actions").select("*").in("group_id", ids).order("id")).data,
        (await supabase.from("group_members").select("*").in("group_id", ids).order("id")).data,
      ]);
      const before = await snap();
      for (const id of ids) for (const action of ["freeze", "unfreeze"]) {
        const res = await fetch(`${base}/admin/groups/${id}/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "t" }) });
        expect(res.status).toBe(501);
        expect((await res.json()).code).toBe("not_implemented");
      }
      expect(await snap()).toBe(before);                                                    // groups, admin state, audit rows, members: identical
      expect(await Promise.all(ids.map(statusOf2))).toEqual(statuses);                      // a dissolved or forming group was not activated
    } finally { await new Promise(r => server.close(r)); }
  }, 120_000);
});
