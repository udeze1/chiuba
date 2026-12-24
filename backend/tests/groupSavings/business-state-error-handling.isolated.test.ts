import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// These tests exercise the Emergency Fund ENABLED payout path (97% net contributions, shortfall cover, debt). The V1 default (off) is tested in v1-emergency-fund-scope.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// Business-state error handling (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §15.5): the checked-write helper, the missed-contribution job's
// claim / release / repair writes, and the Emergency Fund coverage claim in the payout engine. ISOLATED over the in-memory database and ledger.
// The contribution route's own cases are in contribute-route.isolated.test.ts.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
const removed = vi.hoisted(() => ({ calls: [] as any[] }));
const emitted = vi.hoisted(() => ({ events: [] as any[] }));
const emitFailures = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { if (emitFailures.count > 0) { emitFailures.count--; throw new Error("event bus down"); } emitted.events.push(e); return { id: "evt" }; } }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
const outcomes = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async (p: any) => { outcomes.calls.push(p); } }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }), rankPayoutOrder: async () => [] }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async (a: any) => { removed.calls.push(a); } }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ reconcileEmergencyFundDebtsForCycle: async () => undefined, getOutstandingDebtsForMemberInGroup: async () => [] }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ scoreToBand: () => "trusted" }));

import { runChecked, reportBookkeepingFailure } from "../../src/lib/bookkeeping";
import { runMissedContributionDetection } from "../../src/lib/groupCycles";
import { executeGroupPayout } from "../../src/lib/payoutEngine";
import { reconcileUnresolvedGroupMoney } from "../../src/lib/groupMoneyReconciliation";
import { db, resetAll, faults } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const DAY = 86_400_000;
const sysEvents = () => T("system_events_aggregated").filter(e => e.event_type === "bookkeeping_write_failed");
beforeEach(() => {
  resetAll(); (db as any).system_events_aggregated = []; removed.calls.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("runChecked", () => {
  it("returns ok on the first success, retries a returned error and a thrown error, and reports the last failure after the attempts are used", async () => {
    let n = 0;
    expect(await runChecked(async () => { n++; return { error: null }; })).toEqual({ ok: true, attempts: 1 });
    n = 0; expect(await runChecked(async () => (++n < 2 ? { error: { message: "blip" } } : { error: null }), { delayMs: 1 })).toEqual({ ok: true, attempts: 2 });
    n = 0; expect(await runChecked(async () => { if (++n < 2) throw new Error("reset"); return { error: null }; }, { delayMs: 1 })).toMatchObject({ ok: true, attempts: 2 });
    expect(await runChecked(async () => ({ error: { message: "down" } }), { attempts: 3, delayMs: 1 })).toEqual({ ok: false, attempts: 3, error: "down" });
    expect(await runChecked(async () => { throw new Error("boom"); }, { attempts: 1 })).toEqual({ ok: false, attempts: 1, error: "boom" });
  });
  it("reportBookkeepingFailure writes a structured log line and a system event, and never throws", async () => {
    reportBookkeepingFailure({ operation: "x.y", moneyMoved: true, next: "needs_reconciliation", entityType: "transactions", entityId: "t1", transactionId: "t1", detail: "d" });
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0]).toMatchObject({ severity: "high", status: "open", metadata: { operation: "x.y", moneyMoved: true, next: "needs_reconciliation", transactionId: "t1" } });
  });
  it("the module never repeats a money movement: it is a write helper only", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/lib/bookkeeping.ts"), "utf8").split("\n").filter(l => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/ledger|creditAccount|debitAccount|transferBetween|rpc\(/);
  });
});

