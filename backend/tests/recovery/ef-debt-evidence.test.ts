import { describe, it, expect, vi, beforeEach } from "vitest";

// Emergency Fund debt: a debt may exist, block a member, be deducted from a payout, be nagged about or be repaid only while the
// disbursement it is for is PROVEN (status success AND the ledger pair). The same scenarios run against the CURRENT module and
// the PROPOSED one (backend/proposed/). Where the current module is wrong, the scenario is pinned with it.fails (SHOW_DEFECTS=1
// runs them as ordinary tests to read the failure). In-memory database; nothing touches the network or any project.

const rpc = vi.hoisted(() => ({ repay: vi.fn() }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { (globalThis as any).__efEvents.push(e); return { id: "e" }; } }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/ledger", () => ({ processVoluntaryDebtRepayment: (...a: unknown[]) => rpc.repay(...a) }));
vi.mock("../../src/lib/groupAccounts", () => ({
  getUserAccount: async (userId: string) => (await import("../helpers/fakeMoney")).db.accounts.find((a: any) => a.owner_id === userId && a.account_type === "user_main") ?? null,
  getGroupEmergencyFundAccount: async (gid: string) => (await import("../helpers/fakeMoney")).db.accounts.find((a: any) => a.owner_id === gid && a.account_type === "group_emergency_fund") ?? null,
  getGroupPoolAccount: async (gid: string) => (await import("../helpers/fakeMoney")).db.accounts.find((a: any) => a.owner_id === gid && a.account_type === "group_pool") ?? null,
}));

import * as current from "../../src/lib/emergencyFundDebt";
import * as proposed from "../../proposed/emergencyFundDebt.proposed";
import { db, fakeLedger, fakeSupabase, resetAll } from "../helpers/fakeMoney";

type Impl = typeof current;
const rows = (t: string) => ((db as any)[t] ??= []) as any[];
const G = "group-1", USER = "user-1";
let n = 0;

beforeEach(() => {
  resetAll(); n = 0; (globalThis as any).__efEvents = [];
  rpc.repay.mockReset(); rpc.repay.mockResolvedValue({ appliedAmount: 30, debtRemainingAfter: 0, debtStatusAfter: "repaid" });
  vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined);
  rows("accounts").push(
    { id: "ef", owner_id: G, owner_type: "group", account_type: "group_emergency_fund", balance: 20_000 },
    { id: "pool", owner_id: G, owner_type: "group", account_type: "group_pool", balance: 0 },
    { id: "wallet", owner_id: USER, owner_type: "user", account_type: "user_main", balance: 5_000 },
  );
});

/** A shortfall cover for cycle 1. `ledger` posts the real pair; `status` is the final transaction status. */
async function cover(o: { amount?: number; status?: string; ledger?: boolean; cycle?: number } = {}) {
  const { amount = 600, status = "success", ledger = true, cycle = 1 } = o;
  const id = `ef-tx-${++n}`;
  rows("transactions").push({ id, transaction_type: "emergency_fund_disbursement", status, total_amount: amount, created_at: new Date(Date.now() + n).toISOString(),
    metadata: { group_id: G, cycle, reason: "payout_shortfall_cover" } });
  if (ledger) await fakeLedger.transferBetweenAccounts({ senderAccountId: "ef", recipientAccountId: "pool", transactionId: id, amount });
  return id;
}
const missed = (cycle = 1, user = USER) => rows("group_cycle_contributions").push({ id: `gcc-${++n}`, group_id: G, cycle_number: cycle, member_id: `m-${n}`, user_id: user, status: "missed" });
const debts = () => rows("group_emergency_fund_debts");
const reconcile = (impl: Impl, cycle = 1) => impl.reconcileEmergencyFundDebtsForCycle({ groupId: G, groupName: "G", cycleNumber: cycle, contributionAmount: 600 });
/** An existing debt row, as the live data has them: `disbursement` says what it points at. */
const debt = (disbursement: string, o: { remaining?: number; user?: string; status?: string } = {}) => {
  const id = `debt-${++n}`;
  rows("group_emergency_fund_debts").push({ id, group_id: G, cycle_number: 1, member_id: `m-${n}`, user_id: o.user ?? USER, group_cycle_contribution_id: `c-${n}`,
    disbursement_transaction_id: disbursement, original_amount: 600, repaid_amount: 0, remaining_amount: o.remaining ?? 600, status: o.status ?? "outstanding", created_at: new Date(Date.now() + n).toISOString() });
  return id;
};

