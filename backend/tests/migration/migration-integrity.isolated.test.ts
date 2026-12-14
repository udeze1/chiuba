import { describe, it, expect, vi, beforeEach } from "vitest";

// Migration integrity, trust boundary and leader role. ISOLATED: runs the REAL activation planner, the REAL
// activateMigration / linkMember / confirmOwnClaim / resolveDispute, the REAL generateCycleSchedule / openCycle and
// the REAL group behaviour scoring over an in-memory database. Only side-effect services (events, admin audit log,
// group health, trust recompute) are stubbed; none of the rules under test are mocked.
// Code path proven here = the library functions. The HTTP routes, the database's own constraints and RPCs are not
// exercised (they need the live suite).

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/security", () => ({ logAdminAction: async () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));

import { planMigrationActivation, validateScheduleRecipients, type MigrationActivationFacts } from "../../src/lib/migrationActivationPlan";
import { partitionForTrustCredit, promotionAllowed, isMigratedInitialRotation } from "../../src/lib/migrationTrustBoundary";
import { activateMigration, checkpointBlockingReason, linkMember, confirmOwnClaim, disputeOwnClaim, resolveDispute, resolveLeader } from "../../src/lib/groupMigration";
import { triggerGroupBehavior } from "../../src/lib/groupBehavior";
import { fakeSupabase, db, resetAll } from "../helpers/fakeMoney";
import { installAdmitMemberAtomic } from "../helpers/fakeAdmission";

const T = (name: string): any[] => ((db as any)[name] ??= []);

// ── 1. The activation planner (pure) ─────────────────────────────────────────────────────────────────────────────
// 5 members, 2 cycles already completed. The leader's agreed order: u2, u1 were paid; the rest follow u4, u3, u5.
function goodFacts(over: Partial<MigrationActivationFacts> = {}): MigrationActivationFacts {
  return {
    totalMembers: 5, externalCyclesCompleted: 2, plannedCycles: 5, leaderUserId: "u3",
    claims: [
      { userId: "u2", assignedPosition: 1, paid: true, paidCycle: 1 },
      { userId: "u1", assignedPosition: 2, paid: true, paidCycle: 2 },
      { userId: "u4", assignedPosition: 3, paid: false, paidCycle: null },
      { userId: "u3", assignedPosition: 4, paid: false, paidCycle: null },
      { userId: "u5", assignedPosition: 5, paid: false, paidCycle: null },
    ],
    activeMemberUserIds: ["u1", "u2", "u3", "u4", "u5"],
    ...over,
  };
}
const problemsOf = (f: MigrationActivationFacts) => { const r = planMigrationActivation(f); return r.ok ? [] : r.problems; };

