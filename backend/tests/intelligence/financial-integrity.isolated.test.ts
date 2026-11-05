import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Cross-consumer financial integrity: ONE ledger-backed payout and its obligations are traced through every consumer that reads the same underlying obligations, and each consumer
// must count each obligation once, keep a recovered miss, keep unknown unknown, and never turn a payout or a contribution into ordinary income or spending.
// ISOLATED (verification levels 1-2): the real code against the fake database; nothing here is local-engine, Chiuba-dev or production verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined }));
import { runGroupBehaviorPipeline } from "../../src/lib/groupBehavior";
import { loadGroupObligationEvidence } from "../../src/lib/groupObligationEvidence";
import { loadPostPayoutPerformance } from "../../src/lib/postPayoutPerformance";
import { classifyAll, loadObligationEvents, reconcileCountersWithEvidence } from "../../src/lib/obligationClassification";
import { compareLegacyCounters } from "../../src/lib/legacyCounterComparison";
import { buildUserIntelligenceView } from "../../src/lib/intelligenceEvidenceView";
import { classifyFlow } from "../../src/lib/capacity";
import { db, resetAll } from "../helpers/fakeMoney";

const SRC = path.join(__dirname, "..", "..", "src");
const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
let seq = 0;
const ev = (o: any) => T("group_obligation_events").push({ seq: ++seq, group_id: "g1", cycle_number: 1, member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(70), grace_ends_at: ago(67), payment_at_ledger: null, recovers_seq: null, detail: {}, occurred_at: ago(1), ...o });
const obligation = (id: string, cycle: number, dueAgo: number, kind: "on_time" | "missed" | "recovered") => {
  const base = { obligation_id: id, cycle_number: cycle, due_at: ago(dueAgo), grace_ends_at: ago(dueAgo - 3) };
  ev({ ...base, event_type: "opened", to_status: "pending", occurred_at: ago(dueAgo + 1) });
  if (kind === "on_time") ev({ ...base, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(dueAgo), occurred_at: ago(dueAgo) });
  else { const mseq = seq + 1; ev({ ...base, event_type: "missed", from_status: "pending", to_status: "missed", occurred_at: ago(dueAgo - 4) });
    if (kind === "recovered") ev({ ...base, event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(dueAgo - 6), recovers_seq: mseq, occurred_at: ago(dueAgo - 6) }); }
};
// six obligations for one member: two before the payout (on time, missed), four after (on time, recovered, missed, on time). The payout was 20 days ago.
const seed = (o: { memberStatus?: string } = {}) => {
  T("accounts").push({ id: "a", owner_id: "u1", owner_type: "user", account_status: "active" });
  T("groups").push({ id: "g1", created_by: "u1", max_members: 6, total_cycles_planned: 6, current_member_count: 6, payout_order_type: "automatic", contribution_frequency: "weekly", status: "active", current_cycle: 5, migration_checkpoint_id: null });
  T("group_members").push({ id: "m1", group_id: "g1", user_id: "u1", role: "leader", status: o.memberStatus ?? "active", total_contributions_made: 4, total_contributions_missed: 3, consecutive_on_time: 1, consecutive_missed_cycles: 0, payout_position: 3, payout_collected: true, payout_collected_at: ago(20), joined_at: ago(90), left_at: null, removed_at: null });
  T("transactions").push({ id: "tx1", transaction_type: "payout", status: "success", created_at: ago(20), metadata: { group_id: "g1", recipient_user_id: "u1", pool_account_id: "pool" } });
  T("ledger_entries").push({ transaction_id: "tx1", account_id: "pool", entry_type: "debit", amount: 600, created_at: ago(20) }, { transaction_id: "tx1", account_id: "w", entry_type: "credit", amount: 600, created_at: ago(20) });
  obligation("o1", 1, 40, "on_time"); obligation("o2", 2, 30, "missed"); obligation("o3", 3, 15, "on_time"); obligation("o4", 4, 12, "recovered"); obligation("o5", 5, 8, "missed"); obligation("o6", 6, 3, "on_time");
};
beforeEach(() => { seq = 0; resetAll(); for (const t of ["groups", "group_members", "group_behavior_metrics", "trust_engine", "group_emergency_fund_debts", "group_rotation_members", "group_rotations", "group_obligation_events", "group_obligation_exemptions", "group_cycle_contributions", "group_cycles", "group_health_snapshots", "events"]) (db as any)[t] = []; });

