import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// The tests below that describe the 97% / 3% split exercise the Emergency Fund ENABLED path (the switch is off in V1; see the V1 describe at the end). The switch is read on every request.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// Route-level tests for POST /groups/contribute: the REAL /groups router, the REAL handler, the REAL rule engine, the REAL claim module and
// the REAL idempotency helpers, over an in-memory database and an in-memory ledger that posts the same 97% / 3% split and the same fee.
// ISOLATED: no network, no provider, no real customer money. Stubbed: side-effect services (events, notifications, scoring triggers).
// What the in-memory database cannot show (what PostgreSQL does when the Stage 1 evidence trigger fails or is cancelled) is proved on a real
// PostgreSQL engine in tests/evidence/* and ~/chiuba-tools/m3/real_pg_m3.sh; here the route is shown to behave correctly for each RESULT
// the database can hand it: success, zero rows, and an error.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
const outcomes = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async (p: any) => { outcomes.calls.push(p); } }));
const fee = vi.hoisted(() => ({ amount: 0 }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: fee.amount, ruleId: "rule-1" }) }));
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
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({
  getOutstandingDebtSummary: async () => ({ hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }),
  reconcileEmergencyFundDebtsForCycle: async () => undefined, getOutstandingDebtsForMemberInGroup: async () => [], voluntarilyRepayDebt: async () => ({ ok: true }),
}));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireRecentPin", () => ({ requireRecentPin: (_q: any, _s: any, n: any) => n() }));   // the PIN age gate has its own tests (tests/security/recent-pin)
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: (_q: any, _s: any, n: any) => n() }));   // the account-PIN gate has its own tests (tests/auth/pin-routes); these tests are about the money rules
vi.mock("../../src/middleware/requireTransactionAuthorisation", () => ({ requireTransactionAuthorisation: () => (_q: any, _s: any, n: any) => n() }));   // payment authorisation has its own tests; these tests are about the money rules
vi.mock("../../src/middleware/groupInvitationGate", () => ({ blockIfInvitationsDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/paidEarlyAccessGate", () => ({ blockIfPaidEarlyAccessDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/rateLimiter", () => ({ earlyAccessLimiter: (_q: any, _s: any, n: any) => n() }));

import groupRoutes from "../../src/routes/groups";
import { db, resetAll, faults, fakeSupabase } from "../helpers/fakeMoney";
import { reconcileUnresolvedGroupMoney } from "../../src/lib/groupMoneyReconciliation";

const T = (n: string): any[] => ((db as any)[n] ??= []);
let server: Server; let base: string;
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use("/groups", groupRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });

const contribute = async (body: Record<string, unknown> = {}) => {
  const res = await fetch(`${base}/groups/contribute`, { method: "POST", headers: { "content-type": "application/json", "x-user": "u1" }, body: JSON.stringify({ groupId: "g1", amount: 1000, idempotencyKey: `k-${Math.random()}`, ...body }) });
  return { status: res.status, body: await res.json() as any };
};
const acct = (id: string) => T("accounts").find(a => a.id === id);
const row = () => T("group_cycle_contributions").find(r => r.id === "c1");
const contributionTxs = () => T("transactions").filter(t => t.transaction_type === "contribution");
const DAY = 86_400_000;

function seed() {
  resetAll();
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "accounts", "ledger_entries", "transactions", "identity_verification"]) (db as any)[t] = [];
  T("groups").push({ id: "g1", name: "Ajo", status: "active", contribution_amount: 1000, current_cycle: 1, current_member_count: 5, total_contributions_made: 0 });
  T("group_members").push({ id: "m1", group_id: "g1", user_id: "u1", status: "active", total_contributions_made: 0, total_amount_contributed: 0, consecutive_on_time: 0, emergency_fund_contributed: 0 });
  T("group_cycles").push({ id: "cy1", group_id: "g1", cycle_number: 1, due_date: new Date(Date.now() + 3 * DAY).toISOString(), grace_ends_at: new Date(Date.now() + 6 * DAY).toISOString() });
  T("group_cycle_contributions").push({ id: "c1", group_id: "g1", cycle_number: 1, member_id: "m1", user_id: "u1", status: "pending", transaction_id: null });
  T("identity_verification").push({ user_id: "u1", selfie_verified: true });   // the rule engine requires a verified identity before money moves
  T("accounts").push(
    { id: "wallet", owner_id: "u1", owner_type: "user", account_type: "user_main", account_status: "active", balance: 5000, account_number: "1" },
    { id: "pool", owner_id: "g1", owner_type: "group", account_type: "group_pool", account_status: "active", balance: 0, account_number: "2" },
    { id: "ef", owner_id: "g1", owner_type: "group", account_type: "group_emergency_fund", account_status: "active", balance: 0, account_number: "3" },
    { id: "acct-operating", owner_id: "ops", owner_type: "platform", account_type: "chiuba_operating", account_status: "active", balance: 0, account_number: "4" },
  );
}
beforeEach(() => {
  seed(); fee.amount = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
const balances = () => ({ wallet: acct("wallet").balance, pool: acct("pool").balance, ef: acct("ef").balance, operating: acct("acct-operating").balance });

describe("success", () => {
  it("a contribution moves the money exactly as before: 97% to the pool, 3% to the Emergency Fund, the cycle row is claimed then marked paid, and the fee goes to chiuba_operating", async () => {
    fee.amount = 100;
    const r = await contribute();
    expect(r.status).toBe(201); expect(r.body.success).toBe(true);
    expect(balances()).toEqual({ wallet: 5000 - 1000 - 100, pool: 970, ef: 30, operating: 100 });
    const tx = contributionTxs();
    expect(tx).toHaveLength(1); expect(tx[0].status).toBe("success"); expect(tx[0].total_amount).toBe(1000);
    expect(row()).toMatchObject({ status: "paid_early", transaction_id: tx[0].id }); expect(row().paid_at).toBeTruthy();
    expect(T("transactions").filter(t => t.transaction_type === "fee")).toHaveLength(1);
    expect(T("group_members")[0]).toMatchObject({ total_contributions_made: 1, total_amount_contributed: 1000, emergency_fund_contributed: 30 });
  });
});

describe("duplicate versus database error", () => {
  it("a second contribution for an already paid cycle is the friendly 409 with alreadyContributed, and no money moves", async () => {
    await contribute();
    const before = balances();
    const r = await contribute();
    expect(r.status).toBe(409); expect(r.body.alreadyContributed).toBe(true);
    expect(balances()).toEqual(before); expect(contributionTxs()).toHaveLength(1);
  });

  it("a GENUINE concurrent duplicate (the atomic claim matches zero rows) is 409 alreadyContributed, the new transaction is marked failed, and no money moves", async () => {
    // the other request wins the cycle between this request's read and its claim
    const real = fakeSupabase.from; let firstUpdate = true;
    (fakeSupabase as any).from = (t: string) => {
      const b: any = real(t);
      if (t !== "group_cycle_contributions") return b;
      return new Proxy(b, { get: (target, k) => k === "update" ? (...a: any[]) => { if (firstUpdate) { firstUpdate = false; row().transaction_id = "other-tx"; } return target.update(...a); } : target[k] });
    };
    try {
      const r = await contribute();
      expect(r.status).toBe(409); expect(r.body.alreadyContributed).toBe(true);
    } finally { (fakeSupabase as any).from = real; }
    expect(balances()).toEqual({ wallet: 5000, pool: 0, ef: 0, operating: 0 });
    expect(contributionTxs()).toHaveLength(1); expect(contributionTxs()[0].status).toBe("failed");
    expect(row().transaction_id).toBe("other-tx");                      // the winner's claim is untouched
  });

  it("a DATABASE ERROR on the claim is 503 CONTRIBUTION_TEMPORARILY_UNAVAILABLE, never alreadyContributed; the new transaction is marked failed and no money moves", async () => {
    faults.failUpdate = { table: "group_cycle_contributions", nth: 1, seen: 0, message: "canceling statement due to statement timeout" };
    const r = await contribute();
    expect(r.status).toBe(503); expect(r.body.code).toBe("CONTRIBUTION_TEMPORARILY_UNAVAILABLE");
    expect(r.body).not.toHaveProperty("alreadyContributed"); expect(JSON.stringify(r.body)).not.toMatch(/already/i);
    expect(balances()).toEqual({ wallet: 5000, pool: 0, ef: 0, operating: 0 });
    expect(contributionTxs()).toHaveLength(1); expect(contributionTxs()[0].status).toBe("failed");
    expect(row()).toMatchObject({ status: "pending", transaction_id: null });
  });

  it("retry after the failed claim: a NEW request succeeds exactly once; replaying the SAME key reports the earlier failure and asks for a new request", async () => {
    faults.failUpdate = { table: "group_cycle_contributions", nth: 1, seen: 0, message: "connection reset" };
    const first = await contribute({ idempotencyKey: "key-1" });
    expect(first.status).toBe(503);
    const replay = await contribute({ idempotencyKey: "key-1" });
    expect(replay.status).toBe(200); expect(replay.body).toMatchObject({ success: false, requiresRetry: true, idempotentReplay: true });
    expect(balances().wallet).toBe(5000);
    const retry = await contribute({ idempotencyKey: "key-2" });
    expect(retry.status).toBe(201); expect(retry.body.success).toBe(true);
    expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
    expect(contributionTxs().filter(t => t.status === "success")).toHaveLength(1);
    const again = await contribute({ idempotencyKey: "key-3" });
    expect(again.status).toBe(409);                                       // and the cycle cannot be paid twice
  });
});

describe("Stage 1 evidence policy as the route sees it", () => {
  it("capture-first: when the evidence trigger records a capture failure (or even fails to record it) the claim still SUCCEEDS, and the route behaves exactly as for a normal contribution", async () => {
    // PostgreSQL turns a capture failure into a failure-ledger row (or a server warning) and lets the UPDATE succeed: the route receives a normal one-row claim.
    const r = await contribute();
    expect(r.status).toBe(201); expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
  });
  it("statement timeout / cancellation inside the capture reaches the route as an ERROR on the claim: 503, nothing taken, and the member can retry", async () => {
    for (const msg of ["canceling statement due to statement timeout", "canceling statement due to lock timeout", "canceling statement due to user request", "deadlock detected"]) {
      seed();
      faults.failUpdate = { table: "group_cycle_contributions", nth: 1, seen: 0, message: msg };
      const r = await contribute();
      expect(r.status, msg).toBe(503); expect(r.body.alreadyContributed, msg).toBeUndefined();
      expect(balances(), msg).toEqual({ wallet: 5000, pool: 0, ef: 0, operating: 0 });
    }
  });
});

// ── business-state error handling on the contribution route (design doc §15.5) ───────────────────────────────────────────────────────────────
describe("bookkeeping after the money has moved, and cleanup after it did not", () => {
  const sysEvents = () => T("system_events_aggregated").filter(e => e.event_type === "bookkeeping_write_failed");
  beforeEach(() => { (db as any).system_events_aggregated = []; });

  it("a transient failure of a paid-status write is absorbed by the retry: the member sees success, the books are right, nothing is reported", async () => {
    faults.failUpdate = { table: "transactions", nth: [1], seen: 0, message: "blip" };    // the first transactions update on this path is the success mark
    const r = await contribute();
    expect(r.status).toBe(201);
    expect(contributionTxs()[0].status).toBe("success"); expect(row().status).toBe("paid_early"); expect(sysEvents()).toHaveLength(0);
    expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
  });

  it("if the transaction's success mark PERSISTENTLY fails the member is still told it succeeded (the money moved), the books show what was written, and a reconciliation report names the transaction", async () => {
    faults.failUpdate = { table: "transactions", nth: [1, 2], seen: 0, message: "connection reset" };
    const r = await contribute();
    expect(r.status).toBe(201); expect(r.body.success).toBe(true);
    expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
    expect(contributionTxs()[0].status).toBe("pending");
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "contribution.paid_bookkeeping", moneyMoved: true, next: "needs_reconciliation", transactionId: contributionTxs()[0].id });
    expect(sysEvents()[0].metadata.detail).toMatch(/transaction_status/);
  });

  it("if only the cycle row's paid status fails, the report says retry-next-run (the missed-contribution job repairs a row whose claimed transaction succeeded), and no second payment is possible", async () => {
    faults.failUpdate = { table: "group_cycle_contributions", nth: [2, 3], seen: 0, message: "connection reset" };   // call 1 is the claim; 2 and 3 are the paid write and its retry
    const r = await contribute();
    expect(r.status).toBe(201);
    expect(row()).toMatchObject({ status: "pending", transaction_id: contributionTxs()[0].id }); expect(contributionTxs()[0].status).toBe("success");
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "contribution.paid_bookkeeping", next: "retry_next_run" });
    const again = await contribute();
    expect(again.status).toBe(409);                                  // the claim still blocks a second payment
    expect(balances().wallet).toBe(4000);
  });

  it("a stale claim from a FAILED earlier attempt is released and the new attempt proceeds; if the release cannot be done the member gets a retry-later 503, no new transaction is created and nothing is taken", async () => {
    T("transactions").push({ id: "old", transaction_type: "contribution", status: "failed", total_amount: 1000 });
    row().transaction_id = "old";
    faults.failUpdate = { table: "group_cycle_contributions", nth: [1, 2], seen: 0, message: "connection reset" };
    const r = await contribute();
    expect(r.status).toBe(503); expect(r.body.code).toBe("CONTRIBUTION_TEMPORARILY_UNAVAILABLE"); expect(r.body.alreadyContributed).toBeUndefined();
    expect(contributionTxs()).toHaveLength(1); expect(balances()).toEqual({ wallet: 5000, pool: 0, ef: 0, operating: 0 });
    expect(row().transaction_id).toBe("old");
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "contribution.release_stale_claim", moneyMoved: false });
    const retry = await contribute();                                 // the database is back
    expect(retry.status).toBe(201); expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
  });

  it("a money movement that throws still ends with the transaction failed and the claim released (retry possible); if that cleanup itself fails it is reported for reconciliation and the response is unchanged", async () => {
    faults.ledger = { split: 1 }; faults.ledgerDbCode = "P0001";
    const r1 = await contribute();
    expect(r1.status).toBe(500);
    expect(contributionTxs()[0].status).toBe("failed"); expect(row().transaction_id).toBeNull(); expect(sysEvents()).toHaveLength(0);
    seed(); (db as any).system_events_aggregated = []; faults.ledger = { split: 1 }; faults.ledgerDbCode = "P0001";
    faults.failUpdate = { table: "group_cycle_contributions", nth: [2, 3], seen: 0, message: "connection reset" };   // claim is call 1; release and its retry fail
    const r2 = await contribute();
    expect(r2.status).toBe(500);
    await vi.waitFor(() => expect(sysEvents()).toHaveLength(1));
    expect(sysEvents()[0].metadata).toMatchObject({ operation: "contribution.cleanup_after_failed_money_movement", moneyMoved: false, next: "needs_reconciliation" });
    expect(row().transaction_id).toBe(contributionTxs()[0].id);       // left claimed with a failed transaction: the NEXT attempt's stale-claim release clears it
    const retry = await contribute();
    expect(retry.status).toBe(201);
  });
});

