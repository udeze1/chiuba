import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { supabase } from "../../src/lib/supabase";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { removeDefaultingMember } from "../../src/lib/groupMembership";
import { testDb } from "../helpers/targetDb";

// Final Production Closure, item 5 — Leader Succession / Leader Removal.
// Real Supabase, no mocking. Exercises groupMembership.ts's new
// leader-awareness branch and the additive remove_leader_with_succession_atomic
// RPC. Voluntary leave-with-succession (the pre-existing, untouched path via
// leave_group_with_succession_atomic) is not retested here — this suite is
// scoped to the automatic-removal gap that was actually closed.

async function setupGroup(memberCount: number): Promise<{ groupId: string; members: TestUser[]; memberIds: string[] }> {
  const members: TestUser[] = [];
  for (let i = 0; i < memberCount; i++) {
    members.push(await createTestUser(`leadersucc-${Date.now()}-${i}`, { withPhone: true }));
  }
  const groupName = `ZZ_TEST_LEADERSUCC_GROUP_${Date.now()}`;
  const { data: group, error } = await supabase
    .from("groups")
    .insert({
      name: groupName, created_by: members[0].userId, contribution_amount: 1000,
      contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      status: "active", current_cycle: 1, current_member_count: memberCount,
    })
    .select("id")
    .single();
  if (error || !group) throw new Error(`Failed to create test group: ${error?.message}`);

  const memberIds: string[] = [];
  for (let i = 0; i < members.length; i++) {
    const { data: gm, error: gmErr } = await supabase
      .from("group_members")
      .insert({
        group_id: group.id, user_id: members[i].userId,
        role: i === 0 ? "leader" : "member", status: "active",
        joined_at: new Date(Date.now() - (memberCount - i) * 1000).toISOString(), // stable join-order tiebreak
      })
      .select("id")
      .single();
    if (gmErr || !gm) throw new Error(`Failed to add member: ${gmErr?.message}`);
    memberIds.push(gm.id);
  }
  return { groupId: group.id, members, memberIds };
}

async function setTrustScore(userId: string, score: number) {
  const now = new Date().toISOString();
  const windowStart = new Date(Date.now() - 30 * 86400000).toISOString();
  const { error } = await supabase.from("trust_engine").upsert(
    { user_id: userId, window_type: "30_day", window_start: windowStart, window_end: now, chiuba_trust_score: score, trust_band: "trusted" },
    { onConflict: "user_id,window_type" }
  );
  if (error) throw new Error(`setTrustScore failed for ${userId}: ${error.message}`);
}

async function getRole(memberId: string): Promise<{ role: string; status: string }> {
  const { data } = await supabase.from("group_members").select("role, status").eq("id", memberId).single();
  return data as { role: string; status: string };
}