function scenario(name: string, fn: (impl: Impl) => Promise<void>, opts: { currentIsWrong?: boolean; proposedOnly?: boolean } = {}) {
  it(`proposed: ${name}`, () => fn(proposed as unknown as Impl));
  if (opts.proposedOnly) return;
  const pin = process.env.SHOW_DEFECTS ? it : it.fails;
  (opts.currentIsWrong ? pin : it)(`current${opts.currentIsWrong ? " (KNOWN DEFECT)" : ""}: ${name}`, () => fn(current));
}

describe("a debt is created only for a disbursement the ledger proves", () => {
  scenario("a successful, ledger-backed disbursement creates the debt and points at it", async (impl) => {
    const d = await cover(); missed();
    const r = await reconcile(impl);
    expect(r.created).toBe(1);
    expect(debts()).toHaveLength(1);
    expect(debts()[0].disbursement_transaction_id).toBe(d);
  });

  scenario("a FAILED disbursement (the transfer threw) creates no debt", async (impl) => {
    await cover({ status: "failed", ledger: false }); missed();
    const r = await reconcile(impl);
    expect(r.created).toBe(0);
    expect(debts()).toHaveLength(0);
  }, { currentIsWrong: true });

  scenario("a PENDING disbursement (in flight, or the process died before the transfer) creates no debt", async (impl) => {
    await cover({ status: "pending", ledger: false }); missed();
    expect((await reconcile(impl)).created).toBe(0);
    expect(debts()).toHaveLength(0);
  }, { currentIsWrong: true });

  scenario("a 'success' disbursement with NO ledger movement (the live fixtures) creates no debt", async (impl) => {
    await cover({ ledger: false }); missed();
    expect((await reconcile(impl)).created).toBe(0);
    expect(debts()).toHaveLength(0);
  }, { currentIsWrong: true });

  scenario("a retry: the first attempt FAILED, the second succeeded: the debt points at the successful one", async (impl) => {
    await cover({ status: "failed", ledger: false });
    const ok = await cover();
    missed();
    await reconcile(impl);
    expect(debts()).toHaveLength(1);
    expect(debts()[0].disbursement_transaction_id).toBe(ok);
    expect(debts()[0].reconciliation_note.sumToppedUp).toBe(600);        // only the money that really moved
  }, { currentIsWrong: true });

  scenario("a duplicate request (reconcile twice) leaves exactly one debt and does not re-notify", async (impl) => {
    await cover(); missed();
    await reconcile(impl); await reconcile(impl);
    expect(debts()).toHaveLength(1);
    expect((globalThis as any).__efEvents.filter((e: any) => e.eventType === "emergency_fund_debt_created")).toHaveLength(1);
  });

  scenario("repayment progress is never reset by a later reconcile", async (impl) => {
    await cover(); missed();
    await reconcile(impl);
    Object.assign(debts()[0], { repaid_amount: 200, remaining_amount: 400, status: "partially_repaid" });
    await reconcile(impl);
    expect(debts()[0]).toMatchObject({ repaid_amount: 200, status: "partially_repaid" });
  });

  scenario("evidence unreadable: no debt is created and nothing throws; the next attempt creates it", async (impl) => {
    await cover(); missed();
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      if (t !== "ledger_entries") return real(t);
      const b: any = { select: () => b, in: () => b, eq: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "timeout" } }).then(res) };
      return b;
    });
    await expect(reconcile(impl)).resolves.toMatchObject({ created: 0 });
    expect(debts()).toHaveLength(0);
    vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await reconcile(impl)).created).toBe(1);
  }, { proposedOnly: true });
});