describe("each obligation has one stable identity and is counted once by every consumer", () => {
  it("the log read yields one classified obligation per obligation id, even with duplicated events, and every consumer sees the same six", async () => {
    seed(); T("group_obligation_events").push({ ...T("group_obligation_events")[1], seq: ++seq });     // a duplicated 'paid' event for o1
    const classified = classifyAll(await loadObligationEvents({ userId: "u1" }));
    expect(classified.map(c => c.obligationId).sort()).toEqual(["o1", "o2", "o3", "o4", "o5", "o6"]); expect(new Set(classified.map(c => c.obligationId)).size).toBe(6);
    const dim = await loadGroupObligationEvidence({ userId: "u1" }); expect(dim.totalObligations).toBe(6);
    const pp = await loadPostPayoutPerformance("u1"); const p = pp.payouts[0];
    expect(p.pre.due + p.post.due + p.undated.count).toBe(6);                                           // every obligation in exactly one bucket
    expect(new Set([...p.pre.obligationIds, ...p.post.obligationIds]).size).toBe(6);                    // and no obligation in two
  });
  it("the mutually exclusive classes add up to the total: an obligation is never counted in two classes", async () => {
    seed(); const c = (await loadGroupObligationEvidence({ userId: "u1" })).counts;
    const sum = c.early + c.onTime + c.lateWithinGrace + c.lateAfterGraceUndetected + c.missedUnrecovered + c.recovered + c.missedPaymentInFlight + c.pending + c.unknownTiming;
    expect(sum).toBe(6); expect(c).toMatchObject({ onTime: 3, recovered: 1, missedUnrecovered: 2 });
  });
  it("only one module reads the evidence log (single source of obligations)", () => {
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /from\("group_obligation_events"\)/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(SRC, p).split("\\").join("/")); } };
    walk(SRC); expect(hits).toEqual(["lib/obligationClassification.ts"]);
  });
});

describe("a recovery adds evidence and never erases the miss", () => {
  it("o4 is both a fulfilled obligation and an original default, counted once in the total", async () => {
    seed(); const classified = classifyAll(await loadObligationEvents({ userId: "u1" })); const o4 = classified.find(c => c.obligationId === "o4")!;
    expect(o4).toMatchObject({ cls: "recovered", originalDefault: true, personalDefault: true }); expect(o4.recoveredEventSeq).not.toBeNull(); expect(o4.missedEventSeq).not.toBeNull();
    const dim = await loadGroupObligationEvidence({ userId: "u1" }); expect(dim.rates.originalDefault).toMatchObject({ numerator: 3, denominator: 6 }); expect(dim.rates.fulfilled).toMatchObject({ numerator: 4, denominator: 6 });
    expect(T("group_obligation_events").filter(e => e.obligation_id === "o4").map(e => e.event_type)).toEqual(["opened", "missed", "recovered"]);   // the original miss event is still in the log
  });
  it("post-payout keeps the recovered miss visible and counts it as fulfilled, not outstanding", async () => {
    seed(); const p = (await loadPostPayoutPerformance("u1")).payouts[0];
    expect(p.post).toMatchObject({ due: 4, recovered: 1, missed: 1, outstanding: 1, personalDefaults: 2 });     // o4 (recovered) and o5 (missed) are both original defaults
  });
});

describe("legacy counters count an attempt twice when a miss is recovered; the evidence counts the obligation once", () => {
  it("the same six obligations: counters say 4 made + 3 missed = 7 attempts and a 4/7 success rate; the evidence says 4 fulfilled of 6", async () => {
    seed(); const classified = classifyAll(await loadObligationEvents({ userId: "u1" }));
    const r = reconcileCountersWithEvidence({ made: 4, missed: 3 }, classified); expect(r).toMatchObject({ derivedMade: 4, derivedMissedEver: 3, inAgreement: true });   // counters agree with the evidence...
    expect(4 + 3).toBeGreaterThan(classified.length);                                                          // ...but they total more attempts than there are obligations
    const dim = await loadGroupObligationEvidence({ userId: "u1" });
    expect(dim.rates.fulfilled.value).toBeCloseTo(4 / 6, 3); expect(4 / (4 + 3)).toBeCloseTo(0.5714, 3);       // a different answer to "how reliable": the legacy ratio is lower
    expect(compareLegacyCounters({ made: 4, missed: 3 }, classified).evidence.recoveredDefaults).toBe(1);
  });
  it("this is a documented characterisation of the legacy semantics (made counts payments, missed counts misses), not a change", () => {
    const gb = fs.readFileSync(path.join(SRC, "lib", "groupBehavior.ts"), "utf8");
    expect(gb).toContain("(m.total_contributions_made ?? 0) + (m.total_contributions_missed ?? 0) > 0");
  });
});

