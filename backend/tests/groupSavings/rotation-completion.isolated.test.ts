import { describe, it, expect, vi, beforeEach } from "vitest";

// These tests exercise the Emergency Fund ENABLED payout path (97% net contributions, shortfall cover, debt). The V1 default (off) is tested in v1-emergency-fund-scope.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// Rotation completion. ISOLATED: the pure completion rule, and the REAL payout engine driven through a whole
// rotation over the in-memory database and fake ledger. Proves a rotation completes only when every turn is shown to
// have been paid, never because the last cycle number was reached; that an incomplete rotation stays active and
// credits nothing; that a migrated group's partly-unverifiable initial rotation earns no completion credit; and that
// completion is issued exactly once. Code-path evidence only; the live scheduler is not exercised.

const emitted = vi.hoisted(() => ({ events: [] as { eventType: string; aggregateId: string }[] }));

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string; aggregateId: string }) => { emitted.events.push(e); return { id: `evt-${emitted.events.length}` }; } }));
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

import { evaluateRotationCompletion, type CompletionFacts } from "../../src/lib/rotationCompletion";
import { runAutomaticGroupPayouts, finalizeRotationIfComplete } from "../../src/lib/payoutEngine";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const DAY = 24 * 60 * 60 * 1000;

// ── 1. The rule (pure) ──────────────────────────────────────────────────────────────────────────────────────────────
function good(over: Partial<CompletionFacts> = {}): CompletionFacts {
  const users = ["a", "b", "c"];
  return {
    startCycle: 1, plannedCycles: 3,
    cycles: users.map((u, i) => ({ cycleNumber: i + 1, status: "completed", attested: false, recipientUserId: u })),
    payouts: users.map((u, i) => ({ transactionId: `t${i}`, recipientUserId: u })),
    members: users.map(u => ({ userId: u, payoutCollected: true })),
    ...over,
  };
}
const problemsOf = (f: CompletionFacts) => { const v = evaluateRotationCompletion(f); return v.complete ? [] : v.problems; };

describe("1. the completion rule", () => {
  it("is complete when every cycle is done, every Chiuba cycle has one successful payout, and every member has had their turn", () => {
    const v = evaluateRotationCompletion(good());
    expect(v.complete).toBe(true);
    if (v.complete) {
      expect(v.evidence.verifiedTurns.map(t => t.recipientUserId)).toEqual(["a", "b", "c"]);
      expect(v.evidence.attestedTurns).toEqual([]);
    }
  });

  it.each([
    ["a cycle row is missing", good({ cycles: good().cycles.slice(0, 2) }), /Cycle 3 is missing/],
    ["a cycle is not completed", good({ cycles: good().cycles.map((c, i) => (i === 2 ? { ...c, status: "collecting" } : c)) }), /Cycle 3 is not completed/],
    ["a cycle has no recipient", good({ cycles: good().cycles.map((c, i) => (i === 1 ? { ...c, recipientUserId: null } : c)) }), /Cycle 2 has no recipient/],
    ["a payout is missing for a cycle that ran", good({ payouts: good().payouts.slice(0, 2) }), /no successful payout|successful payout\(s\)/],
    ["a member was paid twice", good({ payouts: [...good().payouts, { transactionId: "dup", recipientUserId: "a" }] }), /paid 2 times/],
    ["a member never received their payout", good({ members: good().members.map((m, i) => (i === 2 ? { ...m, payoutCollected: false } : m)) }), /not marked as having received/],
    ["an active member has no turn at all (a late joiner)", good({ members: [...good().members, { userId: "late", payoutCollected: false }] }), /no recorded turn/],
    ["one member holds two turns", good({ cycles: good().cycles.map((c, i) => (i === 2 ? { ...c, recipientUserId: "a" } : c)) }), /more than one turn/],
  ])("is NOT complete: %s", (_n, facts, expected) => {
    const p = problemsOf(facts);
    expect(p.length).toBeGreaterThan(0);
    expect(p.join(" | ")).toMatch(expected);
  });

  it("counting cycles is not enough: a counter past the last cycle with no payout evidence is not complete", () => {
    expect(evaluateRotationCompletion(good({ payouts: [], members: good().members.map(m => ({ ...m, payoutCollected: false })) })).complete).toBe(false);
  });

  it("a migrated initial rotation: attested earlier turns count as attested, never as verified, and need no Chiuba payout", () => {
    const f: CompletionFacts = {
      startCycle: 1, plannedCycles: 3,
      cycles: [
        { cycleNumber: 1, status: "completed", attested: true, recipientUserId: "a" },
        { cycleNumber: 2, status: "completed", attested: false, recipientUserId: "b" },
        { cycleNumber: 3, status: "completed", attested: false, recipientUserId: "c" },
      ],
      payouts: [{ transactionId: "t1", recipientUserId: "b" }, { transactionId: "t2", recipientUserId: "c" }],
      members: [{ userId: "a", payoutCollected: true }, { userId: "b", payoutCollected: true }, { userId: "c", payoutCollected: true }],
    };
    const v = evaluateRotationCompletion(f);
    expect(v.complete).toBe(true);
    if (v.complete) {
      expect(v.evidence.attestedTurns).toEqual([{ cycleNumber: 1, recipientUserId: "a" }]);
      expect(v.evidence.verifiedTurns.map(t => t.recipientUserId)).toEqual(["b", "c"]);
    }
  });

  it("a later rotation is judged only on its own cycles (cycle numbers continue)", () => {
    const f = good({ startCycle: 4, cycles: [4, 5, 6].map((n, i) => ({ cycleNumber: n, status: "completed", attested: false, recipientUserId: ["a", "b", "c"][i] })) });
    f.cycles.push({ cycleNumber: 1, status: "pending", attested: false, recipientUserId: "z" });     // an old row outside the window is ignored
    expect(evaluateRotationCompletion(f).complete).toBe(true);
  });
});

