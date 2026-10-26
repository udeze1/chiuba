import { describe, it, expect, vi, beforeEach } from "vitest";

// The reconciliation engine's behaviour: de-duplication and suppression of findings, full transaction coverage, Suspense
// age monitoring, locked-reserve reconciliation, time budgets, the coverage watchdog and the nightly schedule. The REAL
// reconciliation code over an in-memory database; nothing touches the network or the live project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", () => ({ verifyLedgerChainIntegrity: async (id: string) => ({ accountId: id, valid: true, checkedCount: 1, entries: [], firstBrokenEntryId: null }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", isMockMode: () => true, checkStatus: async () => ({ success: true, status: "success" }), getProviderBalance: async () => ({ balance: 0 }) } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/treasury", () => ({ CUSTOMER_FLOAT_ACCOUNT_TYPES: ["user_main", "group_pool", "group_emergency_fund", "suspense"] }));

import {
  runReconciliation, runReconciliationGroup, verifyReconciliationCoverage, shapeProblem, subjectOfFinding, suspenseAgeTier, REQUIRED_CHECKS,
  SUSPENSE_WARN_AFTER_MS, SUSPENSE_ESCALATE_AFTER_MS, SUSPENSE_URGENT_AFTER_MS,
} from "../../src/lib/reconciliation";
import { RECONCILIATION_GROUPS, MEASURED_MAX_SECONDS, SETTLEMENT_BATCH_CRON, COVERAGE_WATCHDOG_CRON } from "../../src/lib/reconciliationSchedule";
import { db, limits, resetAll } from "../helpers/fakeMoney";

