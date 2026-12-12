import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// These tests exercise the Emergency Fund ENABLED payout path (97% net contributions, shortfall cover, debt). The V1 default (off) is tested in v1-emergency-fund-scope.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// Same-group renewal, end to end. ISOLATED: the REAL /groups router, the REAL rule engine, ranking, admission,
// activation, payout engine, completion check and renewal over an in-memory database and fake ledger. Stubbed:
// side-effect services and the Emergency Fund debt lookup (policy out of scope). The atomic admission function is the
// contract mirror in tests/helpers/fakeAdmission.ts (its SQL, and the group_rotations tables' migration, still need a
// test database). Proves the application's behaviour, not the database's.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 0, ruleId: "r" }) }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "acct-operating" }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/groupReputation", () => ({ computeGroupReputation: async () => ({}) }));
vi.mock("../../src/lib/groupMigration", () => ({ getOwnClaim: async () => null, confirmOwnClaim: async () => ({}), disputeOwnClaim: async () => ({}) }));
vi.mock("../../src/lib/codes", () => ({ generateUniqueCode: async () => "CODE" }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/predictions", () => ({ logPrediction: () => undefined }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getExternalOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 0, NEW_DEVICE_WINDOW_HOURS: 0 }));
vi.mock("../../src/lib/trust", () => ({
  triggerTrust: async () => undefined,
  scoreToBand: (s: number) => (s >= 0.8 ? "elder" : s >= 0.6 ? "respected" : s >= 0.4 ? "trusted" : s >= 0.2 ? "known" : "emerging"),
}));
vi.mock("../../src/lib/emergencyFundDebt", async () => {
  const { db } = await import("../helpers/fakeMoney");
  return {
    getOutstandingDebtSummary: async (userId: string) => {
      const rows = ((db as any).group_emergency_fund_debts ?? []).filter((d: any) => d.user_id === userId && d.status !== "repaid");
      return { hasOutstanding: rows.length > 0, totalOutstanding: rows.length * 100, debtCount: rows.length };
    },
    reconcileEmergencyFundDebtsForCycle: async () => undefined, getOutstandingDebtsForMemberInGroup: async () => [], voluntarilyRepayDebt: async () => ({ ok: true }),
  };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: (_q: any, _s: any, n: any) => n() }));   // the account-PIN gate has its own tests (tests/auth/pin-routes); these tests are about the money rules
vi.mock("../../src/middleware/requireRecentPin", () => ({ requireRecentPin: (_q: any, _s: any, n: any) => n() }));   // the PIN age gate has its own tests (tests/security/recent-pin and sensitive-action-guards)
vi.mock("../../src/middleware/requireTransactionAuthorisation", () => ({ requireTransactionAuthorisation: () => (_q: any, _s: any, n: any) => n() }));   // payment authorisation has its own tests; these tests are about the money rules
vi.mock("../../src/middleware/groupInvitationGate", () => ({ blockIfInvitationsDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/paidEarlyAccessGate", () => ({ blockIfPaidEarlyAccessDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/rateLimiter", () => ({ earlyAccessLimiter: (_q: any, _s: any, n: any) => n() }));

import groupRoutes from "../../src/routes/groups";
import { GROUP_LIMITS } from "../../src/config/groupSavingsConfig";
import { renewGroup } from "../../src/lib/groupRenewal";
import { runAutomaticGroupPayouts } from "../../src/lib/payoutEngine";
import { db, resetAll, faults } from "../helpers/fakeMoney";
import { installAdmitMemberAtomic } from "../helpers/fakeAdmission";

const T = (n: string): any[] => ((db as any)[n] ??= []);
let server: Server; let base: string;
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use("/groups", groupRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });

const call = (method: string, path: string, user: string, body?: unknown) =>
  fetch(`${base}/groups${path}`, { method, headers: { "content-type": "application/json", "x-user": user }, body: body === undefined ? undefined : JSON.stringify(body) });

const DAYMS = 24 * 60 * 60 * 1000;
const FIRST_ORDER = ["lead", "m1", "m2", "m3", "m4"];
const group = () => T("groups")[0];
const rotations = () => T("group_rotations").slice().sort((a, b) => a.rotation_number - b.rotation_number);

/** A group whose first rotation is genuinely complete: 5 completed cycles, 5 successful payouts, 5 members who were paid. */
function seedCompleted() {
  resetAll(); installAdmitMemberAtomic();
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "trust_engine", "group_behavior_metrics", "group_emergency_fund_debts", "group_rotations", "group_rotation_members", "group_milestones", "events", "identity_verification", "risk_profiles"]) (db as any)[t] = [];
  const started = new Date(Date.now() - 60 * DAYMS).toISOString();
  T("groups").push({ id: "g1", name: "Ajo", status: "completed", max_members: 5, current_member_count: 5, total_cycles_planned: 5, current_cycle: 5, cycle_started_at: started, contribution_frequency: "weekly", contribution_amount: 1000, total_payouts_completed: 5, migration_checkpoint_id: null });
  FIRST_ORDER.forEach((u, i) => {
    T("group_members").push({ id: `m-${u}`, group_id: "g1", user_id: u, role: u === "lead" ? "leader" : "member", status: "completed", payout_collected: true, payout_collected_at: started, payout_amount: 4850, payout_position: i + 1, position_assigned_at: started, joined_at: started, total_contributions_made: 5, total_contributions_missed: 0, consecutive_on_time: 5 });
    T("group_cycles").push({ id: `c${i + 1}`, group_id: "g1", cycle_number: i + 1, status: "completed", payout_recipient_user_id: u, payout_position: i + 1, due_date: started, grace_ends_at: started, migration_checkpoint_id: null });
    db.transactions.push({ id: `pay${i + 1}`, transaction_type: "payout", status: "success", metadata: { group_id: "g1", recipient_user_id: u }, created_at: new Date(Date.now() - (50 - i) * DAYMS).toISOString() });
    // a genuine payout is backed by the ledger: the pool debited, the recipient credited, the same total
    (db as any).ledger_entries.push({ id: `le-d${i + 1}`, transaction_id: `pay${i + 1}`, account_id: "pool-g1", entry_type: "debit", amount: 4850 }, { id: `le-c${i + 1}`, transaction_id: `pay${i + 1}`, account_id: `w-${u}`, entry_type: "credit", amount: 4850 });
    // Latest trust is the REVERSE of the first rotation's order: lead 0.3 ... m4 0.7
    T("trust_engine").push({ user_id: u, chiuba_trust_score: 0.3 + i * 0.1 });
    T("identity_verification").push({ user_id: u, selfie_verified: true });                  // the payout rule requires verified identity
  });
  db.accounts.push({ id: "pool-g1", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", account_number: "P1", balance: 1_000_000 });
  db.accounts.push({ id: "ef-g1", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", account_number: "E1", balance: 0 });
  for (const u of FIRST_ORDER) db.accounts.push({ id: `w-${u}`, owner_id: u, owner_type: "user", account_type: "user_main", account_status: "active", account_number: `W${u}`, balance: 0 });
}

beforeEach(() => {
  seedCompleted();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("renewal: the same group runs another rotation", () => {
  it("refuses to renew a rotation that is not proven complete, and changes nothing", async () => {
    db.transactions.pop();                                                                   // one payout is missing
    const r = await renewGroup({ groupId: "g1", leaderUserId: "lead" });
    expect(r).toMatchObject({ ok: false, httpStatus: 409, code: "NOT_VERIFIED_COMPLETE" });
    expect(group().status).toBe("completed");
    expect(T("group_rotations")).toHaveLength(0);
    expect(T("group_members").every(m => m.status === "completed")).toBe(true);
  });

  it("refuses a group that is not completed, and anyone but the leader", async () => {
    group().status = "active";
    expect(await renewGroup({ groupId: "g1", leaderUserId: "lead" })).toMatchObject({ ok: false, code: "NOT_COMPLETED" });
    seedCompleted();
    expect(await renewGroup({ groupId: "g1", leaderUserId: "m1" })).toMatchObject({ ok: false, httpStatus: 403 });
    expect(group().status).toBe("completed");
  });

  it("is off by default at the route", async () => {
    const res = await call("POST", "/g1/renew", "lead");
    expect(res.status).toBe(404); expect((await res.json()).code).toBe("GROUP_RENEWAL_DISABLED");
    expect(group().status).toBe("completed");
  });

  it("renews: history saved first, the group reopens as forming, members become pending invitations, the leader re-confirms; the old rotation is untouched", async () => {
    const oldCycles = JSON.stringify(T("group_cycles")); const oldTx = JSON.stringify(db.transactions);
    const r = await renewGroup({ groupId: "g1", leaderUserId: "lead" });
    expect(r).toMatchObject({ ok: true, rotationNumber: 2, startCycle: 6, invited: 4, replay: false });
    expect(group()).toMatchObject({ status: "forming", current_member_count: 1 });
    expect(rotations().map(x => [x.rotation_number, x.status, x.kind, x.start_cycle])).toEqual([[1, "completed", "initial", 1], [2, "forming", "renewal", 6]]);
    expect(T("group_rotation_members")).toHaveLength(5);                                     // the finished rotation's permanent record
    expect(T("group_rotation_members").every(m => m.credit_eligible && m.turn_verified && m.outcome === "completed")).toBe(true);
    expect(T("group_members").find(m => m.user_id === "lead")).toMatchObject({ status: "active", role: "leader" });
    for (const u of ["m1", "m2", "m3", "m4"]) expect(T("group_members").find(m => m.user_id === u)).toMatchObject({ status: "invited", payout_collected: false, payout_position: null });
    expect(JSON.stringify(T("group_cycles"))).toBe(oldCycles);                               // rotation 1 schedule not touched
    expect(JSON.stringify(db.transactions)).toBe(oldTx);                                     // no money moved
    expect(T("group_members").every(m => m.total_contributions_made === 5)).toBe(true);     // lifetime counters kept
  });

  it("an already-recorded completed rotation is not rewritten by renewal (its completion time, evidence and member rows stay exactly as first written)", async () => {
    // found on a real database: renewal re-recorded the finished rotation and overwrote completed_at
    T("group_rotations").push({ id: "rot-1", group_id: "g1", rotation_number: 1, start_cycle: 1, planned_cycles: 5, status: "completed", kind: "initial", started_at: null, completed_at: "2026-01-01T00:00:00.000Z", evidence: { original: true } });
    T("group_rotation_members").push({ id: "rm-lead", rotation_id: "rot-1", group_id: "g1", user_id: "lead", outcome: "completed", credit_eligible: true, turn_cycle: 1, turn_verified: true });
    const r = await renewGroup({ groupId: "g1", leaderUserId: "lead" });
    expect(r).toMatchObject({ ok: true, rotationNumber: 2 });
    expect(T("group_rotations").find(x => x.rotation_number === 1)).toMatchObject({ completed_at: "2026-01-01T00:00:00.000Z", evidence: { original: true }, id: "rot-1" });
    expect(T("group_rotation_members").find(x => x.id === "rm-lead")).toMatchObject({ turn_cycle: 1, turn_verified: true });
    expect(T("group_rotation_members").filter(x => x.rotation_id === "rot-1").length).toBeGreaterThanOrEqual(1);
  });

  it("a member who left during the last rotation does not keep their old payout position (the database allows one holder per position)", async () => {
    T("group_members").push({ id: "m-gone", group_id: "g1", user_id: "gone", role: "member", status: "removed", payout_position: 3, payout_collected: true });
    expect((await renewGroup({ groupId: "g1", leaderUserId: "lead" })).ok).toBe(true);
    expect(T("group_members").every(m => m.payout_position == null)).toBe(true);
  });

  it("if renewal fails, a leftover position is restored too", async () => {
    T("group_members").push({ id: "m-gone", group_id: "g1", user_id: "gone", role: "member", status: "removed", payout_position: 3, payout_collected: true });
    faults.failUpdate = { table: "group_members", nth: 2, seen: 0 };                         // clearing the leftover position fails
    const r = await renewGroup({ groupId: "g1", leaderUserId: "lead" });
    faults.failUpdate = null;
    expect(r).toMatchObject({ ok: false, code: "RENEWAL_FAILED" });
    expect(T("group_members").find(m => m.id === "m-gone").payout_position).toBe(3);
    expect(group().status).toBe("completed");
  });

  it("a repeat or simultaneous renewal does not create a second rotation", async () => {
    const [a, b] = await Promise.all([renewGroup({ groupId: "g1", leaderUserId: "lead" }), renewGroup({ groupId: "g1", leaderUserId: "lead" })]);
    expect([a, b].filter(x => x.ok && !x.replay)).toHaveLength(1);
    expect(rotations().map(x => x.rotation_number)).toEqual([1, 2]);
    expect(await renewGroup({ groupId: "g1", leaderUserId: "lead" })).toMatchObject({ ok: true, replay: true });
    expect(rotations()).toHaveLength(2);
    expect(T("group_rotation_members")).toHaveLength(5);
  });

  it("a failure part-way undoes everything: the group is completed again with every member exactly as before, and a retry works", async () => {
    const before = JSON.stringify([group(), T("group_members")]);
    faults.failUpdate = { table: "group_members", nth: 1, seen: 0 };                         // resetting the members fails
    const r = await renewGroup({ groupId: "g1", leaderUserId: "lead" });
    faults.failUpdate = null;
    expect(r).toMatchObject({ ok: false, code: "RENEWAL_FAILED" });
    expect(rotations().map(x => x.rotation_number)).toEqual([1]);                            // no rotation 2
    expect(JSON.stringify([group(), T("group_members")])).toBe(before);
    expect((await renewGroup({ groupId: "g1", leaderUserId: "lead" })).ok).toBe(true);
  });

  it("a leader who cannot be admitted (already at the membership limit elsewhere) cannot renew, and nothing changes", async () => {
    for (let i = 0; i < GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER; i++) {
      T("groups").push({ id: `o${i}`, status: "forming", max_members: 5, current_member_count: 1 });
      T("group_members").push({ id: `om${i}`, group_id: `o${i}`, user_id: "lead", role: "member", status: "active" });
    }
    expect(await renewGroup({ groupId: "g1", leaderUserId: "lead" })).toMatchObject({ ok: false, code: "RULE_BLOCKED" });
    expect(group().status).toBe("completed");
    expect(rotations()).toHaveLength(0);
  });

  it("the whole journey: renew, members confirm, settings change, activate on the LATEST trust data, run the second rotation to a verified completion", async () => {
    expect((await renewGroup({ groupId: "g1", leaderUserId: "lead" })).ok).toBe(true);

    // Each member confirms by accepting their pending invitation (ordinary admission rules).
    for (const u of ["m1", "m2", "m3", "m4"]) expect((await call("POST", `/invites/m-${u}/accept`, u)).status).toBe(200);
    expect(group().current_member_count).toBe(5);

    // Settings may change between rotations, while the group is forming.
    expect((await call("PATCH", "/g1", "lead", { contribution_amount: 2000 })).status).toBe(200);
    expect(group().contribution_amount).toBe(2000);

    const oldCycles = JSON.stringify(T("group_cycles").filter(c => c.cycle_number <= 5));
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(200);

    // Rotation 2 continues the numbering and ranks on the latest trust: m4 (0.7) first ... lead (0.3) last.
    const second = T("group_cycles").filter(c => c.cycle_number > 5).sort((a, b) => a.cycle_number - b.cycle_number);
    expect(second.map(c => c.cycle_number)).toEqual([6, 7, 8, 9, 10]);
    expect(second.map(c => c.payout_recipient_user_id)).toEqual(["m4", "m3", "m2", "m1", "lead"]);
    expect(second.map(c => c.payout_recipient_user_id)).not.toEqual(FIRST_ORDER);           // not the first rotation's order
    expect(second.map(c => c.payout_position)).toEqual([1, 2, 3, 4, 5]);
    expect(JSON.stringify(T("group_cycles").filter(c => c.cycle_number <= 5))).toBe(oldCycles);   // rotation 1 untouched
    expect(group()).toMatchObject({ status: "active", current_cycle: 6 });
    expect(T("group_cycle_contributions").filter(c => c.cycle_number === 6)).toHaveLength(5);
    expect(rotations().map(x => [x.rotation_number, x.status])).toEqual([[1, "completed"], [2, "active"]]);

    // Run the second rotation's five payouts. The completion check looks only at THIS rotation's evidence, so the
    // first rotation's payouts can neither satisfy nor confuse it.
    for (const c of second) { c.due_date = new Date(Date.now() - 20 * DAYMS).toISOString(); c.grace_ends_at = new Date(Date.now() - 10 * DAYMS).toISOString(); }
    group().cycle_started_at = new Date(Date.now() - 30 * DAYMS).toISOString();
    db.accounts.find(a => a.id === "pool-g1")!.balance = 5_000_000;
    for (let i = 0; i < 5; i++) await runAutomaticGroupPayouts({ groupIds: ["g1"] });
    expect(group().status).toBe("completed");
    expect(db.transactions.filter(t => t.transaction_type === "payout" && t.status === "success" && !String(t.id).startsWith("pay"))).toHaveLength(5);
    const rot2 = rotations()[1];
    expect(rot2).toMatchObject({ rotation_number: 2, status: "completed", kind: "renewal" });
    expect(T("group_rotation_members").filter(m => m.rotation_id === rot2.id)).toHaveLength(5);
  });

  it("a failed activation of the renewed rotation rolls back only the new rotation and leaves the earlier one intact", async () => {
    await renewGroup({ groupId: "g1", leaderUserId: "lead" });
    for (const u of ["m1", "m2", "m3", "m4"]) await call("POST", `/invites/m-${u}/accept`, u);
    const oldCycles = JSON.stringify(T("group_cycles"));
    const { fakeSupabase } = await import("../helpers/fakeMoney");
    const realFrom = fakeSupabase.from;
    const spy = vi.spyOn(fakeSupabase, "from").mockImplementation(((table: string) => {
      const b = realFrom(table);
      if (table === "group_cycle_contributions") b.upsert = () => ({ then: (res: any) => Promise.resolve({ data: null, error: { message: "boom" } }).then(res) });
      return b;
    }) as any);
    const res = await call("POST", "/g1/activate", "lead");
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(group()).toMatchObject({ status: "forming", current_cycle: 5 });                  // back to where it was
    expect(JSON.stringify(T("group_cycles"))).toBe(oldCycles);                               // rotation 1's cycles still all there, nothing of rotation 2
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(200);                   // and a retry works
  });
});