describe("1. activation planner: the leader's order is the initial rotation, and inconsistent history never activates", () => {
  it("a consistent checkpoint yields the leader's order exactly, historical turns separate from remaining turns", () => {
    const r = planMigrationActivation(goodFacts());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.firstLiveCycleNumber).toBe(3);
    expect(r.plan.historical).toEqual([{ cycleNumber: 1, userId: "u2" }, { cycleNumber: 2, userId: "u1" }]);
    expect(r.plan.live.map(l => [l.userId, l.position, l.absolutePosition])).toEqual([["u4", 1, 3], ["u3", 2, 4], ["u5", 3, 5]]);
  });

  it("claim order in the input does not matter; only the leader's positions do", () => {
    const f = goodFacts(); f.claims = [...f.claims].reverse();
    const r = planMigrationActivation(f);
    expect(r.ok && r.plan.live.map(l => l.userId)).toEqual(["u4", "u3", "u5"]);
  });

  it.each([
    ["too few members", goodFacts({ totalMembers: 4, plannedCycles: 4, claims: goodFacts().claims.slice(0, 4), activeMemberUserIds: ["u1", "u2", "u3", "u4"] }), /between 5 and 20/],
    ["fewer claims than the target", goodFacts({ claims: goodFacts().claims.slice(0, 4), activeMemberUserIds: ["u1", "u2", "u3", "u4"] }), /4 member claim\(s\) but expects 5/],
    ["planned cycles differ from the target", goodFacts({ plannedCycles: 6 }), /plans 6 cycles/],
    ["an unlinked claim", (() => { const f = goodFacts(); f.claims[4] = { ...f.claims[4], userId: null }; return f; })(), /not linked/],
    ["the same user linked twice", (() => { const f = goodFacts(); f.claims[4] = { ...f.claims[4], userId: "u1" }; return f; })(), /more than one claim/],
    ["a claimed member who is not an active member", goodFacts({ activeMemberUserIds: ["u1", "u2", "u3", "u4"] }), /not confirmed active/],
    ["an active member with no claim", goodFacts({ activeMemberUserIds: ["u1", "u2", "u3", "u4", "u5", "u9"] }), /no migration claim/],
    ["no designated leader", goodFacts({ leaderUserId: null }), /No designated leader/],
    ["a leader who is not a linked member", goodFacts({ leaderUserId: "u9" }), /not one of the linked members/],
    ["two members with the same position", (() => { const f = goodFacts(); f.claims[4] = { ...f.claims[4], assignedPosition: 4 }; return f; })(), /same payout position/],
    ["a position out of range", (() => { const f = goodFacts(); f.claims[4] = { ...f.claims[4], assignedPosition: 6 }; return f; })(), /whole number from 1 to 5/],
    ["a fractional position", (() => { const f = goodFacts(); f.claims[4] = { ...f.claims[4], assignedPosition: 4.5 }; return f; })(), /whole number/],
    ["more paid claims than completed cycles", (() => { const f = goodFacts(); f.claims[2] = { ...f.claims[2], paid: true, paidCycle: 3 }; return f; })(), /marked as already paid but 2 cycle/],
    ["fewer paid claims than completed cycles", (() => { const f = goodFacts(); f.claims[1] = { ...f.claims[1], paid: false, paidCycle: null }; return f; })(), /marked as already paid but 2 cycle/],
    ["a paid member positioned after the completed cycles", (() => { const f = goodFacts(); f.claims[0] = { ...f.claims[0], assignedPosition: 3 }; f.claims[2] = { ...f.claims[2], assignedPosition: 1 }; return f; })(), /after the 2 completed/],
    ["an unpaid member positioned inside the completed cycles", (() => { const f = goodFacts(); f.claims[0] = { ...f.claims[0], paid: false, paidCycle: null }; f.claims[2] = { ...f.claims[2], paid: true, paidCycle: 3 }; return f; })(), /inside the 2 completed/],
    ["a claimed payout cycle that disagrees with the assigned position", (() => { const f = goodFacts(); f.claims[0] = { ...f.claims[0], paidCycle: 2 }; return f; })(), /does not match their assigned position/],
    ["an unpaid member with a payout cycle recorded", (() => { const f = goodFacts(); f.claims[2] = { ...f.claims[2], paidCycle: 3 }; return f; })(), /not marked as paid has a payout cycle/],
    ["a completed rotation (nothing left to schedule)", goodFacts({ externalCyclesCompleted: 5 }), /fewer than the group size/],
  ])("refuses: %s", (_name, facts, expected) => {
    const problems = problemsOf(facts);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join(" | ")).toMatch(expected);
  });

  it("a paid member with no claimed cycle recorded is accepted when their position is inside the completed cycles", () => {
    const f = goodFacts(); f.claims[0] = { ...f.claims[0], paidCycle: null }; f.claims[1] = { ...f.claims[1], paidCycle: null };
    expect(planMigrationActivation(f).ok).toBe(true);
  });

  it("nothing completed yet: every member is scheduled in the leader's order", () => {
    const r = planMigrationActivation(goodFacts({ externalCyclesCompleted: 0, claims: goodFacts().claims.map(c => ({ ...c, paid: false, paidCycle: null })) }));
    expect(r.ok && r.plan.live.map(l => l.userId)).toEqual(["u2", "u1", "u4", "u3", "u5"]);
  });
});

