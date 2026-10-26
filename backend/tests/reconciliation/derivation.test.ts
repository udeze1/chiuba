import { describe, it, expect, vi, beforeEach } from "vitest";

// Balance derivability: an account's stored balance can equal its last entry's balance_after and still be impossible to
// derive from the ledger (live finding: 10 accounts opened from a non-zero balance with no entry that put the money there).
// Real reconciliation code over an in-memory database. Nothing touches the network or any project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", () => ({ verifyLedgerChainIntegrity: async (id: string) => ({ accountId: id, valid: true, checkedCount: 1, entries: [], firstBrokenEntryId: null }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", isMockMode: () => true, checkStatus: async () => ({ success: true, status: "success" }), getProviderBalance: async () => ({ balance: 0 }) } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/treasury", () => ({ CUSTOMER_FLOAT_ACCOUNT_TYPES: ["user_main", "group_pool", "group_emergency_fund", "suspense"] }));

import { runReconciliation, findDerivationBreaks, type LedgerEntryForDerivation } from "../../src/lib/reconciliation";
import { db, resetAll } from "../helpers/fakeMoney";

const table = (name: string) => ((db as any)[name] ??= []) as any[];
const open = (type?: string) => table("reconciliation_mismatches").filter(m => !m.resolved && (!type || m.issue_type === type));
let seq = 0;
const entry = (account_id: string, entry_type: "credit" | "debit", amount: number, balance_before: number): LedgerEntryForDerivation & { created_at: string } => ({
  id: `e${String(++seq).padStart(6, "0")}`, account_id, entry_type, amount, balance_before,
  balance_after: entry_type === "credit" ? balance_before + amount : balance_before - amount,
  created_at: new Date(Date.UTC(2026, 0, 1) + seq * 1000).toISOString(),
});
const account = (id: string, balance: number) => ({ id, balance, owner_id: `o-${id}`, owner_type: "user", account_type: "user_main", account_status: "active" });