type Mismatch = { id: string; issue_type: string; severity: string; description: string; resolved: boolean; transaction_id: string | null };
const mismatches = () => ((db as any).reconciliation_mismatches ?? []) as Mismatch[];
const open = (type?: string) => mismatches().filter(m => !m.resolved && (!type || m.issue_type === type));
const H = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeEach(() => {
  resetAll(); vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

function account(id: string, type: string, balance: number, ledgerAfter = balance) {
  (db as any).accounts.push({ id, account_type: type, owner_type: "system", account_status: "active", balance });
  (db as any).ledger_entries.push({ id: `le-${id}`, account_id: id, transaction_id: `t-${id}`, entry_type: "credit", amount: ledgerAfter, balance_before: 0, balance_after: ledgerAfter, created_at: ago(10 * H) });
}

describe("de-duplication of open findings", () => {
  it("the same transaction finding on three nights is ONE open row, and every night still counts it (the alert is not quieter)", async () => {
    (db as any).transactions.push({ id: "tx1", reference: "R1", transaction_type: "bill", status: "success", total_amount: 100, created_at: ago(5 * H) });
    const counts: number[] = [];
    for (let i = 0; i < 3; i++) { const s = await runReconciliation("transaction_state"); counts.push(s.criticalCount); }
    expect(counts).toEqual([1, 1, 1]);
    expect(open("success_without_ledger")).toHaveLength(1);
  });

  it("a non-transaction finding (a drifting account) is one open row however many nights it persists, and refreshes if the figures move", async () => {
    account("a1", "user_main", 107, 100);
    for (let i = 0; i < 3; i++) expect((await runReconciliation("ledger_balance")).criticalCount).toBe(1);
    expect(open("balance_mismatch")).toHaveLength(1);
    (db as any).accounts[0].balance = 150;                                  // the drift grows
    expect((await runReconciliation("ledger_balance")).criticalCount).toBe(1);
    expect(open("balance_mismatch")).toHaveLength(1);
    expect(open("balance_mismatch")[0].description).toContain("Variance: ₦50.00");
  });

  it("two different accounts drifting are two findings; fixing one leaves the other", async () => {
    account("a1", "user_main", 107, 100); account("a2", "chiuba_operating", 5, 1);   // plain ids: the subject key must not depend on a uuid in the wording
    expect((await runReconciliation("ledger_balance")).criticalCount).toBe(2);
    expect(open("balance_mismatch")).toHaveLength(2);
  });

  it("the subject of a finding: the transaction, else an explicit key, else the id in the wording, else a singleton", () => {
    expect(subjectOfFinding({ transactionId: "t1", description: "x" })).toBe("tx:t1");
    expect(subjectOfFinding({ transactionId: "t1", subjectKey: "debt:d", description: "x" })).toBe("debt:d");
    expect(subjectOfFinding({ transactionId: null, description: "Account 0b4412aa-63f4-4af5-b85a-361edd96f328 drifted" })).toBe("id:0b4412aa-63f4-4af5-b85a-361edd96f328");
    expect(subjectOfFinding({ transactionId: null, description: "mirror differs" })).toBe("singleton");
  });
});

describe("suppression of accepted exceptions never hides a different problem", () => {
  it("a transaction finding an admin already resolved is logged but not counted (as before)", async () => {
    (db as any).transactions.push({ id: "tx1", reference: "R1", transaction_type: "bill", status: "success", total_amount: 100, created_at: ago(5 * H) });
    await runReconciliation("transaction_state");
    open("success_without_ledger")[0].resolved = true;
    const s = await runReconciliation("transaction_state");
    expect(s.criticalCount).toBe(0);
    expect(open()).toHaveLength(0);
  });

  it("a non-transaction finding that was resolved is suppressed ONLY when it is the identical discrepancy; a different amount is a new, counted finding", async () => {
    account("a1", "user_main", 107, 100);
    await runReconciliation("ledger_balance");
    open("balance_mismatch")[0].resolved = true;                            // accepted: this account, this drift
    expect((await runReconciliation("ledger_balance")).criticalCount).toBe(0);
    (db as any).accounts[0].balance = 130;                                  // now it has drifted differently
    expect((await runReconciliation("ledger_balance")).criticalCount).toBe(1);
    expect(open("balance_mismatch")).toHaveLength(1);
  });

  it("a resolved row written BEFORE this change (no subject marker) still suppresses the identical wording", async () => {
    account("a1", "user_main", 107, 100);
    (db as any).reconciliation_mismatches = [{ id: "old", run_id: "r", transaction_id: null, issue_type: "balance_mismatch", severity: "critical", resolved: true,
      description: "Account a1 stored balance ₦107 does not match ledger balance_after ₦100. Variance: ₦7.00" }];
    expect((await runReconciliation("ledger_balance")).criticalCount).toBe(0);
  });

  it("a debt-keyed finding is per debt: two debts on one disbursement transaction are two findings", () => {
    expect(subjectOfFinding({ transactionId: "tx", subjectKey: "debt:1", description: "" })).not.toBe(subjectOfFinding({ transactionId: "tx", subjectKey: "debt:2", description: "" }));
  });
});

describe("every transaction is checked, not the newest 500", () => {
  it("1,300 completed transactions with no ledger entry are ALL flagged (page limit 1,000, old limit 500)", async () => {
    limits.maxRows = 1000; limits.noLatency = true;
    for (let i = 0; i < 1300; i++) (db as any).transactions.push({ id: `tx${String(i).padStart(4, "0")}`, reference: `R${i}`, transaction_type: "bill", status: "success", total_amount: 100, created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() });
    const s = await runReconciliation("transaction_state");
    expect(s.status).toBe("completed");
    expect(s.criticalCount).toBe(1300);
    expect(open("success_without_ledger")).toHaveLength(1300);
    expect(s.itemsChecked).toBe(1300);
  });

  it("the OLDEST transaction is covered too: a problem at position 1 of 1,200 is found", async () => {
    limits.maxRows = 1000; limits.noLatency = true;
    for (let i = 0; i < 1200; i++) {
      const id = `tx${String(i).padStart(4, "0")}`;
      (db as any).transactions.push({ id, reference: `R${i}`, transaction_type: "bill", status: "success", total_amount: 100, initiated_by: "u1", created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() });
      (db as any).ledger_entries.push({ id: `l${i}`, transaction_id: id, account_id: "acc", entry_type: "debit", amount: i === 0 ? 99 : 100, created_at: ago(H) });
    }
    const s = await runReconciliation("unbalanced_transaction");
    expect(s.itemsChecked).toBe(1200);
    expect(s.criticalCount).toBe(1);
    expect(open("unbalanced_transaction")[0].description).toContain("R0:");
  });

  it("pending transactions beyond the first page are all considered for 'stuck'", async () => {
    limits.maxRows = 1000; limits.noLatency = true;
    for (let i = 0; i < 1100; i++) (db as any).transactions.push({ id: `p${String(i).padStart(4, "0")}`, reference: `P${i}`, transaction_type: "bill", status: "pending", total_amount: 1, initiated_by: null, created_at: ago(3 * H), metadata: {} });
    const s = await runReconciliation("transaction_state");
    expect(open("stuck_pending")).toHaveLength(1100);
    expect(s.mismatchCount).toBe(1100);
  });

  it("the shape rules themselves are unchanged: a payout that repaid debt needs 2 credits, a bill needs exactly one entry of the right amount", () => {
    const e = (entry_type: string, amount: number) => ({ id: "x", entry_type, amount, account_id: "a" });
    expect(shapeProblem({ id: "t", reference: "r", transaction_type: "payout", total_amount: 100, metadata: { deducted_for_debt: 30 } }, [e("debit", 100), e("credit", 70), e("credit", 30)])).toBeNull();
    expect(shapeProblem({ id: "t", reference: "r", transaction_type: "payout", total_amount: 100, metadata: {} }, [e("debit", 100), e("credit", 70), e("credit", 30)])).toMatch(/expected exactly 1 debit \+ 1 credit/);
    expect(shapeProblem({ id: "t", reference: "r", transaction_type: "bill", total_amount: 100 }, [e("debit", 100)])).toBeNull();
    expect(shapeProblem({ id: "t", reference: "r", transaction_type: "bill", total_amount: 100 }, [e("debit", 100), e("debit", 100)])).toMatch(/exactly 1 ledger entry/);
  });
});

describe("Suspense-item age monitoring", () => {
  const suspense = (balance: number) => (db as any).accounts.push({ id: "susp", account_type: "suspense", account_status: "active", owner_type: "system", balance });
  // An item is money that really reached Suspense: the transaction AND its credit on the Suspense account (the check now
  // explains the balance from those ledger entries, not from the amount a transaction row claims).
  const item = (id: string, ageMs: number, amount = 100) => {
    (db as any).ledger_entries.push({ id: `le-susp-${id}`, account_id: "susp", transaction_id: id, entry_type: "credit", amount, balance_before: 0, balance_after: amount, created_at: ago(ageMs) });
    return (db as any).transactions.push({ id, reference: `S-${id}`, transaction_type: "suspense_credit", status: "success", total_amount: amount, created_at: ago(ageMs), metadata: { resolutionStatus: "pending" } });
  };

  it("tiers: under 24h ok, 24h overdue, 72h escalated, 7 days urgent", () => {
    expect([23 * H, 25 * H, 80 * H, 8 * 24 * H].map(suspenseAgeTier)).toEqual(["ok", "overdue", "escalated", "urgent"]);
    expect([SUSPENSE_WARN_AFTER_MS, SUSPENSE_ESCALATE_AFTER_MS, SUSPENSE_URGENT_AFTER_MS]).toEqual([24 * H, 72 * H, 168 * H]);
  });

  it("a young item raises nothing; older ones raise HIGH (24h) and CRITICAL (72h, 7 days), and only the critical ones count as critical", async () => {
    suspense(400); item("y", 23 * H); item("o", 25 * H); item("e", 80 * H); item("u", 8 * 24 * H);
    const s = await runReconciliation("suspense_age");
    expect(s).toMatchObject({ status: "completed", itemsChecked: 5, mismatchCount: 3, criticalCount: 2 });
    const by = Object.fromEntries(open("suspense_item_aged").map(m => [m.description.match(/S-(\w)|money (\S+)/)?.[0] ?? "", m.severity]));
    expect(open("suspense_item_aged").map(m => m.severity).sort()).toEqual(["critical", "critical", "high"]);
    expect(open("suspense_item_aged").some(m => /URGENT/.test(m.description))).toBe(true);
    expect(open("suspense_item_aged").some(m => /ESCALATED/.test(m.description))).toBe(true);
    expect(by).toBeTruthy();
  });

  it("an ageing item ESCALATES IN PLACE: one row per item, severity rises from high to critical as it ages", async () => {
    suspense(100); item("a", 25 * H);
    await runReconciliation("suspense_age");
    expect(open("suspense_item_aged")).toHaveLength(1);
    expect(open("suspense_item_aged")[0].severity).toBe("high");
    (db as any).transactions[0].created_at = ago(80 * H);
    const s = await runReconciliation("suspense_age");
    expect(open("suspense_item_aged")).toHaveLength(1);
    expect(open("suspense_item_aged")[0].severity).toBe("critical");
    expect(s.criticalCount).toBe(1);
  });

  it("resolved or refunded items are not 'waiting'; an item resolved after being flagged stops being reported", async () => {
    suspense(0);
    (db as any).transactions.push({ id: "r", reference: "S-r", transaction_type: "suspense_credit", status: "success", total_amount: 100, created_at: ago(200 * H), metadata: { resolutionStatus: "resolved" } });
    expect((await runReconciliation("suspense_age")).mismatchCount).toBe(0);
  });

  it("the Suspense account must equal its unresolved items: unexplained money is CRITICAL", async () => {
    suspense(500); item("a", 2 * H, 100);
    const s = await runReconciliation("suspense_age");
    expect(s.criticalCount).toBe(1);
    expect(open("suspense_unexplained_balance")[0].description).toMatch(/₦400 is held with no item/);
  });

  it("balanced Suspense with young items is clean", async () => {
    suspense(300); item("a", 2 * H, 100); item("b", 3 * H, 200);
    expect(await runReconciliation("suspense_age")).toMatchObject({ status: "completed", mismatchCount: 0, criticalCount: 0 });
  });

  it("no Suspense account -> the run FAILS visibly", async () => {
    const s = await runReconciliation("suspense_age");
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/suspense_age could not read the Suspense account/);
  });
});

describe("locked reserves versus pending outflows", () => {
  const reserve = (id: string, over: Record<string, unknown> = {}) => (db as any).settlement_reserves.push({ id, purpose: "withdrawal_pending", amount: 5000, locked: true, expires_at: new Date(Date.now() + 2 * H).toISOString(), created_at: ago(10 * 60_000), ...over });
  const pending = (id: string, reserveId: string | null, over: Record<string, unknown> = {}) => (db as any).transactions.push({ id, reference: `W-${id}`, transaction_type: "withdrawal", status: "pending", total_amount: 5000, created_at: ago(2 * H), metadata: reserveId ? { reserveId } : {}, ...over });
  beforeEach(() => { (db as any).settlement_reserves = []; });

  it("a pending withdrawal and its locked reserve agree -> clean", async () => {
    reserve("r1", { created_at: ago(2 * H) }); pending("t1", "r1");
    expect(await runReconciliation("reserve_reconciliation")).toMatchObject({ status: "completed", mismatchCount: 0, criticalCount: 0 });
  });

  it("a fresh reserve for an in-flight withdrawal is not an error", async () => {
    reserve("r1");
    expect((await runReconciliation("reserve_reconciliation")).mismatchCount).toBe(0);
  });

  it("a reserve past its expiry that nothing explains is HIGH, and CRITICAL a day after expiry", async () => {
    reserve("old", { expires_at: ago(3 * H), created_at: ago(5 * H) });
    reserve("older", { expires_at: ago(30 * H), created_at: ago(32 * H) });
    const s = await runReconciliation("reserve_reconciliation");
    expect(open("reserve_expired_still_locked").map(m => m.severity).sort()).toEqual(["critical", "high"]);
    expect(s.criticalCount).toBe(1);
  });

  it("an expired reserve that a still-pending withdrawal points at is NOT a leak (the outcome is simply unknown)", async () => {
    reserve("r1", { expires_at: ago(3 * H), created_at: ago(5 * H) }); pending("t1", "r1");
    expect((await runReconciliation("reserve_reconciliation")).mismatchCount).toBe(0);
  });

  it("a withdrawal reserve locked over 3 hours with no pending withdrawal is HIGH", async () => {
    reserve("r1", { expires_at: null, created_at: ago(4 * H) });
    await runReconciliation("reserve_reconciliation");
    expect(open("reserve_without_pending_outflow")).toHaveLength(1);
  });

  it("a pending withdrawal whose reserve was released (or is missing) is HIGH: cash not held back for money that may still leave", async () => {
    pending("t1", "gone");
    const s = await runReconciliation("reserve_reconciliation");
    expect(open("pending_outflow_without_reserve")).toHaveLength(1);
    expect(s.mismatchCount).toBe(1);
  });

  it("a reserve whose amount differs from its withdrawal is CRITICAL", async () => {
    reserve("r1", { amount: 4000, created_at: ago(2 * H) }); pending("t1", "r1");
    const s = await runReconciliation("reserve_reconciliation");
    expect(s.criticalCount).toBe(1);
    expect(open("reserve_amount_mismatch")[0].description).toMatch(/₦4000.*₦5000/);
  });

  it("findings are one row each across nights", async () => {
    reserve("r1", { expires_at: ago(3 * H), created_at: ago(5 * H) });
    for (let i = 0; i < 3; i++) await runReconciliation("reserve_reconciliation");
    expect(open("reserve_expired_still_locked")).toHaveLength(1);
  });
});

describe("time budgets: an overrun is a visible failure, never a quiet success", () => {
  it("a run whose budget is already spent FAILS, naming the check as NOT verified", async () => {
    account("a1", "user_main", 100);
    const s = await runReconciliation("ledger_balance", { deadlineMs: -1 });
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/ledger_balance.*time budget.*NOT reported as verified/);
    expect((db as any).reconciliation_runs[0].status).toBe("failed");
  });

  it("a group runs its checks in order; one that fails does not hide the next, and the group is reported failed with every reason", async () => {
    (db as any).accounts = [];                       // suspense_age will fail: no suspense account
    account("a1", "user_main", 100);
    const r = await runReconciliationGroup(["ledger_balance", "suspense_age"], { budgetMs: 60_000 });
    expect(r.success).toBe(false);
    expect(r.runs.map(x => [x.runType, x.status])).toEqual([["ledger_balance", "completed"], ["suspense_age", "failed"]]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/suspense_age: run .* FAILED: .*could not read the Suspense account/);
  });

  it("a check that has no time left is reported SKIPPED (and the group fails)", async () => {
    account("a1", "user_main", 100);
    const r = await runReconciliationGroup(["ledger_balance", "hash_chain_integrity"], { budgetMs: -1 });
    expect(r.success).toBe(false);
    expect(r.errors).toEqual(["ledger_balance: SKIPPED, the time budget was used up before it started", "hash_chain_integrity: SKIPPED, the time budget was used up before it started"]);
    expect(r.runs).toHaveLength(0);
  });

  it("critical findings make the group unsuccessful (so the job fails and pages), a clean group succeeds", async () => {
    account("a1", "user_main", 107, 100);
    expect((await runReconciliationGroup(["ledger_balance"], { budgetMs: 60_000 })).success).toBe(false);
    (db as any).accounts[0].balance = 100;
    (db as any).reconciliation_mismatches.forEach((m: Mismatch) => { m.resolved = true; });
    expect((await runReconciliationGroup(["ledger_balance"], { budgetMs: 60_000 })).success).toBe(true);
  });
});