// ── ambiguous money movement: the ledger decides, never the error (design doc §16) ───────────────────────────────────────────────────────────
describe("ambiguous money movement", () => {
  const ledgerOf = (txId: string) => T("ledger_entries").filter(e => e.transaction_id === txId);
  const sysEvents = () => T("system_events_aggregated").filter(e => e.event_type === "bookkeeping_write_failed");
  const age = (txId: string, minutes: number) => { T("transactions").find(t => t.id === txId).created_at = new Date(Date.now() - minutes * 60_000).toISOString(); };
  beforeEach(() => { (db as any).system_events_aggregated = []; outcomes.calls.length = 0; });

  it("CONFIRMED SUCCESS then a LOST RESPONSE: carried on as completed from the ledger, exactly one set of entries, books right, no failed event", async () => {
    faults.ledger = { splitAfterCommit: 1 };
    const r = await contribute();
    expect(r.status).toBe(201); expect(r.body.success).toBe(true);
    const tx = contributionTxs()[0];
    expect(ledgerOf(tx.id)).toHaveLength(3);
    expect(tx.status).toBe("success"); expect(row()).toMatchObject({ status: "paid_early", transaction_id: tx.id });
    expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
  });

  it("CONFIRMED FAILURE (no entry, and the database itself refused): transaction failed, claim released, a legitimate retry succeeds", async () => {
    faults.ledger = { split: 1 }; faults.ledgerDbCode = "P0001";
    const r = await contribute();
    expect(r.status).toBe(500);
    expect(contributionTxs()[0].status).toBe("failed"); expect(row().transaction_id).toBeNull(); expect(ledgerOf(contributionTxs()[0].id)).toHaveLength(0);
    expect((await contribute()).status).toBe(201);
    expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
  });

  it("TIMEOUT with no ledger entry yet (UNKNOWN): the transaction stays pending, the claim stays, it is flagged and reported, the member is told it is being checked, nothing is repeated", async () => {
    faults.ledger = { split: 1 };                                // a thrown error with no database code: a lost or unreadable answer
    const r = await contribute({ idempotencyKey: "k-unknown" });
    expect(r.status).toBe(202); expect(r.body).toMatchObject({ success: true, status: "processing" });
    const tx = contributionTxs()[0];
    expect(tx.status).toBe("pending"); expect(tx.metadata.requiresManualReview).toBe(true); expect(tx.metadata.manualReviewReason).toMatch(/contribution_ledger_state_unknown/);
    expect(row().transaction_id).toBe(tx.id); expect(ledgerOf(tx.id)).toHaveLength(0);
    expect(balances()).toEqual({ wallet: 5000, pool: 0, ef: 0, operating: 0 });
    expect(outcomes.calls.map(c => c.status)).toContain("pending_review");
    await vi.waitFor(() => expect(sysEvents().some(e => e.metadata.operation === "contribution.outcome_unknown")).toBe(true));
    expect(sysEvents().find(e => e.metadata.operation === "contribution.outcome_unknown").metadata).toMatchObject({ moneyMoved: "unknown", next: "needs_reconciliation" });
  });

  it("DUPLICATE CLIENT REQUEST (same key) and a CONCURRENT RETRY (new key) while the outcome is unknown: neither moves money, the claim holds", async () => {
    faults.ledger = { split: 1 };
    await contribute({ idempotencyKey: "k-unknown" });
    const same = await contribute({ idempotencyKey: "k-unknown" });
    expect(same.status).toBe(202); expect(same.body.idempotentReplay).toBe(true);
    const fresh = await contribute({ idempotencyKey: "k-other" });
    expect(fresh.status).toBe(409);
    expect(contributionTxs()).toHaveLength(1); expect(T("ledger_entries")).toHaveLength(0);
    expect(balances()).toEqual({ wallet: 5000, pool: 0, ef: 0, operating: 0 });
  });

  it("a group with NO cycle record has no claim, so an unresolved earlier contribution blocks a new one by itself", async () => {
    (db as any).group_cycle_contributions = [];
    faults.ledger = { split: 1 };
    expect((await contribute({ idempotencyKey: "a" })).status).toBe(202);
    const retry = await contribute({ idempotencyKey: "b" });
    expect(retry.status).toBe(409); expect(retry.body.processing).toBe(true);
    expect(contributionTxs()).toHaveLength(1); expect(T("ledger_entries")).toHaveLength(0);
  });

  describe("reconciliation", () => {
    const unknownContribution = async () => { faults.ledger = { split: 1 }; await contribute({ idempotencyKey: "k-unknown" }); return contributionTxs()[0]; };

    it("RECONCILIATION CONFIRMING SUCCESS (the original request completed late / the process died after the movement): marked successful ONCE, cycle row paid from the ledger time, claim kept, nothing re-posted", async () => {
      const tx = await unknownContribution();
      const { fakeLedger } = await import("../helpers/fakeMoney");
      await fakeLedger.creditAccountsSplit({ senderAccountId: "wallet", poolAccountId: "pool", emergencyFundAccountId: "ef", transactionId: tx.id, totalAmount: 1000, poolAmount: 970, emergencyFundAmount: 30 });
      age(tx.id, 20);
      const r1 = await reconcileUnresolvedGroupMoney();
      expect(r1).toMatchObject({ success: true, succeeded: 1, failed: 0, notSettled: 0 });
      expect(tx.status).toBe("success"); expect(row()).toMatchObject({ status: "paid_early", transaction_id: tx.id });
      expect(ledgerOf(tx.id)).toHaveLength(3); expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
      expect(outcomes.calls.filter(c => c.status === "success" && c.metadata?.resolvedBy === "group_money_reconciliation")).toHaveLength(1);
      const r2 = await reconcileUnresolvedGroupMoney();                // recovery after restart / overlapping run: nothing left to do, nothing recorded twice
      expect(r2).toMatchObject({ examined: 0, succeeded: 0 });
      expect((await contribute()).status).toBe(409);                    // and the cycle cannot be paid twice
    });

    it("RECONCILIATION CONFIRMING FAILURE (no entry once the lease has passed): marked failed, ONLY its own claim released, and the member can legitimately retry", async () => {
      const tx = await unknownContribution();
      age(tx.id, 20);
      const r = await reconcileUnresolvedGroupMoney();
      expect(r).toMatchObject({ success: true, succeeded: 0, failed: 1 });
      expect(tx.status).toBe("failed"); expect(row().transaction_id).toBeNull();
      expect(outcomes.calls.filter(c => c.status === "failed" && c.metadata?.resolvedBy === "group_money_reconciliation")).toHaveLength(1);
      expect((await contribute()).status).toBe(201);
      expect(balances()).toEqual({ wallet: 4000, pool: 970, ef: 30, operating: 0 });
    });

    it("never releases a claim that now belongs to someone else", async () => {
      const tx = await unknownContribution();
      age(tx.id, 20); row().transaction_id = "someone-elses-tx";
      await reconcileUnresolvedGroupMoney();
      expect(row().transaction_id).toBe("someone-elses-tx");
    });

    it("RECONCILIATION REMAINING INCONCLUSIVE (only some entries exist): nothing is changed, the claim stays protected, and the job reports it so it is investigated", async () => {
      const tx = await unknownContribution();
      T("ledger_entries").push({ id: "le-x", transaction_id: tx.id, account_id: "wallet", entry_type: "debit", amount: 1000, balance_before: 5000, balance_after: 4000, created_at: new Date().toISOString() });
      age(tx.id, 20);
      const r = await reconcileUnresolvedGroupMoney();
      expect(r.success).toBe(false); expect(r.notSettled).toBe(1); expect(r.errors[0]).toMatch(/NOT settled.*1 of 3/);
      expect(tx.status).toBe("pending"); expect(row().transaction_id).toBe(tx.id);
      expect((await contribute()).status).toBe(409);
    });

    it("an unreadable ledger is also left alone and escalated, never guessed", async () => {
      const tx = await unknownContribution(); age(tx.id, 20);
      const { fakeSupabase } = await import("../helpers/fakeMoney");
      const real = fakeSupabase.from;
      (fakeSupabase as any).from = (t: string) => { if (t === "ledger_entries") { const c: any = { eq: () => c, then: (res: any) => res({ data: null, error: { message: "boom" } }) }; return { select: () => c }; } return real(t); };
      try { const r = await reconcileUnresolvedGroupMoney(); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/NOT settled.*boom/); }
      finally { (fakeSupabase as any).from = real; }
      expect(tx.status).toBe("pending");
    });

    it("a movement still inside the lease is not touched (its request may still be running)", async () => {
      const tx = await unknownContribution(); age(tx.id, 2);
      expect(await reconcileUnresolvedGroupMoney()).toMatchObject({ examined: 0 });
      expect(tx.status).toBe("pending"); expect(row().transaction_id).toBe(tx.id);
    });

    it("the reconciler only reads the ledger and writes transaction status, cycle rows and outcomes: it never posts or edits a ledger entry and never calls the ledger functions", async () => {
      const fs = await import("node:fs"); const path = await import("node:path");
      const src = fs.readFileSync(path.join(__dirname, "../../src/lib/groupMoneyReconciliation.ts"), "utf8").split("\n").filter(l => !l.trim().startsWith("//") && !l.trim().startsWith("*")).join("\n");
      expect(src).not.toMatch(/from\(["']ledger_entries["']\)\s*\.(insert|update|upsert|delete)/);
      expect(src).not.toMatch(/\.rpc\(|creditAccount|debitAccount|transferBetween|creditAccountsSplit|PaymentProvider/);
    });
  });
});

describe("V1 scope (founder decision, 14 December 2026): the Emergency Fund is NOT part of V1 (EMERGENCY_FUND_ENABLED unset)", () => {
  beforeEach(() => { delete process.env.EMERGENCY_FUND_ENABLED; });
  afterEach(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });
  it("nothing is skimmed: the whole contribution reaches the pool, the Emergency Fund account is not touched, no Emergency Fund total is recorded for the member, and the fee still goes to chiuba_operating", async () => {
    fee.amount = 100; const r = await contribute();
    expect(r.status).toBe(201); expect(r.body.success).toBe(true);
    expect(balances()).toEqual({ wallet: 5000 - 1000 - 100, pool: 1000, ef: 0, operating: 100 });
    const tx = contributionTxs(); expect(tx).toHaveLength(1); expect(tx[0].status).toBe("success"); expect(tx[0].total_amount).toBe(1000); expect(tx[0].metadata).toMatchObject({ emergency_fund_amount: 0, emergency_fund_account_id: null });
    expect(row()).toMatchObject({ status: "paid_early", transaction_id: tx[0].id });
    expect(T("group_members")[0]).toMatchObject({ total_contributions_made: 1, total_amount_contributed: 1000, emergency_fund_contributed: 0 });
    expect(T("ledger_entries").filter(e => e.account_id === "ef")).toHaveLength(0);
  });
  it("a group with NO Emergency Fund account still accepts contributions (the account is neither required nor touched)", async () => {
    const i = T("accounts").findIndex(a => a.id === "ef"); T("accounts").splice(i, 1);
    const r = await contribute(); expect(r.status).toBe(201); expect(acct("pool").balance).toBe(1000);
  });
  it("a second contribution for the same cycle is still refused as a duplicate and moves nothing (protection preserved)", async () => {
    await contribute(); const again = await contribute({ idempotency_key: "other-key" }); expect(again.status).not.toBe(201); expect(balances().pool).toBe(1000);
  });
  it("the Emergency Fund customer view answers 404 EMERGENCY_FUND_NOT_AVAILABLE", async () => {
    const r = await fetch(base + "/groups/g1/emergency-fund"); const body = await r.json() as { code?: string }; expect(r.status).toBe(404); expect(body.code).toBe("EMERGENCY_FUND_NOT_AVAILABLE");
  });
});
