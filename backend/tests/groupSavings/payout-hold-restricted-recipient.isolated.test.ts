import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// These tests exercise the Emergency Fund ENABLED payout path (97% net contributions, shortfall cover, debt). The V1 default (off) is tested in v1-emergency-fund-scope.
vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });

// A4 (Day 78): a payout to a member whose wallet is restricted is HELD before any money-moving step. ISOLATED over the in-memory database and ledger (same harness as business-state-error-handling).
// Pins: no Emergency Fund claim or top-up, no payout transaction or ledger entry, rotation untouched, exactly one durable hold row and one notification however often the scheduler retries or races,
// fail-closed on an unreadable status, release only when the account is active again and then exactly one payout. Proves OUR logic over fakes; the table itself is a PROPOSED migration (20261126100000).

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
const emitted = vi.hoisted(() => ({ events: [] as any[] }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { emitted.events.push(e); return { id: "evt" }; } }));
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
import { db, resetAll, faults, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ROOT = path.resolve(__dirname, "../..");
const pay = (user = "u1") => executeGroupPayout({ groupId: "g1", recipientUserId: user, idempotencyKey: "group-payout-g1-cycle-1", initiatedBy: null } as any);

function seed(poolBalance: number, walletStatus: string | null) {
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "accounts", "transactions", "ledger_entries", "group_payout_holds"]) (db as any)[t] = [];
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
  );
  if (walletStatus) T("accounts").push({ id: "w1", owner_id: "u1", owner_type: "user", account_type: "user_main", account_status: walletStatus, balance: 0, account_number: "w" });
}
const state = () => JSON.stringify([T("groups"), T("group_members"), T("group_cycles"), T("group_cycle_contributions"), T("accounts"), T("transactions"), T("ledger_entries")]);
const holds = () => T("group_payout_holds");
const notices = () => emitted.events.filter((e) => e.eventType === "payout_delayed");
const payouts = () => T("transactions").filter((t) => t.transaction_type === "payout");
const efTxs = () => T("transactions").filter((t) => t.transaction_type === "emergency_fund_disbursement");