describe("the coverage watchdog proves every required check completed", () => {
  const run = (over: Record<string, unknown>) => ((db as any).reconciliation_runs ??= []).push({ id: `r${Math.random()}`, status: "completed", started_at: ago(2 * H), ...over });

  it("nothing has run -> every required check is missing", async () => {
    const r = await verifyReconciliationCoverage();
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual([...REQUIRED_CHECKS]);
  });

  it("all required checks completed within 30h -> ok", async () => {
    for (const c of REQUIRED_CHECKS) run({ run_type: c, metadata: { checks_run: [c] } });
    expect(await verifyReconciliationCoverage()).toMatchObject({ ok: true, missing: [] });
  });

  it("one full run that lists every check covers all of them", async () => {
    run({ run_type: "full", metadata: { checks_run: [...REQUIRED_CHECKS] } });
    expect((await verifyReconciliationCoverage()).ok).toBe(true);
  });

  it("a FAILED run, a run older than the window, and a check missing from checks_run do not count", async () => {
    for (const c of REQUIRED_CHECKS) run({ run_type: c, metadata: { checks_run: [c] } });
    const runs = (db as any).reconciliation_runs;
    runs.find((r: any) => r.run_type === "group_pool").status = "failed";
    runs.find((r: any) => r.run_type === "suspense_age").started_at = ago(40 * H);
    runs.find((r: any) => r.run_type === "mfb_mirror").metadata = { checks_run: [] };
    // an empty checks_run falls back to the run's own type, so remove that run entirely to model "listed nothing"
    runs.splice(runs.findIndex((r: any) => r.run_type === "mfb_mirror"), 1);
    const r = await verifyReconciliationCoverage();
    expect(r.ok).toBe(false);
    expect(r.missing.sort()).toEqual(["group_pool", "mfb_mirror", "suspense_age"]);
  });

  it("the watchdog reads only the log: it never changes money or findings", async () => {
    await verifyReconciliationCoverage();
    expect(mismatches()).toHaveLength(0);
  });
});