describe("2. schedule recipient validation (pure)", () => {
  const members = ["a", "b", "c", "d", "e"];
  const full = members.map((u, i) => ({ cycleNumber: i + 1, userId: u as string | null }));
  it("a complete schedule is valid", () => expect(validateScheduleRecipients({ totalCycles: 5, recipients: full, memberUserIds: members })).toEqual([]));
  it("catches a missing cycle (an empty slot the payout job would silently skip)", () =>
    expect(validateScheduleRecipients({ totalCycles: 5, recipients: full.slice(0, 4), memberUserIds: members }).join()).toMatch(/Cycle 5 has no recipient/));
  it("catches a duplicate recipient", () =>
    expect(validateScheduleRecipients({ totalCycles: 5, recipients: [...full.slice(0, 4), { cycleNumber: 5, userId: "a" }], memberUserIds: members }).join()).toMatch(/more than one cycle/));
  it("catches two recipients for one cycle and an out-of-range cycle", () => {
    expect(validateScheduleRecipients({ totalCycles: 5, recipients: [...full, { cycleNumber: 3, userId: "z" }], memberUserIds: members }).join()).toMatch(/more than one recipient/);
    expect(validateScheduleRecipients({ totalCycles: 5, recipients: [...full, { cycleNumber: 9, userId: "z" }], memberUserIds: members }).join()).toMatch(/outside 1..5/);
  });
  it("catches a recipient who is not a member, and more members than cycles", () => {
    expect(validateScheduleRecipients({ totalCycles: 5, recipients: [...full.slice(0, 4), { cycleNumber: 5, userId: "x" }], memberUserIds: members }).join()).toMatch(/not a member/);
    expect(validateScheduleRecipients({ totalCycles: 5, recipients: full, memberUserIds: [...members, "f"] }).join()).toMatch(/6 member\(s\) for 5 cycle/);
  });
});

// ── 3. The trust boundary (pure) ─────────────────────────────────────────────────────────────────────────────────
describe("3. trust boundary: attested migration history earns no credit; ordinary groups are untouched", () => {
  const ms = [
    { group_id: "mig", status: "completed", payout_position: 1, payout_collected: true },
    { group_id: "mig", status: "left", payout_position: 2, payout_collected: false },
    { group_id: "org", status: "completed", payout_position: 1, payout_collected: true },
    { group_id: "org", status: "active", payout_position: null, payout_collected: false },
  ];
  const groupOf = (id: string) => (id === "mig" ? { migration_checkpoint_id: "cp" } : { migration_checkpoint_id: null });

  it("a completed membership in a migrated initial rotation earns no circle credit; leaving still counts", () => {
    const p = partitionForTrustCredit(ms, groupOf);
    expect(p.circleCredit.map(m => `${m.group_id}:${m.status}`)).toEqual(["mig:left", "org:completed", "org:active"]);
  });
  it("attested positions and paid flags from a migrated group feed nothing; ordinary ones do", () => {
    const p = partitionForTrustCredit(ms, groupOf);
    expect(p.positionEligible.map(m => m.group_id)).toEqual(["org"]);
    expect(p.payoutEligible.map(m => m.group_id)).toEqual(["org", "org"]);
  });
  it("with no migrated group every list equals the legacy rule exactly", () => {
    const ordinary = ms.filter(m => m.group_id === "org");
    const p = partitionForTrustCredit(ordinary, () => ({ migration_checkpoint_id: null }));
    expect(p.circleCredit).toEqual(ordinary);
    expect(p.positionEligible).toEqual(ordinary.filter(m => m.payout_position !== null));
    expect(p.payoutEligible).toEqual(ordinary);
  });
  it("promotion is blocked only for a migrated group", () => {
    expect(promotionAllowed({ migration_checkpoint_id: "cp" })).toBe(false);
    expect(promotionAllowed({ migration_checkpoint_id: null })).toBe(true);
    expect(promotionAllowed(undefined)).toBe(true);
    expect(isMigratedInitialRotation({ migration_checkpoint_id: "cp" })).toBe(true);
  });
});

