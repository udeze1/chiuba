import { describe, it, expect, vi, beforeEach } from "vitest";

// Leader removal vs the leadership limit. ISOLATED: the REAL, integrated removeDefaultingMember (src/lib/groupMembership.ts), collaborators
// mocked, the succession RPC replaced by a recorder. The successor must be a member who is ALLOWED to lead (enforceRules
// "group_lead_transfer": no Emergency Fund debt, not at the leadership limit); if nobody is, the group is left leaderless and the removal
// still proceeds (the documented fallback). Before this, the top-ranked member took over unchecked, and the database leadership-limit guard
// (supabase/migrations/20261028150000_leadership_cap_guard.sql) would have made a capped successor fail the whole removal every time.

const state = vi.hoisted(() => ({ ranked: [] as any[], blocked: new Set<string>(), rpcArgs: [] as any[], enforceCalls: [] as any[] }));

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: () => "x" }) }));
vi.mock("../../src/lib/predictions", () => ({ resolveLatestPredictionForEntity: async () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({
  rankPayoutOrder: async () => state.ranked,
  enforceRules: async (userId: string, action: string) => { state.enforceCalls.push({ userId, action }); return { allowed: !state.blocked.has(userId), reason: "limit" }; },
}));

import { removeDefaultingMember as remove } from "../../src/lib/groupMembership";
import { db, resetAll, rpcHandlers } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const G = "g1";

function seed() {
  resetAll();
  for (const t of ["groups", "group_members"]) (db as any)[t] = [];
  state.rpcArgs = []; state.enforceCalls = []; state.blocked = new Set();
  T("groups").push({ id: G, name: "Ajo", current_member_count: 4, total_defaults: 0 });
  T("group_members").push({ id: "mL", group_id: G, user_id: "uL", role: "leader", status: "active" });
  for (const i of [1, 2, 3]) T("group_members").push({ id: `m${i}`, group_id: G, user_id: `u${i}`, role: "member", status: "active" });
  state.ranked = [{ memberId: "m1", userId: "u1" }, { memberId: "m2", userId: "u2" }, { memberId: "m3", userId: "u3" }, { memberId: "mL", userId: "uL" }];
  rpcHandlers.remove_leader_with_succession_atomic = (a: any) => { state.rpcArgs.push(a); return { data: "ok", error: null }; };
}
const successorOf = () => state.rpcArgs[0]?.p_successor_member_id;

beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("removing a defaulting leader: who becomes the successor", () => {
  it("a top-ranked member already at the leadership limit is NOT chosen (previously chosen with no check)", async () => {
    seed(); state.blocked.add("u1");
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(successorOf()).not.toBe("m1");
    expect(state.enforceCalls[0]).toEqual({ userId: "u1", action: "group_lead_transfer" });
  });

  it("skips a top-ranked member who may not lead and takes the next eligible one", async () => {
    seed(); state.blocked.add("u1");
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(successorOf()).toBe("m2");
    expect(state.enforceCalls.map(c => c.userId)).toEqual(["u1", "u2"]);
    expect(state.enforceCalls.every(c => c.action === "group_lead_transfer")).toBe(true);
  });

  it("nobody eligible: the removal still proceeds and the group is left leaderless (no successor passed)", async () => {
    seed(); for (const u of ["u1", "u2", "u3"]) state.blocked.add(u);
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(state.rpcArgs.length).toBe(1);
    expect(successorOf()).toBeNull();
  });

  it("never picks the leader being removed, even if ranked first", async () => {
    seed(); state.ranked = [{ memberId: "mL", userId: "uL" }, { memberId: "m1", userId: "u1" }];
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(successorOf()).toBe("m1");
    expect(state.enforceCalls.map(c => c.userId)).toEqual(["u1"]);
  });

  it("when everyone is eligible the top-ranked member takes over and the RPC receives exactly the original arguments", async () => {
    seed(); await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(state.rpcArgs[0]).toEqual({ p_group_id: G, p_removed_member_id: "mL", p_successor_member_id: "m1", p_removal_reason: "defaults" });
  });

  it("removing an ordinary member never consults eligibility or the succession RPC", async () => {
    seed(); await remove({ groupId: G, memberId: "m2", reason: "defaults" });
    expect(state.enforceCalls.length).toBe(0);
    expect(state.rpcArgs.length).toBe(0);
  });
});