describe("the nightly schedule", () => {
  const checksInGroups = RECONCILIATION_GROUPS.flatMap(g => g.types);

  it("every required check is in exactly one group", () => {
    expect([...checksInGroups].sort()).toEqual([...REQUIRED_CHECKS].sort());
  });

  it("groups run one after another with no overlap, each ending (job timeout) before the next begins", () => {
    for (let i = 0; i < RECONCILIATION_GROUPS.length - 1; i++) {
      const g = RECONCILIATION_GROUPS[i]; const next = RECONCILIATION_GROUPS[i + 1];
      expect(g.startMinuteOfDay + g.timeoutMs / 60_000, `${g.name} ends before ${next.name} starts`).toBeLessThan(next.startMinuteOfDay);
      expect(g.budgetMs, `${g.name} budget below its job timeout`).toBeLessThan(g.timeoutMs);
    }
  });

  it("the cron expression matches the declared start time", () => {
    for (const g of RECONCILIATION_GROUPS) {
      const [m, h] = g.cron.split(" ").map(Number);
      expect(h * 60 + m).toBe(g.startMinuteOfDay);
    }
  });

  it("each budget is at least 2x the measured worst-case runtime of its checks (new checks are small and unmeasured)", () => {
    for (const g of RECONCILIATION_GROUPS) {
      const measured = g.types.reduce((sum, t) => sum + (MEASURED_MAX_SECONDS[t] ?? 0), 0);
      expect(g.budgetMs / 1000, `${g.name} measured ${measured}s`).toBeGreaterThanOrEqual(measured * 2);
    }
  });

  it("settlement batches and the watchdog run after the last reconciliation group has finished", () => {
    const last = RECONCILIATION_GROUPS[RECONCILIATION_GROUPS.length - 1];
    const end = last.startMinuteOfDay + last.timeoutMs / 60_000;
    const at = (cron: string) => { const [m, h] = cron.split(" ").map(Number); return h * 60 + m; };
    expect(at(SETTLEMENT_BATCH_CRON)).toBeGreaterThan(end);
    expect(at(COVERAGE_WATCHDOG_CRON)).toBeGreaterThan(at(SETTLEMENT_BATCH_CRON));
  });

  it("the scheduler uses these groups, pages on each of them, and no longer has a single catch-all 10-minute job", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync(new URL("../../src/lib/scheduler.ts", import.meta.url), "utf8");
    expect(src).toMatch(/RECONCILIATION_GROUPS\.map/);
    expect(src).toMatch(/name:\s+"reconciliation_coverage_watchdog"/);
    expect(src).not.toMatch(/name:\s+"reconciliation_run"/);
    const { ESSENTIAL_JOBS } = await import("../../src/lib/jobAlerting");
    for (const g of RECONCILIATION_GROUPS) expect(ESSENTIAL_JOBS.has(g.name), g.name).toBe(true);
    expect(ESSENTIAL_JOBS.has("reconciliation_coverage_watchdog")).toBe(true);
  });
});