// ── 4. Group behaviour scoring (real computation over the fake DB) ────────────────────────────────────────────────
describe("4. group behaviour: imported history cannot move the score; verified Chiuba activity still does", () => {
  beforeEach(() => { resetAll(); for (const t of ["groups", "group_members", "group_behavior_metrics", "trust_engine", "group_emergency_fund_debts"]) (db as any)[t] = []; });

  const member = (user: string, group: string, over: Record<string, unknown> = {}) => ({
    id: `m-${user}-${group}`, user_id: user, group_id: group, role: "member", status: "completed",
    total_contributions_made: 2, total_contributions_missed: 0, consecutive_on_time: 2,
    payout_position: 1, payout_collected: true, payout_collected_at: "2026-01-01T00:00:00Z",
    joined_at: "2026-01-01T00:00:00Z", left_at: null, removed_at: null, ...over,
  });
  const group = (id: string, migrated: boolean) => ({ id, created_by: "someone", max_members: 5, payout_order_type: "automatic", contribution_frequency: "weekly", status: "completed", current_cycle: 5, migration_checkpoint_id: migrated ? "cp" : null });
  const lifetime = (user: string) => T("group_behavior_metrics").find(r => r.user_id === user && r.window_type === "lifetime");

  it("a completed migrated rotation gives no completed circle, no position data and no payout continuation", async () => {
    T("groups").push(group("mig", true)); T("group_members").push(member("a", "mig"));
    await triggerGroupBehavior("a");
    expect(lifetime("a")).toMatchObject({ circles_completed: 0, groups_completed: 0, groups_with_position_data: 0, post_payout_continuation: false, groups_joined: 0 });
  });

  it("the same membership in an ordinary group does earn credit (the boundary is the only difference)", async () => {
    T("groups").push(group("org", false)); T("group_members").push(member("b", "org"));
    await triggerGroupBehavior("b");
    expect(lifetime("b")).toMatchObject({ circles_completed: 1, groups_with_position_data: 1, groups_joined: 1 });
  });

  it("verified contributions made inside the migrated group still count", async () => {
    T("groups").push(group("mig", true)); T("group_members").push(member("a", "mig"));
    await triggerGroupBehavior("a");
    expect(lifetime("a")).toMatchObject({ contributions_made: 2, contributions_missed: 0, max_consecutive_on_time: 2 });
  });

  it("two members who differ only in their leader-assigned position (early vs last) score identically", async () => {
    T("groups").push(group("mig", true));
    T("group_members").push(member("early", "mig", { status: "active", payout_position: 1, payout_collected: true }), member("late", "mig", { status: "active", payout_position: 5, payout_collected: false }));
    await triggerGroupBehavior("early"); await triggerGroupBehavior("late");
    expect(lifetime("early").group_behavior_score).toBe(lifetime("late").group_behavior_score);
    expect(lifetime("early").early_position_rate).toBeNull();
    expect(lifetime("late").early_position_rate).toBeNull();
  });

  it("in an ordinary group the position still matters exactly as before (an early slot scores differently from a late one)", async () => {
    T("groups").push(group("org", false));
    T("group_members").push(member("early", "org", { status: "active", payout_position: 1 }), member("late", "org", { status: "active", payout_position: 5 }));
    await triggerGroupBehavior("early"); await triggerGroupBehavior("late");
    expect(lifetime("early").early_position_rate).toBe(1);
    expect(lifetime("late").early_position_rate).toBe(0);
    expect(lifetime("late").group_behavior_score).toBeGreaterThan(lifetime("early").group_behavior_score);
  });

  it("a member who leaves or is removed from a migrated group still carries that real Chiuba behaviour", async () => {
    T("groups").push(group("mig", true)); T("group_members").push(member("c", "mig", { status: "removed", removed_at: "2026-02-01T00:00:00Z" }));
    await triggerGroupBehavior("c");
    expect(lifetime("c")).toMatchObject({ circles_abandoned: 1 });
  });

  it("existing earned trust and behaviour for an existing user are not touched by being migrated", async () => {
    T("trust_engine").push({ user_id: "vet", window_type: "30_day", chiuba_trust_score: 0.7 });
    T("group_behavior_metrics").push({ user_id: "vet", window_type: "lifetime", circles_completed: 3, group_behavior_score: 0.6 });
    T("groups").push(group("org-old", false), group("mig", true));
    T("group_members").push(member("vet", "org-old"), member("vet", "mig", { status: "active" }));
    await triggerGroupBehavior("vet");
    expect(lifetime("vet")).toMatchObject({ circles_completed: 1 });               // the ordinary group's real circle is kept
    expect(T("trust_engine").find(r => r.user_id === "vet").chiuba_trust_score).toBe(0.7);   // migration code never writes trust
  });
});