describe("a payout is not income and a contribution is not ordinary spending", () => {
  it("the member's payout credit is excluded from genuine inflow; their contribution and EF repayment debits are excluded from genuine outflow", () => {
    expect(classifyFlow("credit", { transaction_type: "payout", status: "success" })).toMatchObject({ flow: "excluded_inflow" });
    expect(classifyFlow("credit", { transaction_type: "emergency_fund_disbursement", status: "success" })).toMatchObject({ flow: "excluded_inflow" });
    expect(classifyFlow("credit", { transaction_type: "refund", status: "success" })).toMatchObject({ flow: "excluded_inflow" });
    expect(classifyFlow("debit", { transaction_type: "contribution", status: "success" })).toMatchObject({ flow: "excluded_outflow" });
    expect(classifyFlow("debit", { transaction_type: "emergency_fund_repayment", status: "success" })).toMatchObject({ flow: "excluded_outflow" });
    expect(classifyFlow("credit", { transaction_type: "deposit", status: "success" })).toMatchObject({ flow: "genuine_inflow" });       // a real deposit still counts
  });
});

describe("post-payout measures fulfilment, not membership", () => {
  it("a member whose membership reached 'completed' (the legacy flag says they followed through) but who left an obligation unpaid after the payout is shown as outstanding", async () => {
    seed({ memberStatus: "completed" }); await runGroupBehaviorPipeline();
    const row = T("group_behavior_metrics").find(r => r.window_type === "lifetime");
    expect(row.post_payout_continuation).toBe(true);                                                           // legacy: stayed to the end (membership measure)
    expect(row.inputs_snapshot.post_payout_performance.post).toMatchObject({ outstanding: 1, missed: 1 });    // evidence: an obligation after the payout is still unpaid
  });
  it("unknown payout timing stays unknown and an unverified payout never becomes evidence", async () => {
    seed(); T("ledger_entries").forEach(e => { e.created_at = null; });
    const noTime = await loadPostPayoutPerformance("u1"); expect(noTime.payouts).toEqual([]); expect(noTime.unresolved).toEqual([expect.objectContaining({ transactionId: "tx1" })]);
    T("ledger_entries").length = 0; T("ledger_entries").push({ transaction_id: "tx1", account_id: "pool", entry_type: "debit", amount: 600, created_at: ago(20) });
    const unbacked = await loadPostPayoutPerformance("u1"); expect(unbacked.payouts).toEqual([]); expect(unbacked.unverifiedPayouts).toHaveLength(1);
  });
});

describe("an approved exemption changes interpretation only, never the history", () => {
  it("the exempted miss stops being a personal default in every consumer, the original events are untouched, and the legacy comparison flags the counter", async () => {
    seed(); const before = JSON.stringify(T("group_obligation_events"));
    T("group_obligation_exemptions").push({ obligation_id: "o5", cause: "provider_failure", note: "n", recorded_at: ago(1), recorded_by: "adm" });
    const classified = classifyAll(await loadObligationEvents({ userId: "u1" }), T("group_obligation_exemptions"));
    expect(classified.find(c => c.obligationId === "o5")).toMatchObject({ originalDefault: true, personalDefault: false });
    const p = (await loadPostPayoutPerformance("u1")).payouts[0]; expect(p.post.personalDefaults).toBe(1);        // only o4 now
    expect(compareLegacyCounters({ made: 4, missed: 3 }, classified).disagreements.map(d => d.code)).toContain("exempted_miss_still_counted");
    expect(JSON.stringify(T("group_obligation_events"))).toBe(before);
  });
  it("the whole path reaches the admin view in one consistent picture", async () => {
    seed(); const v: any = await buildUserIntelligenceView("u1");
    expect(v.postPayout.live.data.payouts[0].post.due).toBe(4); expect(v.legacyCounterDecisions.data.perGroup[0].groupId).toBe("g1");
  });
});