beforeEach(() => {
  resetAll(); seq = 0; vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("findDerivationBreaks (pure)", () => {
  it("a history that starts at zero, continues entry to entry and adds up has no breaks", () => {
    const a = entry("a", "credit", 500, 0), b = entry("a", "debit", 200, 500);
    expect(findDerivationBreaks([a, b])).toEqual([]);
  });

  it("a first entry that starts above zero is an opening balance no entry explains", () => {
    const r = findDerivationBreaks([entry("a", "debit", 50_000, 50_000)]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "opening_unexplained", amount: 50_000 });
  });

  it("a gap between one entry's end and the next one's start is a continuity break, with the size of the gap", () => {
    const a = entry("a", "credit", 500, 0);
    const b = { ...entry("a", "debit", 100, 600), balance_before: 600 };       // previous ended at 500, this starts at 600
    const r = findDerivationBreaks([a, b]);
    expect(r.map(x => x.kind)).toEqual(["continuity_break"]);
    expect(r[0].amount).toBe(100);
  });

  it("an entry whose own arithmetic is wrong is reported", () => {
    const bad = { ...entry("a", "credit", 500, 0), balance_after: 400 };
    expect(findDerivationBreaks([bad]).map(x => x.kind)).toEqual(["entry_arithmetic"]);
  });

  it("no entries, no breaks", () => { expect(findDerivationBreaks([])).toEqual([]); });
});

describe("ledger_balance raises derivability findings", () => {
  it("an account opened from money no entry explains is a CRITICAL finding, even though balance equals the last balance_after", async () => {
    table("accounts").push(account("clean", 300), account("legacy", 0));
    table("ledger_entries").push(entry("clean", "credit", 300, 0), entry("legacy", "debit", 50_000, 50_000));
    const s = await runReconciliation("ledger_balance");
    expect(s.status).toBe("completed");
    const f = open("ledger_opening_balance_unexplained");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("critical");
    expect(f[0].description).toMatch(/legacy/);
    expect(open("balance_mismatch")).toHaveLength(0);
    expect(s.criticalCount).toBe(1);
  });

  it("running the check again does not open a second copy of the same finding", async () => {
    table("accounts").push(account("legacy", 0));
    table("ledger_entries").push(entry("legacy", "debit", 50_000, 50_000));
    await runReconciliation("ledger_balance");
    await runReconciliation("ledger_balance");
    expect(open("ledger_opening_balance_unexplained")).toHaveLength(1);
  });

  it("two bad entries on one account are two findings (the second must not overwrite the first), and a rerun adds no more", async () => {
    const a = entry("a", "credit", 500, 0);
    const bad1 = { ...entry("a", "credit", 100, 500), balance_after: 650 };      // arithmetic wrong; next entry continues from 650
    const bad2 = { ...entry("a", "credit", 100, 650), balance_after: 760 };      // arithmetic wrong again
    table("accounts").push(account("a", 760));
    table("ledger_entries").push(a, bad1, bad2);
    await runReconciliation("ledger_balance");
    const f = open("ledger_entry_arithmetic");
    expect(f).toHaveLength(2);
    expect(f.some(x => x.description.includes(bad1.id))).toBe(true);
    expect(f.some(x => x.description.includes(bad2.id))).toBe(true);
    await runReconciliation("ledger_balance");
    expect(open("ledger_entry_arithmetic")).toHaveLength(2);
  });

  it("a finding an admin already resolved is not raised again, but a DIFFERENT break on the same account is", async () => {
    table("accounts").push(account("legacy", 0));
    table("ledger_entries").push(entry("legacy", "debit", 50_000, 50_000));
    await runReconciliation("ledger_balance");
    for (const m of table("reconciliation_mismatches")) m.resolved = true;       // the accepted-exception workflow
    const again = await runReconciliation("ledger_balance");
    expect(open("ledger_opening_balance_unexplained")).toHaveLength(0);
    expect(again.criticalCount).toBe(0);
    table("ledger_entries").push({ ...entry("legacy", "credit", 5, 999), balance_after: 1004 });   // a new, different break
    await runReconciliation("ledger_balance");
    expect(open("ledger_continuity_break").length).toBeGreaterThan(0);
  });

  it("a clean ledger raises nothing", async () => {
    table("accounts").push(account("a", 300), account("b", 0));
    table("ledger_entries").push(entry("a", "credit", 500, 0), entry("a", "debit", 200, 500), entry("b", "credit", 10, 0), entry("b", "debit", 10, 10));
    const s = await runReconciliation("ledger_balance");
    expect(s.status).toBe("completed");
    expect(s.mismatchCount).toBe(0);
  });

  it("covers entries beyond the first 1,000 rows (a break on a late account is still found)", async () => {
    for (let i = 0; i < 120; i++) {
      const id = `acct-${String(i).padStart(3, "0")}`;
      const e: any[] = [];
      let bal = 0;
      for (let j = 0; j < 10; j++) { const en = entry(id, "credit", 10, bal); bal = en.balance_after; e.push(en); }
      table("accounts").push(account(id, bal)); table("ledger_entries").push(...e);
    }
    expect(table("ledger_entries").length).toBe(1200);
    table("ledger_entries").find(e => e.account_id === "acct-119" && e.id).balance_before = 7;   // the very last account
    const s = await runReconciliation("ledger_balance");
    expect(s.status).toBe("completed");
    expect(open().some(m => /acct-119/.test(m.description))).toBe(true);
  });

  it("a failed read of the ledger fails the check, it is not treated as 'nothing wrong'", async () => {
    table("accounts").push(account("a", 0));
    const { fakeSupabase } = await import("../helpers/fakeMoney");
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      const b: any = real(t);
      if (t !== "ledger_entries") return b;
      return new Proxy(b, { get(target, prop) {
        if (prop === "select") return (cols: string) => cols.includes("created_at") && cols.includes("balance_before")
          ? { order: function self() { return { order: self, range: () => Promise.resolve({ data: null, error: { message: "timeout" } }), then: undefined }; } }
          : target.select(cols);
        return target[prop];
      } });
    });
    const s = await runReconciliation("ledger_balance");
    expect(s.status).toBe("failed");
    expect(open()).toHaveLength(0);
  });
});
