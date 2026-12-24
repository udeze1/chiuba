import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3 / Phase 6 (M-F01…F14, M-G01…G09; F-14…F-18, F-48, F-54): a real 30-day Group Behaviour window, Reputation preserved and reconnected, Health composition reports
// unknowns without changing the score, and a collective obligation view kept apart from individuals. ISOLATED: fake database; nothing is live verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined }));
import { runGroupBehaviorPipeline } from "../../src/lib/groupBehavior";
import { computeGroupReputation } from "../../src/lib/groupReputation";
import { getGroupComposition, triggerGroupHealth } from "../../src/lib/groupHealth";
import { computeCollectiveObligationHealth } from "../../src/lib/groupHealthEvidence";
import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
let seq = 0;
const ev = (o: any) => T("group_obligation_events").push({ seq: ++seq, group_id: "g1", cycle_number: 1, member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(70), grace_ends_at: ago(67), payment_at_ledger: null, recovers_seq: null, detail: {}, occurred_at: ago(1), ...o });
beforeEach(() => {
  seq = 0; resetAll();
  for (const t of ["groups", "group_members", "group_behavior_metrics", "trust_engine", "group_emergency_fund_debts", "group_rotation_members", "group_obligation_events", "group_obligation_exemptions", "group_cycle_contributions", "group_cycles", "group_health_snapshots"]) (db as any)[t] = [];
});

describe("Group Behaviour: the 30-day row is a real 30-day window (F-15)", () => {
  const seed = () => {
    T("accounts").push({ id: "a", owner_id: "u1", owner_type: "user", account_status: "active" });
    T("groups").push({ id: "g1", created_by: "x", max_members: 10, payout_order_type: "automatic", contribution_frequency: "weekly", status: "active", current_cycle: 40, migration_checkpoint_id: null });
    T("group_members").push({ id: "m1", group_id: "g1", user_id: "u1", role: "member", status: "active", total_contributions_made: 20, total_contributions_missed: 12, consecutive_on_time: 4, payout_position: 6, payout_collected: false, joined_at: ago(400), left_at: null, removed_at: null });
  };
  const rows = () => ({ d30: T("group_behavior_metrics").find(r => r.window_type === "30_day"), life: T("group_behavior_metrics").find(r => r.window_type === "lifetime") });
  it("misses older than 30 days stay in lifetime but NOT in the 30-day row; recent payments count", async () => {
    seed();
    ev({ obligation_id: "old1", event_type: "missed", from_status: "pending", to_status: "missed", occurred_at: ago(60) });
    ev({ obligation_id: "old2", event_type: "missed", from_status: "pending", to_status: "missed", occurred_at: ago(45) });
    ev({ obligation_id: "new1", event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(5), occurred_at: ago(5) });
    ev({ obligation_id: "base", event_type: "baseline", provenance: "baseline", to_status: "paid_on_time", occurred_at: ago(2) });   // an installation snapshot has no real event time: ignored
    await runGroupBehaviorPipeline();
    const { d30, life } = rows();
    expect(d30).toMatchObject({ contributions_made: 1, contributions_missed: 0 });
    expect(life).toMatchObject({ contributions_made: 20, contributions_missed: 12 });
  });
  it("a recent miss is a 30-day miss", async () => {
    seed(); ev({ obligation_id: "r", event_type: "missed", from_status: "pending", to_status: "missed", occurred_at: ago(3) });
    await runGroupBehaviorPipeline(); expect(rows().d30).toMatchObject({ contributions_made: 0, contributions_missed: 1 });
  });
  it("when the evidence log cannot be read, the previous behaviour (counters) is kept rather than inventing zeros", async () => {
    seed();
    const real = fakeSupabase.from;
    (fakeSupabase as any).from = (t: string) => { if (t !== "group_obligation_events") return real(t); const r: any = Promise.resolve({ data: null, error: { message: 'relation "group_obligation_events" does not exist' } }); r.eq = () => r; return { select: () => ({ order: () => ({ range: () => r }) }) }; };
    try { await runGroupBehaviorPipeline(); } finally { (fakeSupabase as any).from = real; }
    expect(rows().d30).toMatchObject({ contributions_made: 20, contributions_missed: 12 });
  });
});

