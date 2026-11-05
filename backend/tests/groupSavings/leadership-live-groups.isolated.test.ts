import { describe, it, expect, vi, beforeEach } from "vitest";

// The live-group leadership rule (approved 2026-10-29): a person may lead at most MAX_GROUPS_LED_BY_USER LIVE groups; a dissolved
// group does not consume a slot. ISOLATED: the REAL counting helpers (src/lib/groupLimits.ts) over an in-memory database. The matching
// database trigger is tested in leadership-cap.trigger.isolated.test.ts.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));

import { db, resetAll } from "../helpers/fakeMoney";
import { GROUP_LIMITS } from "../../src/config/groupSavingsConfig";
import { countGroupsLed, checkLeadershipCap, countActiveMemberships, checkMembershipCap, checkGroupReactivationCap } from "../../src/lib/groupLimits";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const CAP = GROUP_LIMITS.MAX_GROUPS_LED_BY_USER;

function seed() {
  resetAll();
  for (const t of ["groups", "group_members", "group_admin_state", "group_admin_actions"]) (db as any)[t] = [];
}
let n = 0;
/** A group with its leader; returns the group id. */
function groupLedBy(user: string, status = "active", memberStatus = "active", role = "leader") {
  const id = `g${++n}`;
  T("groups").push({ id, name: `G${n}`, status });
  T("group_members").push({ id: `m${n}`, group_id: id, user_id: user, role, status: memberStatus });
  return id;
}
const setStatus = (groupId: string, status: string) => { T("groups").find(g => g.id === groupId).status = status; };

beforeEach(seed);

describe("the leadership count is of LIVE groups", () => {
  it("counts forming, active, paused and completed groups as before, and not dissolved ones", async () => {
    for (const s of ["forming", "active", "paused", "completed"]) { seed(); groupLedBy("p", s); expect(await countGroupsLed("p")).toBe(1); }
    seed(); groupLedBy("p", "dissolved"); expect(await countGroupsLed("p")).toBe(0);
  });

  it("a third live group is over the limit; a dissolved one beside two live ones is not counted", async () => {
    for (let i = 0; i < CAP; i++) groupLedBy("p");
    expect((await checkLeadershipCap("p")).ok).toBe(false);
    groupLedBy("p", "dissolved");
    expect(await countGroupsLed("p")).toBe(CAP);                                   // unchanged by the dissolved group
    expect((await checkLeadershipCap("p")).ok).toBe(false);
  });

  it("dissolving frees a slot, and nothing about the member rows changes", async () => {
    const [a] = [groupLedBy("p"), groupLedBy("p")];
    expect((await checkLeadershipCap("p")).ok).toBe(false);
    const rows = JSON.stringify(T("group_members"));
    setStatus(a, "dissolved");
    expect(JSON.stringify(T("group_members"))).toBe(rows);                         // history preserved
    expect(await countGroupsLed("p")).toBe(CAP - 1);
    expect((await checkLeadershipCap("p")).ok).toBe(true);
  });

  it("only active leader rows count: members, left, removed and invited rows never did", async () => {
    groupLedBy("p", "active", "active", "member"); groupLedBy("p", "active", "left"); groupLedBy("p", "active", "removed"); groupLedBy("p", "active", "invited");
    expect(await countGroupsLed("p")).toBe(0);
  });

  it("other people's leadership is not counted", async () => {
    groupLedBy("q"); groupLedBy("q");
    expect(await countGroupsLed("p")).toBe(0);
  });
});

describe("the separate limit of group MEMBERSHIPS (same live-group rule since Phase 2, 20261030140000_membership_limit_guard.sql)", () => {
  it("counts every active membership row of a live group; a dissolved group no longer counts", async () => {
    for (const s of ["active", "forming", "dissolved"]) groupLedBy("p", s, "active", "member");
    expect(await countActiveMemberships("p")).toBe(2);                              // was 3 before Phase 2: the dissolved group is now excluded
  });

  it("is still enforced at its own maximum, independently of leadership", async () => {
    for (let i = 0; i < GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER; i++) groupLedBy("p", "active", "active", "member");
    expect((await checkMembershipCap("p")).ok).toBe(false);
    expect((await checkLeadershipCap("p")).ok).toBe(true);                          // member rows are not leadership
  });
});

describe("reactivation cannot bypass the limit (the helper)", () => {
  it("a dissolved group whose leader already leads the maximum elsewhere cannot come back", async () => {
    const dissolved = groupLedBy("p", "dissolved");
    for (let i = 0; i < CAP; i++) groupLedBy("p");
    const r = await checkGroupReactivationCap(dissolved);
    expect(r.ok).toBe(false);
  });

  it("is allowed when the leader has room, and for a group with no active leader", async () => {
    const dissolved = groupLedBy("p", "dissolved");
    for (let i = 0; i < CAP - 1; i++) groupLedBy("p");
    expect((await checkGroupReactivationCap(dissolved)).ok).toBe(true);
    const leaderless = `g${++n}`; T("groups").push({ id: leaderless, status: "dissolved" });
    expect((await checkGroupReactivationCap(leaderless)).ok).toBe(true);
  });
});

// The admin route that used to revive a dissolved group (/unfreeze) now answers 501 and writes nothing (group-freeze-unavailable.isolated.test.ts);
// the database trigger tests cover every remaining way a dissolved group could be revived.