// ── 5. Real activation over the fake DB ──────────────────────────────────────────────────────────────────────────────
function seedMigration(opts: { statusOverride?: string } = {}) {
  resetAll();
  for (const t of ["group_migration_checkpoints", "group_migration_members", "groups", "group_members", "group_cycles", "group_cycle_contributions", "profiles", "trust_engine", "group_behavior_metrics"]) (db as any)[t] = [];
  T("group_migration_checkpoints").push({ id: "cp1", status: opts.statusOverride ?? "pending_member_confirmation", group_id: "g1", name: "Ajo", total_members: 5, external_cycle_count_completed: 2, designated_leader_user_id: "u3", contribution_amount: 5000, contribution_frequency: "weekly" });
  T("groups").push({ id: "g1", name: "Ajo", status: "forming", contribution_frequency: "weekly", total_cycles_planned: 5, current_member_count: 5, migration_checkpoint_id: "cp1" });
  const claims = [["u2", 1, true, 1], ["u1", 2, true, 2], ["u4", 3, false, null], ["u3", 4, false, null], ["u5", 5, false, null]] as const;
  for (const [u, pos, paid, cycle] of claims) {
    T("group_migration_members").push({ id: `c-${u}`, checkpoint_id: "cp1", user_id: u, phone: `080${u}`, assigned_payout_position: pos, claimed_payout_received: paid, claimed_payout_cycle: cycle, member_confirmed: true, dispute_flag: false, excluded: false });
    T("group_members").push({ id: `m-${u}`, group_id: "g1", user_id: u, role: "member", status: "active", migration_checkpoint_id: "cp1", payout_position: null, payout_collected: false });
    T("profiles").push({ user_id: u, kyc_tier: 1, kyc_status: "tier1_verified" }); T("kyc_profiles").push({ user_id: u, kyc_tier: 1, kyc_status: "tier1_verified" });
  }
}
const cycles = () => T("group_cycles").slice().sort((a, b) => a.cycle_number - b.cycle_number);
const nothingWritten = () => {
  expect(T("group_cycles")).toHaveLength(0);
  expect(T("groups")[0].status).toBe("forming");
  expect(T("group_members").every(m => m.payout_position === null)).toBe(true);
  expect(T("group_migration_checkpoints")[0].status).not.toBe("activated");
};

