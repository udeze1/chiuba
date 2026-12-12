import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// W58: the Emergency Fund is NOT part of V1 and is OFF by default (founder decision, 14 December 2026). These tests build pools on the 97% contribution split, so the switch is set ON here; the V1 behaviour is covered by tests/groupSavings/v1-emergency-fund-scope and contribute-route.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// Stage 2 review: the payout transaction's link to the ranking decision that fixed its slot (lib/payoutEngine.ts + decisionSnapshots.findOriginatingRankingDecision).
// ISOLATED over the in-memory database and ledger (same harness as business-state-error-handling). It proves: the link is metadata ONLY (the payout moves exactly the
// same money in the same order with the switch off and on), the ORIGINAL snapshot is never rewritten by a later slot swap or a later snapshot, a swap is visible
// (slot_matches = false), and a failed or empty lookup never affects the payout.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "ev" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }), rankPayoutOrder: async () => [] }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ reconcileEmergencyFundDebtsForCycle: async () => undefined, getOutstandingDebtsForMemberInGroup: async () => [] }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ scoreToBand: () => "trusted" }));

import { executeGroupPayout } from "../../src/lib/payoutEngine";
import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
function seed(recipient = "u1") {
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "accounts", "transactions", "ledger_entries", "decision_snapshots"]) (db as any)[t] = [];
  T("groups").push({ id: "g1", name: "Ajo", status: "active", contribution_amount: 1000, current_member_count: 3, current_cycle: 1, total_payouts_completed: 0, total_cycles_planned: 3 });
  for (const u of ["u1", "u2", "u3"]) T("group_members").push({ id: `m-${u}`, group_id: "g1", user_id: u, status: "active", payout_collected: false });
  T("group_cycles").push({ id: "cy1", group_id: "g1", cycle_number: 1, payout_recipient_user_id: recipient, status: "collecting" });
  T("group_cycle_contributions").push(...["u1", "u2", "u3"].map((u, i) => ({ id: `c${i + 1}`, group_id: "g1", cycle_number: 1, member_id: `m-${u}`, user_id: u, status: "paid_on_time", transaction_id: `t${i + 1}` })));
  T("accounts").push(
    { id: "pool", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", balance: 2910, account_number: "p" },
    { id: "ef", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", balance: 500, account_number: "e" },
    ...["u1", "u2", "u3"].map(u => ({ id: `w-${u}`, owner_id: u, owner_type: "user", account_type: "user_main", account_status: "active", balance: 0, account_number: `w${u}` })),
  );
}
const snapshot = (id: string, order: string[], at: string, over: Record<string, unknown> = {}) => T("decision_snapshots").push({
  id, group_id: "g1", decision_type: "payout_order_activation", rotation_number: 1, decided_at: at, outcome: "order_decided", outcome_detail: { order: order.map((u, i) => ({ user_id: u, position: i + 1 })) }, ...over });
const pay = (recipient = "u1") => executeGroupPayout({ groupId: "g1", recipientUserId: recipient, idempotencyKey: `p-${Math.random()}`, initiatedBy: null } as any);
const payoutTx = () => T("transactions").find(t => t.transaction_type === "payout");
const moneyState = () => JSON.stringify({ accounts: T("accounts").map(a => [a.id, a.balance]), ledger: T("ledger_entries").map(e => [e.account_id, e.entry_type, e.amount]), amount: payoutTx()?.total_amount, status: payoutTx()?.status,
  paid: T("group_members").map(m => [m.user_id, m.payout_collected, m.payout_amount]) });

beforeEach(() => { resetAll(); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterEach(() => { delete process.env.ENABLE_DECISION_SNAPSHOTS; });

describe("payout metadata link to the originating ranking decision", () => {
  it("NO FINANCIAL CHANGE: the payout moves exactly the same money, in the same ledger order, with the switch off and with it on (the link is metadata only)", async () => {
    seed(); snapshot("S1", ["u1", "u2", "u3"], "2026-11-01T10:00:00Z");
    const off: any = await pay(); const offState = moneyState(); const offMeta = payoutTx().metadata;
    seed(); snapshot("S1", ["u1", "u2", "u3"], "2026-11-01T10:00:00Z"); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    const on: any = await pay();
    expect(off.ok).toBe(true); expect(on.ok).toBe(true);
    expect(moneyState()).toBe(offState);
    expect(offMeta.ranking_decision_id).toBeUndefined();                         // switch off: no link at all
    const { ranking_decision_id, ranking_decision_scope, ranking_decision_recorded_position, ranking_decision_slot_matches, ...rest } = payoutTx().metadata;
    expect(rest).toEqual(offMeta);                                               // everything else in the metadata is identical
    expect([ranking_decision_id, ranking_decision_scope, ranking_decision_recorded_position, ranking_decision_slot_matches]).toEqual(["S1", "activation_order", 1, true]);
  });

  it("the ORIGINAL decision stays identifiable: the payout points at the activation snapshot, never at a succession ranking, and picks the latest of the rotation", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    snapshot("S-old", ["u3", "u2", "u1"], "2026-10-30T10:00:00Z");               // an earlier, superseded attempt of the same rotation
    snapshot("S1", ["u1", "u2", "u3"], "2026-11-01T10:00:00Z");
    snapshot("S-succession", ["u2", "u1", "u3"], "2026-11-02T10:00:00Z", { decision_type: "leader_succession_ranking" });
    snapshot("S-other-rotation", ["u2", "u1", "u3"], "2026-11-03T10:00:00Z", { rotation_number: 2 });
    expect((await pay() as any).ok).toBe(true);
    expect(payoutTx().metadata.ranking_decision_id).toBe("S1");
  });

  it("a slot SWAP (promotion-on-default, not snapshotted) is visible, not hidden: the link still names the original order and says the slot does not match; snapshot rows are never touched", async () => {
    seed("u2");                                                                  // cycle 1 is now u2's slot in the live schedule, although the recorded order put u1 first
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; snapshot("S1", ["u1", "u2", "u3"], "2026-11-01T10:00:00Z");
    const before = JSON.stringify(T("decision_snapshots"));
    expect((await pay("u2") as any).ok).toBe(true);
    expect(payoutTx().metadata).toMatchObject({ ranking_decision_id: "S1", ranking_decision_recorded_position: 2, ranking_decision_slot_matches: false });
    expect(JSON.stringify(T("decision_snapshots"))).toBe(before);                // the original ranking history is byte-identical
    expect(payoutTx().metadata.recipient_user_id).toBe("u2");                    // and the payout still went to the scheduled recipient, as before
  });

  it("legacy group (no snapshot) and an unreadable snapshot table: no link, and the payout is completely unaffected", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    expect((await pay() as any).ok).toBe(true); expect(payoutTx().metadata.ranking_decision_id).toBeUndefined(); const clean = moneyState();
    seed(); snapshot("S1", ["u1", "u2", "u3"], "2026-11-01T10:00:00Z");
    const real = fakeSupabase.from; (fakeSupabase as any).from = (t: string) => { if (t === "decision_snapshots") throw new Error("table missing"); return real(t); };
    try { expect((await pay() as any).ok).toBe(true); } finally { (fakeSupabase as any).from = real; }
    expect(payoutTx().metadata.ranking_decision_id).toBeUndefined(); expect(moneyState()).toBe(clean);
  });

  it("a recipient who is not in the recorded order gets a link with no position (null), not an invented one", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true"; snapshot("S1", ["u2", "u3"], "2026-11-01T10:00:00Z");
    expect((await pay() as any).ok).toBe(true);
    expect(payoutTx().metadata).toMatchObject({ ranking_decision_id: "S1", ranking_decision_recorded_position: null, ranking_decision_slot_matches: null });
  });
});