describe("missed-contribution detection: claims, releases and repairs", () => {
  function seed(rows: Array<{ id: string; member: string; user: string; transaction_id?: string | null }>, txs: Array<{ id: string; status: string }> = []) {
    for (const t of ["groups", "group_cycles", "group_cycle_contributions", "group_members", "transactions"]) (db as any)[t] = [];
    T("groups").push({ id: "g1", name: "Ajo", status: "active", current_cycle: 1, total_contributions_missed: 0 });
    T("group_cycles").push({ id: "cy1", group_id: "g1", cycle_number: 1, due_date: new Date(Date.now() - 6 * DAY).toISOString(), grace_ends_at: new Date(Date.now() - 2 * DAY).toISOString() });
    for (const r of rows) {
      T("group_cycle_contributions").push({ id: r.id, group_id: "g1", cycle_number: 1, member_id: r.member, user_id: r.user, status: "pending", transaction_id: r.transaction_id ?? null });
      T("group_members").push({ id: r.member, group_id: "g1", user_id: r.user, status: "active", consecutive_missed_cycles: 0, total_contributions_missed: 0, consecutive_on_time: 3 });
    }
    for (const t of txs) T("transactions").push({ ...t, transaction_type: "contribution", updated_at: new Date(Date.now() - DAY).toISOString() });
  }
  const row = (id: string) => T("group_cycle_contributions").find(r => r.id === id);
  const member = (id: string) => T("group_members").find(r => r.id === id);

  it("a normal run marks a past-grace pending row missed and counts it once (unchanged behaviour)", async () => {
    seed([{ id: "c1", member: "m1", user: "u1" }]);
    const r = await runMissedContributionDetection();
    expect(r.success).toBe(true); expect(row("c1").status).toBe("missed");
    expect(member("m1")).toMatchObject({ consecutive_missed_cycles: 1, total_contributions_missed: 1 });
    expect(T("groups")[0].total_contributions_missed).toBe(1); expect(sysEvents()).toHaveLength(0);
  });

  it("a DATABASE ERROR on the missed claim is reported and is NOT mistaken for another worker: the row stays pending, nothing is counted, nobody is removed, and the next run succeeds", async () => {
    seed([{ id: "c1", member: "m1", user: "u1" }]);
    faults.failUpdate = { table: "group_cycle_contributions", nth: 1, seen: 0, message: "canceling statement due to statement timeout" };
    await runMissedContributionDetection();
    expect(row("c1").status).toBe("pending"); expect(member("m1").consecutive_missed_cycles).toBe(0); expect(removed.calls).toHaveLength(0);
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "missed_detection.claim_missed", moneyMoved: false, next: "retry_next_run" });
    await runMissedContributionDetection();
    expect(row("c1").status).toBe("missed"); expect(member("m1").consecutive_missed_cycles).toBe(1);
  });

  it("a genuine concurrent worker (zero rows from a successful query) is silent: no report, no double counting", async () => {
    seed([{ id: "c1", member: "m1", user: "u1" }]);
    const { fakeSupabase } = await import("../helpers/fakeMoney");
    const real = fakeSupabase.from; let first = true;
    (fakeSupabase as any).from = (t: string) => { const b: any = real(t); if (t !== "group_cycle_contributions") return b; return new Proxy(b, { get: (target, k) => k === "update" ? (...a: any[]) => { if (first) { first = false; row("c1").status = "missed"; } return target.update(...a); } : target[k] }); };
    try { await runMissedContributionDetection(); } finally { (fakeSupabase as any).from = real; }
    expect(member("m1").consecutive_missed_cycles).toBe(0); expect(sysEvents()).toHaveLength(0);
  });

  it("a pending row whose claimed transaction SUCCEEDED is recorded as paid, never missed; if that write fails it is reported, stays pending, and is repaired next run", async () => {
    seed([{ id: "c1", member: "m1", user: "u1", transaction_id: "tx-ok" }], [{ id: "tx-ok", status: "success" }]);
    faults.failUpdate = { table: "group_cycle_contributions", nth: [1, 2], seen: 0, message: "connection reset" };
    await runMissedContributionDetection();
    expect(row("c1").status).toBe("pending"); expect(member("m1").consecutive_missed_cycles).toBe(0);
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "missed_detection.record_paid", moneyMoved: true, next: "retry_next_run", transactionId: "tx-ok" });
    await runMissedContributionDetection();
    expect(row("c1").status).toMatch(/^paid_/); expect(member("m1").consecutive_missed_cycles).toBe(0);
  });

  it("a claim held by a FAILED transaction is released then the row is treated as unpaid; if the release cannot be done the row is NOT marked missed this run", async () => {
    seed([{ id: "c1", member: "m1", user: "u1", transaction_id: "tx-dead" }], [{ id: "tx-dead", status: "failed" }]);
    faults.failUpdate = { table: "group_cycle_contributions", nth: [1, 2], seen: 0, message: "connection reset" };
    await runMissedContributionDetection();
    expect(row("c1")).toMatchObject({ status: "pending", transaction_id: "tx-dead" }); expect(removed.calls).toHaveLength(0);
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "missed_detection.release_dead_claim", moneyMoved: false });
    await runMissedContributionDetection();
    expect(row("c1")).toMatchObject({ status: "missed", transaction_id: null });
  });

  it("a payment still in flight (pending transaction) is left alone: not missed, no report", async () => {
    seed([{ id: "c1", member: "m1", user: "u1", transaction_id: "tx-live" }], [{ id: "tx-live", status: "pending" }]);
    await runMissedContributionDetection();
    expect(row("c1").status).toBe("pending"); expect(sysEvents()).toHaveLength(0);
  });

  it("a lost member-counter write after the miss was recorded is retried, and if it persistently fails it is reported for reconciliation (the removal rule itself is untouched)", async () => {
    seed([{ id: "c1", member: "m1", user: "u1" }]);
    faults.failUpdate = { table: "group_members", nth: [1, 2], seen: 0, message: "connection reset" };
    await runMissedContributionDetection();
    expect(row("c1").status).toBe("missed");
    await vi.waitFor(() => expect(sysEvents().some(e => e.metadata.operation === "missed_detection.member_counters")).toBe(true));
    expect(sysEvents().find(e => e.metadata.operation === "missed_detection.member_counters").metadata.next).toBe("needs_reconciliation");
    // one transient failure is absorbed by the retry and is not reported
    seed([{ id: "c2", member: "m2", user: "u2" }]); (db as any).system_events_aggregated = [];
    faults.failUpdate = { table: "group_members", nth: [1], seen: 0, message: "blip" };
    await runMissedContributionDetection();
    expect(member("m2").consecutive_missed_cycles).toBe(1); expect(sysEvents()).toHaveLength(0);
  });
});