describe("5. activateMigration: the leader's order becomes the initial rotation, and bad history writes nothing", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

  it("activates with the leader's order, ignoring trust entirely, and makes the leader the leader", async () => {
    seedMigration();
    // u5 has by far the best trust; the leader put u5 last. Trust must not move them.
    T("trust_engine").push({ user_id: "u5", window_type: "30_day", chiuba_trust_score: 0.95 });
    T("group_behavior_metrics").push({ user_id: "u5", window_type: "lifetime", group_behavior_score: 0.9 });
    const r = await activateMigration("cp1", "admin");
    expect(r).toEqual({ ok: true, groupId: "g1" });
    expect(cycles().map(c => [c.cycle_number, c.payout_recipient_user_id, c.status])).toEqual([
      [1, "u2", "completed"], [2, "u1", "completed"], [3, "u4", "collecting"], [4, "u3", "pending"], [5, "u5", "pending"],
    ]);
    expect(cycles().map(c => c.payout_position)).toEqual([1, 2, 3, 4, 5]);
    // historical turns carry their provenance marker; live turns do not
    expect(cycles().map(c => c.migration_checkpoint_id)).toEqual(["cp1", "cp1", null, null, null]);
    const pos = Object.fromEntries(T("group_members").map(m => [m.user_id, m.payout_position]));
    expect(pos).toEqual({ u2: 1, u1: 2, u4: 3, u3: 4, u5: 5 });
    expect(T("groups")[0]).toMatchObject({ status: "active", current_cycle: 3 });
    expect(T("group_members").find(m => m.user_id === "u3").role).toBe("leader");
    expect(T("group_members").filter(m => m.role === "leader")).toHaveLength(1);
    expect(T("group_migration_checkpoints")[0].status).toBe("activated");
    expect(T("group_cycle_contributions").filter(c => c.cycle_number === 3)).toHaveLength(5);   // the first live cycle is open for everyone
  });

  it("does not fabricate anything Chiuba-verified: no contributions, transactions or ledger rows", async () => {
    seedMigration(); await activateMigration("cp1", "admin");
    expect(T("group_cycle_contributions").every(c => c.cycle_number === 3 && c.status === "pending")).toBe(true);
    expect(db.transactions).toHaveLength(0); expect(db.ledger_entries).toHaveLength(0);
    expect(T("group_members").every(m => (m.total_contributions_made ?? 0) === 0)).toBe(true);
  });

  it.each([
    ["a paid claim missing for a completed cycle", () => { T("group_migration_members").find(c => c.user_id === "u1").claimed_payout_received = false; T("group_migration_members").find(c => c.user_id === "u1").claimed_payout_cycle = null; }],
    ["two members sharing a position", () => { T("group_migration_members").find(c => c.user_id === "u5").assigned_payout_position = 4; }],
    ["a position out of range", () => { T("group_migration_members").find(c => c.user_id === "u5").assigned_payout_position = 9; }],
    ["a claimed cycle that disagrees with the position", () => { T("group_migration_members").find(c => c.user_id === "u2").claimed_payout_cycle = 2; }],
    ["planned cycles that differ from the member count", () => { T("groups")[0].total_cycles_planned = 6; }],
    ["an unconfirmed active member with no claim", () => { T("group_members").push({ id: "m-x", group_id: "g1", user_id: "ux", role: "member", status: "active", payout_position: null }); }],
    ["a leader who is not a member", () => { T("group_migration_checkpoints")[0].designated_leader_user_id = "nobody"; }],
  ])("refuses and writes nothing: %s", async (_n, corrupt) => {
    seedMigration(); corrupt();
    const r = await activateMigration("cp1", "admin");
    expect(r.ok).toBe(false);
    expect(await checkpointBlockingReason("cp1")).toMatch(/inconsistent/);
    nothingWritten();
  });

  it("cannot be activated twice, and a second attempt writes no second schedule", async () => {
    seedMigration();
    expect((await activateMigration("cp1", "admin")).ok).toBe(true);
    const before = JSON.stringify(cycles());
    const again = await activateMigration("cp1", "admin");
    expect(again.ok).toBe(false);
    expect(JSON.stringify(cycles())).toBe(before);
  });

  it("two simultaneous activations produce exactly one schedule", async () => {
    seedMigration();
    const [a, b] = await Promise.all([activateMigration("cp1", "admin"), activateMigration("cp1", "admin")]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(cycles()).toHaveLength(5);
  });

  it("a failed schedule write leaves a clean 'forming' group with no positions (nothing half-activated)", async () => {
    seedMigration();
    const realFrom = fakeSupabase.from;
    const spy = vi.spyOn(fakeSupabase, "from").mockImplementation(((table: string) => {
      if (table === "group_cycles") { const b = realFrom(table); b.insert = () => ({ then: (res: any) => Promise.resolve({ data: null, error: { message: "boom" } }).then(res) }); return b; }
      return realFrom(table);
    }) as any);
    const r = await activateMigration("cp1", "admin");
    spy.mockRestore();
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/payout schedule/);
    nothingWritten();
    expect(T("group_members").every(m => m.payout_collected === false)).toBe(true);
  });
});