// ── 2. The engine, through a whole rotation ────────────────────────────────────────────────────────────────────────────
function seed(opts: { migrated?: boolean; extraActiveMember?: boolean; skipPayoutFlag?: string } = {}) {
  resetAll(); emitted.events.length = 0;
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "group_milestones", "group_rotations", "group_rotation_members", "events"]) (db as any)[t] = [];
  const users = opts.migrated ? ["h1", "h2", "a", "b", "c"] : ["a", "b", "c"];
  db.accounts.push({ id: "pool-g1", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", account_number: "P1", balance: 1_000_000 });
  db.accounts.push({ id: "ef-g1", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", account_number: "E1", balance: 0 });
  for (const u of [...users, "late"]) db.accounts.push({ id: `w-${u}`, owner_id: u, owner_type: "user", account_type: "user_main", account_status: "active", account_number: `W${u}`, balance: 0 });
  const hist = opts.migrated ? 2 : 0;
  T("groups").push({ id: "g1", name: "Ajo", status: "active", contribution_amount: 1000, current_cycle: hist + 1, current_member_count: users.length, total_cycles_planned: users.length, total_payouts_completed: 0, migration_checkpoint_id: opts.migrated ? "cp1" : null, cycle_started_at: new Date(Date.now() - 100 * DAY).toISOString() });
  users.forEach((u, i) => T("group_members").push({
    id: `m-${u}`, group_id: "g1", user_id: u, status: "active", role: "member",
    payout_collected: i < hist, total_contributions_made: 0, total_contributions_missed: 0, consecutive_on_time: 0,
    joined_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
  }));
  if (opts.extraActiveMember) T("group_members").push({ id: "m-late", group_id: "g1", user_id: "late", status: "active", role: "member", payout_collected: false, total_contributions_made: 0, total_contributions_missed: 0, consecutive_on_time: 0, joined_at: new Date().toISOString() });
  users.forEach((u, i) => {
    const due = new Date(Date.now() + (i - 40) * DAY);
    T("group_cycles").push({
      id: `c${i + 1}`, group_id: "g1", cycle_number: i + 1, due_date: due.toISOString(), grace_ends_at: new Date(due.getTime() + 3 * DAY).toISOString(),
      payout_recipient_user_id: u, payout_position: i + 1, status: i < hist ? "completed" : i === hist ? "collecting" : "pending",
      migration_checkpoint_id: i < hist ? "cp1" : null,
    });
  });
  return users;
}
const group = () => T("groups")[0];
const eventsOf = (type: string) => emitted.events.filter(e => e.eventType === type);
const runAll = async (n: number) => { for (let i = 0; i < n; i++) await runAutomaticGroupPayouts({ groupIds: ["g1"] }); };
const payouts = () => db.transactions.filter(t => t.transaction_type === "payout" && t.status === "success");

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("2. the engine completes a rotation only on evidence", () => {
  it("a normal rotation: nothing is completed until the last turn is paid, then it completes once, credited", async () => {
    seed();
    await runAll(2);
    expect(group().status).toBe("active");
    expect(eventsOf("group_cycle_completed")).toHaveLength(0);
    await runAll(1);
    expect(payouts()).toHaveLength(3);
    expect(group().status).toBe("completed");
    expect(T("group_members").every(m => m.status === "completed")).toBe(true);
    expect(eventsOf("group_cycle_completed")).toHaveLength(3);
    expect(T("group_milestones").filter(m => m.milestone_type === "group_completed")).toHaveLength(3);
    const rot = T("group_rotations")[0];
    expect(rot).toMatchObject({ rotation_number: 1, status: "completed", kind: "initial", planned_cycles: 3 });
    expect(rot.evidence.verifiedTurns).toHaveLength(3);
    expect(T("group_rotation_members")).toHaveLength(3);
    expect(T("group_rotation_members").every(m => m.credit_eligible === true && m.turn_verified === true)).toBe(true);
  });

  it("the counter alone does not complete it: an active member who never got a turn blocks completion, and nothing is credited", async () => {
    seed({ extraActiveMember: true });
    await runAll(3);
    expect(payouts()).toHaveLength(3);                                    // all scheduled turns were paid...
    expect(group().status).toBe("active");                                // ...but the group is not complete
    expect(T("group_members").every(m => m.status === "active")).toBe(true);
    expect(eventsOf("group_cycle_completed")).toHaveLength(0);
    expect(T("group_milestones")).toHaveLength(0);
    expect(T("group_rotations")).toHaveLength(0);
  });

  it("a payout that never reached success blocks completion", async () => {
    seed();
    await runAll(3);                                                       // completes normally...
    // ...now the same scenario with one payout transaction not successful
    seed();
    await runAll(2);
    // tamper: the final payout will succeed, but an earlier recorded payout is not a success
    db.transactions.find(t => t.transaction_type === "payout")!.status = "failed";
    await runAll(1);
    expect(group().status).toBe("active");
    expect(eventsOf("group_cycle_completed")).toHaveLength(0);
  });

  it("an incomplete rotation is re-checked on each run without paying anyone again, and completes once the evidence is whole", async () => {
    seed({ extraActiveMember: true });
    await runAll(3);
    expect(group().status).toBe("active");
    const before = payouts().length;
    await runAll(2);                                                       // re-checks only
    expect(payouts()).toHaveLength(before);
    expect(group().status).toBe("active");
    // the late member leaves the rotation (removed): the evidence is now whole
    T("group_members").find(m => m.user_id === "late")!.status = "removed";
    await runAll(1);
    expect(group().status).toBe("completed");
    expect(payouts()).toHaveLength(before);                                // still no extra payout
    expect(eventsOf("group_cycle_completed")).toHaveLength(3);
  });

  it("completion is issued exactly once even if the check runs repeatedly or at the same time", async () => {
    seed();
    await runAll(3);
    expect(group().status).toBe("completed");
    const count = eventsOf("group_cycle_completed").length;
    await Promise.all([finalizeRotationIfComplete("g1", null), finalizeRotationIfComplete("g1", null)]);
    await runAll(1);
    expect(eventsOf("group_cycle_completed")).toHaveLength(count);
    expect(T("group_milestones").filter(m => m.milestone_type === "group_completed")).toHaveLength(3);
  });

  it("a migrated group's initial rotation completes, but earns no completion event, milestone or first-circle credit, and is recorded as not credit-eligible", async () => {
    seed({ migrated: true });
    await runAll(3);                                                       // the 3 Chiuba-run cycles
    expect(payouts()).toHaveLength(3);
    expect(group().status).toBe("completed");
    expect(eventsOf("group_cycle_completed")).toHaveLength(0);
    expect(eventsOf("first_savings_cycle_completed")).toHaveLength(0);
    expect(T("group_milestones")).toHaveLength(0);
    const rot = T("group_rotations")[0];
    expect(rot.kind).toBe("migrated_initial");
    expect(rot.evidence.attestedTurns.map((t: any) => t.cycleNumber)).toEqual([1, 2]);        // leader-attested, kept apart...
    expect(rot.evidence.verifiedTurns.map((t: any) => t.cycleNumber)).toEqual([3, 4, 5]);     // ...from Chiuba-verified
    expect(T("group_rotation_members").every(m => m.credit_eligible === false)).toBe(true);
    expect(T("group_rotation_members").filter(m => m.turn_verified).map(m => m.user_id).sort()).toEqual(["a", "b", "c"]);
  });
});

// ── 3. The evidence must be genuine: backed by the ledger, one per turn, and consistent ─────────────────────────────────
import { ledgerBackingProblem } from "../../src/lib/rotationEvidence";

describe("3. payout evidence must be genuine", () => {
  const e = (entry_type: string, account_id: string, amount: number) => ({ transaction_id: "t", account_id, entry_type, amount });

  it("ledgerBackingProblem: a balanced debit of the pool and credit(s) is backing; anything else is not", () => {
    expect(ledgerBackingProblem("pool", [e("debit", "pool", 100), e("credit", "w", 100)])).toBeNull();
    expect(ledgerBackingProblem("pool", [e("debit", "pool", 100), e("credit", "w", 60), e("credit", "ef", 40)])).toBeNull();   // debt deduction split
    expect(ledgerBackingProblem("pool", [])).toMatch(/no ledger entries/);
    expect(ledgerBackingProblem("pool", [e("credit", "w", 100)])).toMatch(/no debit/);
    expect(ledgerBackingProblem("pool", [e("debit", "pool", 100)])).toMatch(/no credit/);
    expect(ledgerBackingProblem("pool", [e("debit", "other", 100), e("credit", "w", 100)])).toMatch(/pool account was not debited/);
    expect(ledgerBackingProblem("pool", [e("debit", "pool", 100), e("credit", "w", 99)])).toMatch(/do not balance/);
    expect(ledgerBackingProblem("pool", [e("debit", "pool", 0), e("credit", "w", 0)])).toMatch(/zero amount/);
  });

  const firstPayout = () => db.transactions.find(t => t.transaction_type === "payout")!;
  const blocked = async (tamper: () => void) => {
    seed(); await runAll(2); tamper(); await runAll(1);
    expect(group().status).toBe("active");                      // not completed...
    expect(eventsOf("group_cycle_completed")).toHaveLength(0);  // ...nothing credited...
    expect(T("group_rotations")).toHaveLength(0);               // ...and no rotation record written
    expect(T("group_members").every(m => m.status === "active")).toBe(true);
  };

  it("a payout marked success whose ledger entries are missing does not complete the rotation", async () => {
    await blocked(() => { const id = firstPayout().id; db.ledger_entries = db.ledger_entries.filter(l => l.transaction_id !== id); });
  });
  it("a payout whose ledger entries do not balance does not complete the rotation", async () => {
    await blocked(() => { const id = firstPayout().id; const credit = db.ledger_entries.find(l => l.transaction_id === id && l.entry_type === "credit")!; credit.amount = credit.amount - 1; });
  });
  it("a payout that is still pending does not complete the rotation", async () => {
    await blocked(() => { firstPayout().status = "pending"; });
  });
  it("a reversed payout does not complete the rotation", async () => {
    await blocked(() => { firstPayout().status = "reversed"; });
  });
  it("a duplicated payout to the same member does not complete the rotation", async () => {
    await blocked(() => {
      const orig = firstPayout();
      const copy = { ...orig, id: "dup-payout", reference: "PAY-DUP", idempotency_key: "dup" };
      db.transactions.push(copy);
      for (const l of db.ledger_entries.filter(x => x.transaction_id === orig.id)) db.ledger_entries.push({ ...l, id: `${l.id}-dup`, transaction_id: "dup-payout" });
    });
  });
  it("a payout recorded to someone other than the scheduled recipient does not complete the rotation", async () => {
    await blocked(() => { firstPayout().metadata = { ...firstPayout().metadata, recipient_user_id: "stranger" }; });
  });
  it("a successful payout from a different group (other group's metadata) is not counted for this rotation", async () => {
    await blocked(() => { firstPayout().metadata = { ...firstPayout().metadata, group_id: "g-other" }; });
  });

  it("with every payout genuine, the rotation still completes exactly once (control)", async () => {
    seed(); await runAll(3);
    expect(group().status).toBe("completed");
    expect(eventsOf("group_cycle_completed")).toHaveLength(3);
  });
});
