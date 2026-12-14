import { describe, it, expect, vi, beforeEach } from "vitest";

// Does the nightly hash-chain check actually look at EVERY account that has ledger entries? Runs the REAL
// runReconciliation("hash_chain_integrity") over an in-memory database that, like PostgREST, returns at most 1,000 rows
// per request. Nothing touches the network or the live project.

const checked: string[] = [];
const verdict = { broken: null as string | null };
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", () => ({
  verifyLedgerChainIntegrity: async (id: string) => { checked.push(id); const bad = verdict.broken === id; return { valid: !bad, checkedCount: 1, entries: bad ? [{ chainLinkValid: false, hashValid: false, issue: "tampered" }] : [], firstBrokenEntryId: bad ? "le" : null }; },
}));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", isMockMode: () => true, checkStatus: async () => ({}), getProviderBalance: async () => ({ balance: 0 }) } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/treasury", () => ({ CUSTOMER_FLOAT_ACCOUNT_TYPES: ["user_main", "group_pool", "group_emergency_fund", "suspense"] }));

import { runReconciliation } from "../../src/lib/reconciliation";
import { db, limits, resetAll } from "../helpers/fakeMoney";

const ACCOUNTS = 1500;
beforeEach(() => {
  resetAll(); checked.length = 0;
  for (let i = 0; i < ACCOUNTS; i++) {
    db.accounts.push({ id: `a${i}`, balance: 10, account_type: "user_main" });
    db.ledger_entries.push({ id: `l${i}`, account_id: `a${i}`, transaction_id: `t${i}`, entry_type: "credit", amount: 10 });
  }
  limits.maxRows = 1000;     // the live PostgREST default
});

describe("hash-chain integrity check coverage", () => {
  it("(setup) the fake database really does cap an unranged select at 1,000 rows", async () => {
    const { fakeSupabase } = await import("../helpers/fakeMoney");
    const { data } = await fakeSupabase.from("ledger_entries").select("account_id");
    expect(data).toHaveLength(1000);
  });

  it("every account with ledger entries has its chain verified, not just those in the first 1,000 entries", async () => {
    const summary = await runReconciliation("hash_chain_integrity");
    expect(summary.status).toBe("completed");
    expect(new Set(checked).size).toBe(ACCOUNTS);
  });

  it("with fewer than 1,000 entries every account is verified (the check itself works)", async () => {
    db.accounts.length = 40; db.ledger_entries.length = 40;
    await runReconciliation("hash_chain_integrity");
    expect(new Set(checked).size).toBe(40);
  });

  it("still complete well past two pages (2,500 accounts, several entries each, spread across pages)", async () => {
    resetAll(); checked.length = 0; limits.maxRows = 1000;
    for (let i = 0; i < 2500; i++) db.accounts.push({ id: `b${i}`, balance: 1, account_type: "user_main" });
    for (let k = 0; k < 3; k++) for (let i = 0; i < 2500; i++) db.ledger_entries.push({ id: `m${k}-${String(i).padStart(4, "0")}`, account_id: `b${i}`, transaction_id: `t${k}-${i}`, entry_type: "credit", amount: 1 });
    const summary = await runReconciliation("hash_chain_integrity");
    expect(summary.status).toBe("completed");
    expect(new Set(checked).size).toBe(2500);
    expect(checked).toHaveLength(2500);                       // each account verified once, not once per entry
    expect(summary.itemsChecked).toBe(2500);
  });

  it("a broken chain on an account beyond the first 1,000 entries is reported as critical", async () => {
    verdict.broken = "a1400";
    const summary = await runReconciliation("hash_chain_integrity");
    verdict.broken = null;
    expect(summary.criticalCount).toBe(1);
  });
});