// ── 6. Leader role, link, dispute and checkpoint state ─────────────────────────────────────────────────────────────────
describe("6. leader role and checkpoint state", () => {
  beforeEach(() => { installAdmitMemberAtomic(); vi.spyOn(console, "error").mockImplementation(() => undefined); });

  function seedForLinking() {
    seedMigration();
    T("group_members").length = 0;                                    // nobody linked yet
    for (const c of T("group_migration_members")) { c.user_id = null; c.member_confirmed = false; }
    T("groups")[0].current_member_count = 0;
  }

  it("the designated leader is linked as the leader; everyone else as a member", async () => {
    seedForLinking();
    for (const u of ["u1", "u2", "u3", "u4", "u5"]) expect(await linkMember("cp1", `c-${u}`, u, "admin")).toEqual({ ok: true });
    expect(Object.fromEntries(T("group_members").map(m => [m.user_id, m.role]))).toEqual({ u1: "member", u2: "member", u3: "leader", u4: "member", u5: "member" });
    expect(T("group_members").every(m => m.status === "invited")).toBe(true);     // still must confirm before being active
    expect(T("groups")[0].current_member_count).toBe(5);
  });

  it("re-designating the leader leaves exactly one leader", async () => {
    seedForLinking();
    for (const u of ["u1", "u2", "u3"]) await linkMember("cp1", `c-${u}`, u, "admin");
    T("profiles").push({ user_id: "u3", kyc_tier: 1, kyc_status: "tier1_verified" }); T("kyc_profiles").push({ user_id: "u3", kyc_tier: 1, kyc_status: "tier1_verified" });
    await resolveLeader("cp1", "u1", "admin");
    expect(T("group_members").filter(m => m.role === "leader").map(m => m.user_id)).toEqual(["u1"]);
  });

  it("a confirmed member becomes active, and confirm/dispute are refused once the checkpoint is activated or expired", async () => {
    seedForLinking(); await linkMember("cp1", "c-u1", "u1", "admin");
    expect(await confirmOwnClaim("u1", "cp1")).toEqual({ ok: true });
    expect(T("group_members").find(m => m.user_id === "u1").status).toBe("active");
    for (const status of ["activated", "expired", "rejected"]) {
      T("group_migration_checkpoints")[0].status = status;
      expect((await confirmOwnClaim("u1", "cp1")).ok).toBe(false);
      expect((await disputeOwnClaim("u1", "cp1", "wrong")).ok).toBe(false);
      expect((await resolveDispute("cp1", "c-u1", "clear", "admin")).ok).toBe(false);
    }
    expect(T("group_migration_members").find(c => c.user_id === "u1").dispute_flag).toBe(false);
  });

  it("excluding a disputed member removes them and the member count follows", async () => {
    seedForLinking(); await linkMember("cp1", "c-u1", "u1", "admin"); await linkMember("cp1", "c-u2", "u2", "admin");
    await disputeOwnClaim("u1", "cp1", "this is wrong");
    expect(await resolveDispute("cp1", "c-u1", "exclude", "admin", "removed")).toEqual({ ok: true });
    expect(T("groups")[0].current_member_count).toBe(1);
    expect(T("group_members").find(m => m.user_id === "u1").status).toBe("removed");
  });
});