describe("Leader Succession / Removal", () => {
  it("automatic removal of a non-leader is unaffected (existing behavior preserved)", async () => {
    const { groupId, memberIds } = await setupGroup(2);
    await removeDefaultingMember({ groupId, memberId: memberIds[1], reason: "test: non-leader default" });
    const removed = await getRole(memberIds[1]);
    expect(removed.status).toBe("removed");
    const leader = await getRole(memberIds[0]);
    expect(leader.role).toBe("leader");
    expect(leader.status).toBe("active");
  });

  it("automatic removal of a defaulting leader promotes the highest-trust eligible member", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    await setTrustScore(members[1].userId, 0.30); // known
    await setTrustScore(members[2].userId, 0.70); // respected — higher, should win

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "test: leader default" });

    const oldLeader = await getRole(memberIds[0]);
    expect(oldLeader.status).toBe("removed");
    expect(oldLeader.role).toBe("member");

    const winner = await getRole(memberIds[2]);
    const loser = await getRole(memberIds[1]);
    expect(winner.role).toBe("leader");
    expect(loser.role).toBe("member");
  });

  it("respected vs elder — the elder-band candidate outranks a respected-band candidate", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    await setTrustScore(members[1].userId, 0.70); // respected
    await setTrustScore(members[2].userId, 0.90); // elder — higher, should win

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "test: leader default" });

    const elderCandidate = await getRole(memberIds[2]);
    expect(elderCandidate.role).toBe("leader");
  });

  it("trust tie — resolves deterministically to exactly one leader, never zero or two", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    await setTrustScore(members[1].userId, 0.55);
    await setTrustScore(members[2].userId, 0.55); // exact tie

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "test: leader default, tie" });

    const candidate1 = await getRole(memberIds[1]);
    const candidate2 = await getRole(memberIds[2]);
    const leaders = [candidate1, candidate2].filter(c => c.role === "leader");
    expect(leaders.length).toBe(1); // deterministic — exactly one, not zero, not both
  });

  it("no eligible successor — leader removed, group left explicitly leaderless, never invents a leader", async () => {
    const { groupId, memberIds } = await setupGroup(1); // solo leader, no other member
    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "test: solo leader default" });

    const removed = await getRole(memberIds[0]);
    expect(removed.status).toBe("removed");

    const { data: anyLeader } = await supabase
      .from("group_members")
      .select("id")
      .eq("group_id", groupId)
      .eq("role", "leader")
      .eq("status", "active")
      .maybeSingle();
    expect(anyLeader).toBeNull(); // explicitly leaderless, not fabricated
  });

  it("concurrent succession attempts on the same leader never produce two leaders or a crash", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    await setTrustScore(members[1].userId, 0.40);
    await setTrustScore(members[2].userId, 0.65);

    await Promise.all([
      removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "concurrent-1" }),
      removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "concurrent-2" }),
    ]);

    const { data: activeLeaders } = await supabase
      .from("group_members")
      .select("id")
      .eq("group_id", groupId)
      .eq("role", "leader")
      .eq("status", "active");
    expect(activeLeaders?.length).toBe(1); // exactly one — no double-promotion, no crash-induced gap
  });

  it("idempotent replay — calling removeDefaultingMember twice for an already-removed leader is a safe no-op", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    await setTrustScore(members[1].userId, 0.50);

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "first call" });
    const afterFirst = await getRole(memberIds[1]);
    expect(afterFirst.role).toBe("leader");

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "replay" }); // must not throw, must not re-promote/change anything
    const afterReplay = await getRole(memberIds[1]);
    expect(afterReplay.role).toBe("leader"); // unchanged
  });

  it("group_leadership_changed notifies remaining members on automatic succession", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    await setTrustScore(members[2].userId, 0.60);

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "test: notify on succession" });

    const { data: notif } = await supabase
      .from("events")
      .select("id, event_type, aggregate_id")
      .eq("event_type", "group_leadership_changed")
      .eq("aggregate_id", members[1].userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    expect(notif).toBeTruthy();
  });

  // L4 additions (leadership limit of 2 live groups; needs the leadership-cap trigger applied). Each makes a person lead two OTHER
  // live groups, which is exactly the limit, so they cannot be given a third.
  const sqlBypassingGuards = (statement: string) => execFileSync(path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe"), ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-c", "set session_replication_role = replica; " + statement], { stdio: ["ignore", "pipe", "pipe"] });
  async function leadTwoOtherLiveGroups(userId: string) {
    for (let i = 0; i < 2; i++) {
      const { data: g, error } = await supabase.from("groups").insert({
        name: `ZZ_TEST_LEADERSUCC_OTHER_${Date.now()}_${i}`, created_by: userId, contribution_amount: 1000, contribution_frequency: "weekly",
        start_date: new Date().toISOString().slice(0, 10), status: "active", current_cycle: 1, current_member_count: 1,
      }).select("id").single();
      if (error || !g) throw new Error(`other group: ${error?.message}`);
      // The membership-limit guard (2 live groups) now makes "leads two OTHER live groups AND belongs to this one" unreachable through normal paths, but it deliberately leaves people who are
      // already over the limit alone (legacy data). That legacy state is what the succession code must still handle, so it is built with the guard bypassed (this disposable database only).
      sqlBypassingGuards(`insert into group_members (group_id, user_id, role, status, joined_at) values ('${g.id}', '${userId}', 'leader', 'active', now())`);
    }
  }

  it("the top-ranked successor is already at the leadership limit: skipped, the next-ranked eligible member takes over", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    await setTrustScore(members[1].userId, 0.30);
    await setTrustScore(members[2].userId, 0.90); // would win on trust ...
    await leadTwoOtherLiveGroups(members[2].userId); // ... but already leads two live groups

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "test: top-ranked successor at the cap" });

    expect((await getRole(memberIds[0])).status).toBe("removed");
    expect((await getRole(memberIds[2])).role).toBe("member");   // skipped, not promoted
    expect((await getRole(memberIds[1])).role).toBe("leader");   // next eligible
  });

  it("the only candidate is at the leadership limit: the leader is still removed and the group is left leaderless, never half-done", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    await setTrustScore(members[1].userId, 0.80);
    await leadTwoOtherLiveGroups(members[1].userId);

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "test: only candidate at the cap" });

    expect((await getRole(memberIds[0])).status).toBe("removed");
    expect((await getRole(memberIds[1])).role).toBe("member");
    const { data: leaders } = await supabase.from("group_members").select("id").eq("group_id", groupId).eq("role", "leader").eq("status", "active");
    expect(leaders ?? []).toHaveLength(0);
  });
});