describe("an unproven debt is not enforced", () => {
  const unproven = () => { const tx = `ghost-${++n}`; rows("transactions").push({ id: tx, transaction_type: "emergency_fund_disbursement", status: "success", total_amount: 30, metadata: {} }); return tx; };

  scenario("it is not deducted from the member's payout, a proven one is", async (impl) => {
    const bad = debt(unproven());
    const good = debt(await cover());
    const list = await impl.getOutstandingDebtsForMemberInGroup(USER, G);
    expect(list.map(d => d.id)).toEqual([good]);
    expect(list.map(d => d.id)).not.toContain(bad);
  }, { currentIsWrong: true });

  scenario("it does not block the member from creating or joining groups", async (impl) => {
    debt(unproven());
    expect((await impl.getOutstandingDebtSummary(USER)).hasOutstanding).toBe(false);
    debt(await cover());
    const s = await impl.getOutstandingDebtSummary(USER);
    expect(s.hasOutstanding).toBe(true);
    expect(s.debtCount).toBe(1);
  }, { currentIsWrong: true });

  scenario("the member cannot be made to repay it, and no repayment function is called", async (impl) => {
    const bad = debt(unproven());
    const r = await impl.voluntarilyRepayDebt({ userId: USER, debtId: bad, amount: 30 });
    expect(r.ok).toBe(false);
    expect((r as any).httpStatus).toBe(409);
    expect(rpc.repay).not.toHaveBeenCalled();
    expect(rows("transactions").filter(t => t.transaction_type === "emergency_fund_repayment")).toHaveLength(0);   // not even a pending row
  }, { currentIsWrong: true });

  scenario("a proven debt can be repaid voluntarily (the repayment function is called once)", async (impl) => {
    const good = debt(await cover(), { remaining: 600 });
    rows("accounts").find(a => a.id === "wallet").balance = 5_000;
    const r = await impl.voluntarilyRepayDebt({ userId: USER, debtId: good, amount: 30 });
    expect(r.ok).toBe(true);
    expect(rpc.repay).toHaveBeenCalledTimes(1);
  });

  scenario("a repayment request for someone else's debt, or an unknown debt, is still refused", async (impl) => {
    const good = debt(await cover(), { user: "other-user" });
    expect(((await impl.voluntarilyRepayDebt({ userId: USER, debtId: good, amount: 30 })) as any).httpStatus).toBe(403);
    expect(((await impl.voluntarilyRepayDebt({ userId: USER, debtId: "nope", amount: 30 })) as any).httpStatus).toBe(404);
  });

  scenario("no reminder is sent about an unproven debt; one is sent about a proven debt", async (impl) => {
    debt(unproven(), { user: "debtor-bad" });
    debt(await cover(), { user: "debtor-good" });
    await impl.runEmergencyFundDebtReminders();
    const told = (globalThis as any).__efEvents.filter((e: any) => e.eventType === "emergency_fund_debt_outstanding_reminder").map((e: any) => e.aggregateId);
    expect(told).toEqual(["debtor-good"]);
  }, { currentIsWrong: true });

  scenario("group health does not count an unproven debt as exposure", async (impl) => {
    debt(unproven(), { user: "debtor-bad" });
    expect(await impl.computeGroupEfUsagePenalty(G, 10)).toBe(0);
    debt(await cover(), { user: "debtor-good" });
    expect(await impl.computeGroupEfUsagePenalty(G, 10)).toBeGreaterThan(0);
  }, { currentIsWrong: true });

  scenario("evidence unreadable: the payout deducts nothing (and does not fail), eligibility keeps counting, reminders send nothing", async (impl) => {
    debt(await cover());
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      if (t !== "ledger_entries") return real(t);
      const b: any = { select: () => b, in: () => b, eq: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "timeout" } }).then(res) };
      return b;
    });
    expect(await impl.getOutstandingDebtsForMemberInGroup(USER, G)).toEqual([]);
    expect((await impl.getOutstandingDebtSummary(USER)).hasOutstanding).toBe(true);
    const r = await impl.runEmergencyFundDebtReminders();
    expect((globalThis as any).__efEvents.filter((e: any) => e.eventType === "emergency_fund_debt_outstanding_reminder")).toHaveLength(0);
    expect(r.success).toBe(false);
  }, { proposedOnly: true });
});