// ── 7. Renewal keeps a completed circle (rotation history), exactly once ───────────────────────────────────────────────
describe("7. a completed circle survives the group renewing, is counted once, and unverified history still earns nothing", () => {
  beforeEach(() => { resetAll(); for (const t of ["groups", "group_members", "group_behavior_metrics", "trust_engine", "group_emergency_fund_debts", "group_rotation_members", "group_rotations"]) (db as any)[t] = []; });
  const lifetime = (user: string) => T("group_behavior_metrics").find(r => r.user_id === user && r.window_type === "lifetime");
  const member = (user: string, group: string, over: Record<string, unknown> = {}) => ({
    id: `m-${user}-${group}`, user_id: user, group_id: group, role: "member", status: "completed",
    total_contributions_made: 5, total_contributions_missed: 0, consecutive_on_time: 5,
    payout_position: 1, payout_collected: true, payout_collected_at: "2026-01-01T00:00:00Z", joined_at: "2026-01-01T00:00:00Z", left_at: null, removed_at: null, ...over,
  });
  const group = (id: string, over: Record<string, unknown> = {}) => ({ id, created_by: "x", max_members: 5, payout_order_type: "automatic", contribution_frequency: "weekly", status: "completed", current_cycle: 5, migration_checkpoint_id: null, ...over });
  const record = (user: string, g: string, over: Record<string, unknown> = {}) => ({ id: `r-${user}-${g}`, rotation_id: `rot-${g}`, group_id: g, user_id: user, outcome: "completed", credit_eligible: true, turn_cycle: 1, turn_verified: true, ...over });

  it("a group that completed (membership completed + its rotation record) is counted ONCE, same as before records existed", async () => {
    T("groups").push(group("g")); T("group_members").push(member("a", "g"));
    await triggerGroupBehavior("a");
    const legacy = lifetime("a");
    expect(legacy).toMatchObject({ circles_completed: 1, groups_joined: 1 });
    T("group_behavior_metrics").length = 0;
    T("group_rotation_members").push(record("a", "g"));
    await triggerGroupBehavior("a");
    expect(lifetime("a")).toMatchObject({ circles_completed: 1, groups_joined: 1, post_payout_continuation: legacy.post_payout_continuation });
    expect(lifetime("a").group_behavior_score).toBe(legacy.group_behavior_score);
  });

  it("after renewal the member is only a PENDING invitation (no active membership) but still keeps the circle they completed", async () => {
    T("groups").push(group("g", { status: "forming" })); T("group_members").push(member("a", "g", { status: "invited", payout_collected: false, payout_position: null }));
    T("group_rotation_members").push(record("a", "g"));
    await triggerGroupBehavior("a");
    expect(lifetime("a")).toMatchObject({ circles_completed: 1, groups_joined: 1, is_cold_start: false, post_payout_continuation: true });
  });

  it("once they re-confirm, the finished circle and the current one are both counted", async () => {
    T("groups").push(group("g", { status: "forming" })); T("group_members").push(member("a", "g", { status: "active", payout_collected: false, payout_position: null }));
    T("group_rotation_members").push(record("a", "g"));
    await triggerGroupBehavior("a");
    expect(lifetime("a")).toMatchObject({ circles_completed: 1, circles_active: 1, groups_joined: 2 });
  });

  it("without the record, the same renewed member would have lost their circle (the reason the record exists)", async () => {
    T("groups").push(group("g", { status: "forming" })); T("group_members").push(member("a", "g", { status: "invited", payout_collected: false, payout_position: null }));
    await triggerGroupBehavior("a");
    expect(lifetime("a")).toMatchObject({ circles_completed: 0 });
  });

  it("a migrated group's initial rotation (record not credit-eligible) earns nothing, before or after renewal", async () => {
    T("groups").push(group("mg", { migration_checkpoint_id: "cp" })); T("group_members").push(member("m", "mg"));
    T("group_rotation_members").push(record("m", "mg", { credit_eligible: false }));
    await triggerGroupBehavior("m");
    expect(lifetime("m")).toMatchObject({ circles_completed: 0, groups_joined: 0 });
    // renewed: rotation 2 of the same migrated group is run on Chiuba, so it is ordinary
    T("group_behavior_metrics").length = 0; T("groups").length = 0; T("group_members").length = 0;
    T("groups").push(group("mg", { migration_checkpoint_id: "cp", status: "completed" })); T("group_members").push(member("m", "mg", { payout_collected: true }));
    T("group_rotations").push({ id: "rot-r2", group_id: "mg", rotation_number: 2, start_cycle: 6, status: "completed", kind: "renewal" });
    T("group_rotation_members").length = 0;
    T("group_rotation_members").push(record("m", "mg", { credit_eligible: false }));
    await triggerGroupBehavior("m");
    // the completed membership belongs to rotation 2 now (Chiuba-run): it is covered by the group having a record, so only
    // eligible records count; the unverified initial rotation still contributes nothing.
    expect(lifetime("m").circles_completed).toBe(0);
  });

  it("a member with no rotation history is scored exactly as before (identity)", async () => {
    T("groups").push(group("g")); T("group_members").push(member("a", "g", { status: "active", payout_collected: false }));
    await triggerGroupBehavior("a");
    const a = JSON.stringify(lifetime("a").group_behavior_score);
    T("group_rotation_members").push(record("zzz", "other"));          // someone else's record
    T("group_behavior_metrics").length = 0;
    await triggerGroupBehavior("a");
    expect(JSON.stringify(lifetime("a").group_behavior_score)).toBe(a);
  });
});