describe("Emergency Fund coverage claim in the payout engine", () => {
  // Pool is short by one member's net contribution (a missed obligation) so the engine must claim and cover it.
  function seed() {
    for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "accounts", "transactions", "ledger_entries"]) (db as any)[t] = [];
    T("groups").push({ id: "g1", name: "Ajo", status: "active", contribution_amount: 1000, current_member_count: 3, current_cycle: 1, total_payouts_completed: 0, total_cycles_planned: 3 });
    for (const u of ["u1", "u2", "u3"]) T("group_members").push({ id: `m-${u}`, group_id: "g1", user_id: u, status: "active", payout_collected: false });
    T("group_cycles").push({ id: "cy1", group_id: "g1", cycle_number: 1, payout_recipient_user_id: "u1", status: "collecting" });
    T("group_cycle_contributions").push(
      { id: "c1", group_id: "g1", cycle_number: 1, member_id: "m-u1", user_id: "u1", status: "paid_on_time", transaction_id: "t1" },
      { id: "c2", group_id: "g1", cycle_number: 1, member_id: "m-u2", user_id: "u2", status: "paid_on_time", transaction_id: "t2" },
      { id: "c3", group_id: "g1", cycle_number: 1, member_id: "m-u3", user_id: "u3", status: "missed", transaction_id: null, ef_coverage_claimed_at: null },
    );
    T("accounts").push(
      { id: "pool", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", balance: 1940, account_number: "p" },
      { id: "ef", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", balance: 500, account_number: "e" },
      { id: "w1", owner_id: "u1", owner_type: "user", account_type: "user_main", account_status: "active", balance: 0, account_number: "w" },
    );
  }
  const c3 = () => T("group_cycle_contributions").find(r => r.id === "c3");
  const efTxs = () => T("transactions").filter(t => t.transaction_type === "emergency_fund_disbursement");
  const run = () => executeGroupPayout({ groupId: "g1", recipientUserId: "u1", idempotencyKey: `p-${Math.random()}`, initiatedBy: null } as any);

  it("a DATABASE ERROR on the coverage claim stops the payout run, undoes this run's claims, disburses nothing and says the run will be retried -- it is not treated as another worker", async () => {
    seed();
    faults.failUpdate = { table: "group_cycle_contributions", nth: 1, seen: 0, message: "canceling statement due to statement timeout" };
    const r: any = await run();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(503);
    expect(c3().ef_coverage_claimed_at ?? null).toBeNull(); expect(efTxs()).toHaveLength(0);
    expect(T("accounts").find(a => a.id === "ef").balance).toBe(500);
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "payout.ef_coverage_claim", moneyMoved: false, next: "retry_next_run" });
  });

  it("if undoing the run's claims ALSO fails, the rows left claimed are named in a reconciliation report", async () => {
    seed();
    faults.failUpdate = { table: "group_cycle_contributions", nth: [1, 2, 3], seen: 0, message: "connection reset" };
    const r: any = await run();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(503);
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "payout.ef_coverage_claim", next: "needs_reconciliation" });
    expect(sysEvents()[0].metadata.detail).toMatch(/c3/);
  });

  it("a failed Emergency Fund transfer marks the disbursement failed and releases ONLY this run's claim, so a later run can cover the obligation", async () => {
    seed(); faults.ledger = { transfer: 1 }; faults.ledgerDbCode = "P0001";
    const r: any = await run();
    expect(r.ok).toBe(false);                                   // the pool is still short: no payout, as before
    expect(c3().ef_coverage_claimed_at ?? null).toBeNull(); expect(efTxs().map(t => t.status)).toEqual(["failed"]);
    expect(T("accounts").find(a => a.id === "ef").balance).toBe(500); expect(sysEvents()).toHaveLength(0);
  });

  it("a claim held by ANOTHER worker's timestamp is not released by a failed transfer", async () => {
    seed(); faults.ledger = { transfer: 1 }; faults.ledgerDbCode = "P0001";
    const { fakeSupabase } = await import("../helpers/fakeMoney");
    const real = fakeSupabase.from;
    // the disbursement is now closed through the atomic close RPC (it re-reads the ledger under the lock): another worker takes the claim just before it
    const realRpc = fakeSupabase.rpc;
    (fakeSupabase as any).rpc = async (name: string, args: any) => { if (name === "reconcile_fail_transaction_if_no_ledger") c3().ef_coverage_claimed_at = "2099-01-01T00:00:00.000Z"; return realRpc(name, args); };
    try { await run(); } finally { (fakeSupabase as any).rpc = realRpc; }
    expect(c3().ef_coverage_claimed_at).toBe("2099-01-01T00:00:00.000Z");
  });

  it("if the failed transfer's cleanup writes also fail, it is reported for reconciliation naming the claimed rows and the disbursement", async () => {
    seed(); faults.ledger = { transfer: 1 }; faults.ledgerDbCode = "P0001";
    faults.failUpdate = { table: "group_cycle_contributions", nth: [2, 3], seen: 0, message: "connection reset" };   // call 1 is the claim; 2 and 3 are the release and its retry
    await run();
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "payout.ef_cleanup_after_failed_transfer", moneyMoved: false, next: "needs_reconciliation" });
    expect(sysEvents()[0].metadata.detail).toMatch(/c3/);
    expect(c3().ef_coverage_claimed_at).toBeTruthy();
  });

  it("when the transfer succeeds but marking the disbursement successful fails, the cover STANDS (claim kept, pool topped up) and the transaction is reported", async () => {
    seed();
    faults.failUpdate = { table: "transactions", nth: [1, 2], seen: 0, message: "connection reset" };   // the first transactions update on this path is the success mark
    await run();
    expect(T("accounts").find(x => x.id === "ef").balance).toBe(0);                  // 500 moved to the pool
    expect(T("accounts").find(x => x.id === "pool").balance).toBe(2440);
    expect(c3().ef_coverage_claimed_at).toBeTruthy();                                  // the claim is KEPT: releasing it would let the same obligation be covered twice
    expect(efTxs().map(t => t.status)).toEqual(["pending"]);
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "payout.ef_disbursement_status", moneyMoved: true, next: "needs_reconciliation" });
  });
});