describe("Group Reputation is preserved and reconnected (F-48)", () => {
  it("every existing field is unchanged; the new fields add the original defaults, an honest name and the evidence-derived view", async () => {
    T("group_members").push({ id: "m1", group_id: "g1", user_id: "u1", consecutive_on_time: 1 });
    T("group_cycles").push({ group_id: "g1", cycle_number: 1, status: "completed", due_date: ago(30) }, { group_id: "g1", cycle_number: 2, status: "completed", due_date: ago(20) }, { group_id: "g1", cycle_number: 3, status: "collecting", due_date: ago(10) }, { group_id: "g1", cycle_number: 4, status: "collecting", due_date: ago(1) });
    for (const [c, status] of [[1, "paid_on_time"], [2, "recovered"], [3, "missed"], [4, "paid_on_time"]] as const) T("group_cycle_contributions").push({ group_id: "g1", member_id: "m1", cycle_number: c, status, paid_at: ago(1) });
    ev({ obligation_id: "c1", cycle_number: 1, event_type: "opened", to_status: "pending" }); ev({ obligation_id: "c1", cycle_number: 1, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(30) });
    const r = await computeGroupReputation("g1", "u1");
    expect(r).toMatchObject({ contributionsCompleted: 3, recoveredContributions: 1, missedContributions: 1, participation: 0.75, memberId: "m1" });
    expect(r!.originalDefaults).toBe(2);                              // the recovered one is still an original default
    expect(r!.paymentCompletionRate).toBe(r!.participation);
    expect(r!.obligationEvidence).toMatchObject({ totalObligations: 1, groupId: "g1" });
  });
  it("returns null for a non-member, as before", async () => { expect(await computeGroupReputation("g1", "nobody")).toBeNull(); });
});

describe("Group Health: unknown members are reported; the score is unchanged (class D, shadow)", () => {
  it("the composition says how many members are unknown, and the health score equals the unchanged formula", async () => {
    T("groups").push({ id: "gh", name: "gh", current_cycle: 6, total_cycles_planned: 6, total_contributions_made: 30, total_contributions_missed: 0, total_defaults: 0, total_payouts_completed: 6, current_member_count: 2, group_health_score: null, ef_risk_band: "safe", rotation_number: 1 });
    T("group_members").push({ id: "a", group_id: "gh", user_id: "known", status: "active", trust_score_at_join: null }, { id: "b", group_id: "gh", user_id: "unknown", status: "active", trust_score_at_join: null });
    T("trust_engine").push({ user_id: "known", chiuba_trust_score: 0.7 });
    const comp = await getGroupComposition("gh");
    expect(comp).toMatchObject({ lowCount: 1, highCount: 1, unknownCount: 1, total: 2 });
    await triggerGroupHealth("gh"); await new Promise(r => setTimeout(r, 600));
    // performance 0.35+0.35+0.20+0.05 = 0.95; composition (1.0 + 0.2)/2 = 0.6; round(100 * (0.6*0.95 + 0.4*0.6)) = 81
    expect(T("groups").find(g => g.id === "gh").group_health_score).toBe(81);
  });
});

describe("collective obligation health, apart from individuals (M-G01, G02, G05, G07, G08)", () => {
  it("separates active from removed members, keeps the history, and reports retention/churn with denominators", async () => {
    T("groups").push({ id: "g1", contribution_amount: 2000 });
    T("group_members").push({ group_id: "g1", user_id: "u1", status: "active" }, { group_id: "g1", user_id: "u2", status: "active" }, { group_id: "g1", user_id: "u3", status: "removed" });
    for (const [u, o] of [["u1", "a"], ["u1", "b"], ["u2", "c"], ["u2", "d"], ["u3", "e"], ["u3", "f"], ["u3", "g"]] as const) {
      ev({ obligation_id: o, user_id: u, member_id: "m" + u, cycle_number: seq + 1, event_type: "opened", to_status: "pending" });
      if (u === "u3") ev({ obligation_id: o, user_id: u, member_id: "m" + u, cycle_number: seq, event_type: "missed", from_status: "pending", to_status: "missed" });
      else ev({ obligation_id: o, user_id: u, member_id: "m" + u, cycle_number: seq, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(1) , due_at: ago(1), grace_ends_at: ago(-2) });
    }
    const h = await computeCollectiveObligationHealth("g1");
    expect(h.collective.totalObligations).toBe(7);
    expect(h.activeMembers.counts.missedUnrecovered).toBe(0); expect(h.removedMembers.counts.missedUnrecovered).toBe(3);   // the removed member's misses do not depress the active group, and are not erased
    expect(h.removedMembers.exposure).toMatchObject({ hardDefaults: 3, obligationAmountOutstanding: 6000 });
    expect(h.membership).toMatchObject({ everMembers: 3, active: 2, removed: 1, retentionRate: 0.6667, churnRate: 0.3333 });
  });
  it("retention and churn are unknown for tiny groups", async () => {
    T("group_members").push({ group_id: "g2", user_id: "u1", status: "active" });
    const h = await computeCollectiveObligationHealth("g2");
    expect(h.membership).toMatchObject({ retentionRate: null, churnRate: null }); expect(h.collective.sufficient).toBe(false);
  });
});