beforeEach(() => {
  resetAll(); emitted.events.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("a restricted recipient HOLDS the payout before any financial step", () => {
  it.each(["frozen", "closed", "suspended"])("a %s wallet with a SHORT pool (the Emergency Fund would be needed): held (423), no EF claim, no top-up, no payout transaction, no ledger entry, rotation untouched", async (status) => {
    seed(1940, status);
    const before = state();
    const r: any = await pay();
    expect(r.ok).toBe(false); expect(r.httpStatus).toBe(423); expect(r.held).toBe(true);
    expect(r.error).toMatch(/on hold because the recipient's account is restricted/); expect(r.error).toMatch(/keeps their place in the rotation/);
    expect(state()).toBe(before);                                                   // nothing at all changed: groups, members (payout_collected), cycle, contributions (ef_coverage_claimed_at), balances, transactions, ledger
    expect(T("group_cycle_contributions").find((c) => c.id === "c3").ef_coverage_claimed_at ?? null).toBeNull();
    expect(efTxs()).toEqual([]); expect(payouts()).toEqual([]); expect(T("ledger_entries")).toEqual([]);
    expect(T("accounts").find((a) => a.id === "ef").balance).toBe(500); expect(T("accounts").find((a) => a.id === "pool").balance).toBe(1940);
    expect(T("group_members").find((m) => m.user_id === "u1").payout_collected).toBe(false);
    expect(T("group_cycles").find((c) => c.id === "cy1")).toMatchObject({ cycle_number: 1, payout_recipient_user_id: "u1", status: "collecting" });
    expect(T("groups")[0].current_cycle).toBe(1);
    expect(holds()).toHaveLength(1);
    expect(holds()[0]).toMatchObject({ group_id: "g1", cycle_number: 1, recipient_user_id: "u1", status: "held", account_status: status, reason: status === "frozen" ? "account_frozen" : status === "closed" ? "account_closed" : "account_restricted" });
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({ aggregateId: "u1", payload: { groupId: "g1", cycle: 1, reason: "recipient_account_restricted" } });
    expect(notices()[0].payload.expectedBy).toBeUndefined();                          // no date is promised
  });

  it("five scheduler runs in a row: still one hold row, one notification, and no financial change", async () => {
    seed(1940, "frozen");
    const before = state();
    for (let i = 0; i < 5; i++) { const r: any = await pay(); expect(r.httpStatus).toBe(423); }
    expect(state()).toBe(before); expect(holds()).toHaveLength(1); expect(notices()).toHaveLength(1);
  });

  it("five CONCURRENT runs: one hold row (the partial unique index), one notification, no financial change", async () => {
    seed(1940, "frozen");
    const before = state();
    const rs: any[] = await Promise.all([pay(), pay(), pay(), pay(), pay()]);
    expect(rs.every((r) => r.httpStatus === 423)).toBe(true);
    expect(state()).toBe(before); expect(holds()).toHaveLength(1); expect(notices()).toHaveLength(1);
  });

  it("a MISSING wallet is not a hold: the existing 'Recipient wallet not found' answer, no hold row, no notification", async () => {
    seed(3000, null);
    const r: any = await pay();
    expect(r).toMatchObject({ ok: false, httpStatus: 404, error: "Recipient wallet not found" });
    expect(holds()).toEqual([]); expect(notices()).toEqual([]);
  });

  it("FAIL CLOSED: an unreadable account status holds the payout for the run, pays nothing and sends no notification", async () => {
    seed(3000, "active");
    const real = (fakeSupabase as any).from;
    (fakeSupabase as any).from = (t: string) => { if (t === "accounts") { const q: any = { select: () => q, eq: () => q, then: (res: any) => res({ data: null, error: { message: "connection reset" } }) }; return q; } return real(t); };
    const before = state();
    const r: any = await pay();
    (fakeSupabase as any).from = real;
    expect(r).toMatchObject({ ok: false, httpStatus: 423, held: true });
    expect(state()).toBe(before); expect(holds()).toEqual([]); expect(notices()).toEqual([]);
  });

  it("if the HOLD ROW cannot be written the payout still does not proceed, and no notification is sent (it could not be de-duplicated)", async () => {
    seed(1940, "frozen");
    faults.failInsert = { table: "group_payout_holds", code: "XX000", message: "disk full" };
    const before = state();
    const r: any = await pay();
    expect(r).toMatchObject({ ok: false, httpStatus: 423, held: true });
    expect(state()).toBe(before); expect(holds()).toEqual([]); expect(notices()).toEqual([]);
  });
});

describe("release: only when the account is active again, then exactly one payout", () => {
  it("unfreeze: the hold is marked released once and the payout is paid exactly once through the existing path; later runs pay nothing more", async () => {
    seed(3000, "frozen");
    expect(((await pay()) as any).httpStatus).toBe(423);
    T("accounts").find((a) => a.id === "w1").account_status = "active";
    const r: any = await pay();
    expect(r.ok).toBe(true);
    expect(holds()).toHaveLength(1); expect(holds()[0]).toMatchObject({ status: "released", release_note: "recipient account active again" }); expect(holds()[0].released_at).toBeTruthy();
    expect(payouts()).toHaveLength(1); expect(T("ledger_entries").filter((e) => e.transaction_id === payouts()[0].id)).toHaveLength(2);
    expect(T("accounts").find((a) => a.id === "w1").balance).toBe(2910); expect(T("accounts").find((a) => a.id === "pool").balance).toBe(90);
    await pay(); await pay();
    expect(payouts()).toHaveLength(1); expect(T("accounts").find((a) => a.id === "w1").balance).toBe(2910); expect(notices()).toHaveLength(1);
  });

  it("CONCURRENT release attempts after the unfreeze cannot double-pay: one payout transaction, one credit", async () => {
    seed(3000, "frozen");
    await pay();
    T("accounts").find((a) => a.id === "w1").account_status = "active";
    await Promise.all([pay(), pay(), pay(), pay()]);
    expect(payouts()).toHaveLength(1);
    expect(T("accounts").find((a) => a.id === "w1").balance).toBe(2910);
    expect(holds().filter((h) => h.status === "released")).toHaveLength(1);
  });

  it("re-freezing after a release in the SAME cycle before payment creates a new hold (the old one stays as history) and notifies again once", async () => {
    seed(1940, "frozen");
    await pay();
    T("accounts").find((a) => a.id === "w1").account_status = "active";
    // release happens on the next attempt; simulate it by calling with a full pool so the payout is not completed here: just release via a short-lived active evaluation
    const { evaluatePayoutHold } = await import("../../src/lib/payoutHold");
    expect(await evaluatePayoutHold({ groupId: "g1", groupName: "Ajo", cycle: 1, recipientUserId: "u1" })).toMatchObject({ held: false, released: true });
    T("accounts").find((a) => a.id === "w1").account_status = "frozen";
    expect(((await pay()) as any).httpStatus).toBe(423);
    expect(holds().map((h) => h.status).sort()).toEqual(["held", "released"]); expect(notices()).toHaveLength(2);
  });
});

describe("source guarantees", () => {
  const eng = fs.readFileSync(path.join(ROOT, "src/lib/payoutEngine.ts"), "utf8").replace(/\r\n/g, "\n"); // platform-independent: a Windows (CRLF) working copy must not change what the source-order assertions see
  it("the hold check runs BEFORE the pool lookup, every Emergency Fund claim/top-up and the payout transaction, and only when money has not already moved", () => {
    const at = eng.indexOf("evaluatePayoutHold({ groupId");
    expect(at).toBeGreaterThan(0);
    expect(eng.indexOf("if (!moneyAlreadyMoved) {\n      const hold")).toBeGreaterThan(0);
    for (const later of ["getGroupPoolAccount(groupId)", "ef_coverage_claimed_at", "emergency_fund_disbursement", "insertIdempotentTransaction"]) {
      const fn = eng.indexOf("export async function executeGroupPayout"); const i = eng.indexOf(later, fn); expect(i, later).toBeGreaterThan(at);
    }
  });
  it("the module reads accounts.account_status only (no profile column) and has no ledger or provider call", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/payoutHold.ts"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).toMatch(/account_status/); expect(src).not.toMatch(/profiles|user_profiles|account_status.*profile/);
    expect(src).not.toMatch(/ledger|creditAccount|debitAccount|transferBetween|rpc\(|paymentProvider/);
  });
  it("the admin read route exists, needs freeze_user, only reads, and there is no release or override endpoint", () => {
    const a = fs.readFileSync(path.join(ROOT, "src/routes/admin.ts"), "utf8");
    const h = a.slice(a.indexOf('router.get("/group-payout-holds"'), a.indexOf("// POST /admin/suspense/:transactionId/resolve"));
    expect(h).toMatch(/freeze_user/); expect(h).not.toMatch(/\.insert\(|\.update\(|\.delete\(|\.rpc\(/);
    expect(a.match(/group-payout-holds/g)!.length).toBe(2);   // the comment and the single GET route
    expect(a).not.toMatch(/router\.(post|put|patch|delete)\("\/group-payout-holds/);
  });
  it("the proposed migration gives one HELD row per group and cycle and no API role any access", () => {
    const m = fs.readFileSync(path.join(ROOT, "../supabase/proposed/20261126100000_group_payout_holds.sql"), "utf8");
    expect(m).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS ux_group_payout_holds_one_held ON public\.group_payout_holds \(group_id, cycle_number\) WHERE status = 'held'/);
    expect(m).toMatch(/REVOKE ALL ON public\.group_payout_holds FROM PUBLIC, anon, authenticated, service_role/);
    expect(m).not.toMatch(/GRANT[^;]*(DELETE|TRUNCATE)/);
  });
});