// ── ambiguous money movement in the payout engine (design doc §16) ───────────────────────────────────────────────────────────────────────────
describe("payout and Emergency Fund cover: the ledger decides, never the error", () => {
  function seedPayout(poolBalance: number) {
    for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "accounts", "transactions", "ledger_entries"]) (db as any)[t] = [];
    T("groups").push({ id: "g1", name: "Ajo", status: "active", contribution_amount: 1000, current_member_count: 3, current_cycle: 1, total_payouts_completed: 0, total_cycles_planned: 3 });
    for (const u of ["u1", "u2", "u3"]) T("group_members").push({ id: `m-${u}`, group_id: "g1", user_id: u, status: "active", payout_collected: false });
    T("group_cycles").push({ id: "cy1", group_id: "g1", cycle_number: 1, payout_recipient_user_id: "u1", status: "collecting" });
    T("group_cycle_contributions").push(
      { id: "c1", group_id: "g1", cycle_number: 1, member_id: "m-u1", user_id: "u1", status: "paid_on_time", transaction_id: "t1" },
      { id: "c2", group_id: "g1", cycle_number: 1, member_id: "m-u2", user_id: "u2", status: "paid_on_time", transaction_id: "t2" },
      { id: "c3", group_id: "g1", cycle_number: 1, member_id: "m-u3", user_id: "u3", status: poolBalance >= 2910 ? "paid_on_time" : "missed", transaction_id: null, ef_coverage_claimed_at: null },
    );
    T("accounts").push(
      { id: "pool", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", balance: poolBalance, account_number: "p" },
      { id: "ef", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", balance: 500, account_number: "e" },
      { id: "w1", owner_id: "u1", owner_type: "user", account_type: "user_main", account_status: "active", balance: 0, account_number: "w" },
    );
  }
  const events = () => (emitted.events as any[]);
  const payoutTxs = () => T("transactions").filter(t => t.transaction_type === "payout");
  const efTxs = () => T("transactions").filter(t => t.transaction_type === "emergency_fund_disbursement");
  const c3 = () => T("group_cycle_contributions").find(r => r.id === "c3");
  const ledgerOf = (id: string) => T("ledger_entries").filter(e => e.transaction_id === id);
  const age = (id: string, minutes: number) => { const t = T("transactions").find(x => x.id === id); t.created_at = new Date(Date.now() - minutes * 60_000).toISOString(); t.updated_at = t.created_at; };
  const pay = () => executeGroupPayout({ groupId: "g1", recipientUserId: "u1", idempotencyKey: "group-payout-g1-cycle-1", initiatedBy: null } as any);
  beforeEach(() => { emitted.events.length = 0; });

  it("PAYOUT: a lost answer AFTER the money moved is not a failed payout: no payout_failed event, one set of ledger entries, nothing paid twice, and the next run completes the records from the ledger", async () => {
    seedPayout(2910); faults.ledger = { transferAfterCommit: 1 };
    const r: any = await pay();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(202);
    expect(emitted.events.filter(e => e.eventType === "payout_failed")).toHaveLength(0);
    const tx = payoutTxs()[0];
    expect(tx.status).toBe("pending"); expect(ledgerOf(tx.id)).toHaveLength(2);
    expect(T("accounts").find(a => a.id === "w1").balance).toBe(2910);
    age(tx.id, 10);                                                   // past the resume lease
    const again: any = await pay();
    expect(again.ok).toBe(true);
    expect(ledgerOf(tx.id)).toHaveLength(2); expect(T("accounts").find(a => a.id === "w1").balance).toBe(2910);   // not paid a second time
    expect(T("transactions").find(t => t.id === tx.id).status).toBe("success");
  });

  it("PAYOUT: a lost answer with NO ledger entry (unknown): no payout_failed event, flagged, nothing moved, nothing repeated until the lease passes", async () => {
    seedPayout(2910); faults.ledger = { transfer: 1 };
    const r: any = await pay();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(202);
    expect(emitted.events.filter(e => e.eventType === "payout_failed")).toHaveLength(0);
    const tx = payoutTxs()[0];
    expect(tx.status).toBe("pending"); expect(tx.metadata.requiresManualReview).toBe(true); expect(ledgerOf(tx.id)).toHaveLength(0);
    const second: any = await pay();                                   // inside the lease: refused, not re-run
    expect(second.ok).toBe(false); expect(T("ledger_entries")).toHaveLength(0); expect(payoutTxs()).toHaveLength(1);
  });

  it("PAYOUT: a CONFIRMED failure (the database refused) is still reported as payout_failed, exactly once", async () => {
    seedPayout(2910); faults.ledger = { transfer: 1 }; faults.ledgerDbCode = "P0001";
    const r: any = await pay();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(500);
    expect(emitted.events.filter(e => e.eventType === "payout_failed")).toHaveLength(1);
    expect(T("ledger_entries")).toHaveLength(0);
  });

  it("V1 SCOPE (Emergency Fund off): a short pool is NOT topped up from the Emergency Fund: nothing is claimed, no disbursement or ledger entry exists, the Emergency Fund balance is untouched, so no Emergency Fund debt can arise", async () => {
    delete process.env.EMERGENCY_FUND_ENABLED;
    try {
      seedPayout(1940); const r: any = await pay();
      expect(r.ok).toBe(false); expect(String(r.error)).toMatch(/Insufficient pool balance/);
      expect(efTxs()).toHaveLength(0); expect(c3().ef_coverage_claimed_at ?? null).toBeNull(); expect(T("ledger_entries")).toHaveLength(0);
      expect(T("accounts").find(a => a.id === "ef").balance).toBe(500); expect(T("accounts").find(a => a.id === "pool").balance).toBe(1940);
    } finally { process.env.EMERGENCY_FUND_ENABLED = "true"; }
  });
  it("V1 SCOPE (Emergency Fund off): a full pool pays the whole contribution total (no 3% skim was taken), once, and no Emergency Fund transaction exists", async () => {
    delete process.env.EMERGENCY_FUND_ENABLED;
    try {
      seedPayout(3000); const r: any = await pay();
      expect(r.ok).toBe(true); expect(T("accounts").find(a => a.id === "w1").balance).toBe(3000); expect(T("accounts").find(a => a.id === "pool").balance).toBe(0);
      expect(efTxs()).toHaveLength(0); expect(T("accounts").find(a => a.id === "ef").balance).toBe(500); expect(payoutTxs()).toHaveLength(1);
    } finally { process.env.EMERGENCY_FUND_ENABLED = "true"; }
  });

  it("EMERGENCY FUND COVER: a lost answer after the transfer moved the money is a SUCCESS: the cover stands, the claim is kept, nothing is covered twice", async () => {
    seedPayout(1940); faults.ledger = { transferAfterCommit: 1 };
    await pay();
    const ef = efTxs()[0];
    expect(ef.status).toBe("success"); expect(ledgerOf(ef.id)).toHaveLength(2);
    expect(c3().ef_coverage_claimed_at).toBeTruthy();
    expect(T("accounts").find(a => a.id === "ef").balance).toBe(0); expect(T("accounts").find(a => a.id === "pool").balance).toBe(2440);
  });

  it("EMERGENCY FUND COVER: UNKNOWN keeps the claims and the pending disbursement and stops the run (503); a re-run cannot cover the same obligation again", async () => {
    seedPayout(1940); faults.ledger = { transfer: 1 };
    const r: any = await pay();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(503);
    const ef = efTxs()[0];
    expect(ef.status).toBe("pending"); expect(ef.metadata.requiresManualReview).toBe(true); expect(ef.metadata.claimed_obligation_ids).toEqual(["c3"]);
    expect(c3().ef_coverage_claimed_at).toBeTruthy();
    await pay(); await pay();
    expect(efTxs()).toHaveLength(1); expect(T("ledger_entries")).toHaveLength(0); expect(T("accounts").find(a => a.id === "ef").balance).toBe(500);
  });

  it("EMERGENCY FUND COVER: reconciliation CONFIRMING SUCCESS records it once and keeps the claim; CONFIRMING FAILURE fails it and releases exactly this disbursement's claims so the next run can cover", async () => {
    seedPayout(1940); faults.ledger = { transfer: 1 };
    await pay(); const ef = efTxs()[0];
    const { fakeLedger } = await import("../helpers/fakeMoney");
    await fakeLedger.transferBetweenAccounts({ senderAccountId: "ef", recipientAccountId: "pool", transactionId: ef.id, amount: 500 });
    age(ef.id, 20);
    expect(await reconcileUnresolvedGroupMoney()).toMatchObject({ success: true, succeeded: 1, failed: 0 });
    expect(T("transactions").find(t => t.id === ef.id).status).toBe("success"); expect(c3().ef_coverage_claimed_at).toBeTruthy(); expect(ledgerOf(ef.id)).toHaveLength(2);

    seedPayout(1940); faults.ledger = { transfer: 1 };
    await pay(); const ef2 = efTxs()[0]; age(ef2.id, 20);
    expect(await reconcileUnresolvedGroupMoney()).toMatchObject({ success: true, succeeded: 0, failed: 1 });
    expect(T("transactions").find(t => t.id === ef2.id).status).toBe("failed"); expect(c3().ef_coverage_claimed_at ?? null).toBeNull();
    await pay();                                                      // the next run covers the obligation, once
    expect(efTxs().filter(t => t.status === "success")).toHaveLength(1); expect(T("accounts").find(a => a.id === "ef").balance).toBe(0);
  });

  it("EMERGENCY FUND COVER: an error AFTER the transfer (for example the event) can no longer be mistaken for a failed transfer: the claims are not released", async () => {
    seedPayout(1940);
    emitFailures.count = 1;                                           // the next emitEvent throws
    await pay();
    expect(efTxs()[0].status).toBe("success"); expect(c3().ef_coverage_claimed_at).toBeTruthy(); expect(T("accounts").find(a => a.id === "ef").balance).toBe(0);
  });
});
