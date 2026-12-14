import { describe, it, expect, vi, beforeEach } from "vitest";

// The remaining reconciliation safeguards, on the REAL reconciliation code over an in-memory database: a crashed run cannot
// block later runs, the bank-mirror check reads all of its history, Suspense sees every unresolved item and explains its
// balance from the ledger, provider settlements are compared in every way the provider's contract allows, and every kind of
// money has a check behind it. Mock provider only. Nothing touches the network or any project.

const providerMock = vi.hoisted(() => ({ checkStatus: vi.fn() }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", () => ({ verifyLedgerChainIntegrity: async (id: string) => ({ accountId: id, valid: true, checkedCount: 1, entries: [], firstBrokenEntryId: null }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", isMockMode: () => true, checkStatus: providerMock.checkStatus, getProviderBalance: async () => ({ balance: 0 }) } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/treasury", () => ({ CUSTOMER_FLOAT_ACCOUNT_TYPES: ["user_main", "group_pool", "group_emergency_fund", "suspense"] }));

import { runReconciliation, REQUIRED_CHECKS, FUND_COVERAGE, RECONCILIATION_STALE_RUN_MS } from "../../src/lib/reconciliation";
import { db, fakeSupabase, limits, resetAll } from "../helpers/fakeMoney";

type Mismatch = { id: string; issue_type: string; severity: string; description: string; resolved: boolean; transaction_id: string | null };
const mismatches = () => ((db as any).reconciliation_mismatches ?? []) as Mismatch[];
const open = (type?: string) => mismatches().filter(m => !m.resolved && (!type || m.issue_type === type));
const H = 3_600_000, MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const table = (name: string) => ((db as any)[name] ??= []) as any[];

beforeEach(() => {
  resetAll(); vi.restoreAllMocks();
  providerMock.checkStatus.mockReset();
  providerMock.checkStatus.mockResolvedValue({ success: true, status: "success" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("which checks stand behind each kind of money", () => {
  const ACCOUNT_TYPES = ["user_main", "group_pool", "group_emergency_fund", "chiuba_operating", "mfb_mirror", "suspense"];   // the live account_type enum

  it("every account type is covered by the balance, hash-chain and at least one purpose-specific check", () => {
    for (const type of ACCOUNT_TYPES) {
      const entries = Object.values(FUND_COVERAGE).filter(c => c.accountTypes.includes(type));
      expect(entries.length, type).toBeGreaterThan(0);
      for (const e of entries) { expect(e.checks, type).toContain("ledger_balance"); expect(e.checks, type).toContain("hash_chain_integrity"); expect(e.checks.length, type).toBeGreaterThan(2); }
    }
  });

  it("every required check appears in the map, and the map names no check that is not required", () => {
    const named = new Set(Object.values(FUND_COVERAGE).flatMap(c => c.checks));
    for (const c of REQUIRED_CHECKS) expect(named.has(c), c).toBe(true);
    for (const c of named) expect(REQUIRED_CHECKS, c).toContain(c);
  });

  it("provider settlements and locked reserves (which are not accounts) have their own checks", () => {
    expect(FUND_COVERAGE.provider_settlements.checks).toEqual(["provider_settlement"]);
    expect(FUND_COVERAGE.locked_reserves.checks).toEqual(["reserve_reconciliation"]);
  });
});

describe("a crashed run cannot block every later run", () => {
  it("a run that is genuinely in progress is respected: the new run is refused", async () => {
    table("reconciliation_runs").push({ id: "live", run_type: "ledger_balance", status: "running", started_at: ago(10 * MIN) });
    await expect(runReconciliation("ledger_balance")).rejects.toThrow(/already in progress/);
    expect(table("reconciliation_runs").find(r => r.id === "live").status).toBe("running");
  });

  it("a row left 'running' past any legitimate run is reclaimed, recorded as abandoned and failed, and the new run proceeds", async () => {
    table("reconciliation_runs").push({ id: "dead", run_type: "ledger_balance", status: "running", started_at: ago(RECONCILIATION_STALE_RUN_MS + 5 * MIN) });
    const s = await runReconciliation("ledger_balance");
    expect(s.status).toBe("completed");
    const dead = table("reconciliation_runs").find(r => r.id === "dead");
    expect(dead.status).toBe("failed");
    expect(dead.metadata.abandoned).toBe(true);
    expect(dead.metadata.reason).toMatch(/presumed gone/);
  });

  it("the stale limit is longer than the longest group budget, so a healthy long run is never reclaimed", async () => {
    const { RECONCILIATION_GROUPS } = await import("../../src/lib/reconciliationSchedule");
    for (const g of RECONCILIATION_GROUPS) expect(RECONCILIATION_STALE_RUN_MS, g.name).toBeGreaterThan(g.timeoutMs);
  });
});

describe("the bank-mirror check reads ALL of its history and says why it differs", () => {
  const mirror = (balance: number) => table("accounts").push({ id: "mirror", account_type: "mfb_mirror", owner_type: "system", account_status: "active", balance, created_at: ago(30 * 24 * H) });
  const event = (i: number, type = "deposit_received", amount = 1, ref: string | null = `tx-${i}`) =>
    table("liquidity_events").push({ id: `ev-${String(i).padStart(5, "0")}`, event_type: type, amount, reference_id: ref, created_at: ago(20 * 24 * H - i * 1000) });

  it("1,200 events (past the 1,000-row page cap) are all summed: a mirror equal to the full history is a match", async () => {
    limits.maxRows = 1000;
    mirror(1200);
    for (let i = 0; i < 1200; i++) event(i);
    const s = await runReconciliation("mfb_mirror");
    expect(s).toMatchObject({ status: "completed", mismatchCount: 0 });
  });

  it("a mirror that equals only the first 1,000 events is flagged, because the history has 200 more", async () => {
    limits.maxRows = 1000;
    mirror(1000);
    for (let i = 0; i < 1200; i++) event(i);
    expect((await runReconciliation("mfb_mirror")).mismatchCount).toBe(1);
  });

  it("an unreadable history FAILS the check; it is never summed from what arrived", async () => {
    mirror(5); event(1);
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      if (t !== "liquidity_events") return real(t);
      const b: any = { select: () => b, gte: () => b, order: () => b, range: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "connection reset" } }).then(res) };
      return b;
    });
    const s = await runReconciliation("mfb_mirror");
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/mfb_mirror could not read the liquidity events.*connection reset/);
  });

  it("the finding names how many money-moving events have no mirror entry (the rejected-debit / no-reference cases)", async () => {
    mirror(10);
    event(1, "deposit_received", 10, "tx-1");                         // mirrored
    event(2, "withdrawal_processed", 500, "tx-2");                    // the mirror debit was refused: no entry
    event(3, "deposit_received", 40, null);                           // no reference: never mirrored
    table("ledger_entries").push({ id: "m1", account_id: "mirror", transaction_id: "tx-1", entry_type: "credit", amount: 10, balance_after: 10, created_at: ago(H) });
    await runReconciliation("mfb_mirror");
    expect(open("mfb_mirror_balance_mismatch")).toHaveLength(1);
    expect(open("mfb_mirror_balance_mismatch")[0].description).toMatch(/2 of 3 money-moving liquidity event\(s\) \(₦540\.00\) have no mirror ledger entry/);
  });
});

describe("Suspense: nothing unresolved is invisible, and the balance is explained from the ledger", () => {
  const suspenseAccount = (balance: number) => table("accounts").push({ id: "susp", account_type: "suspense", owner_type: "system", account_status: "active", balance });
  const item = (id: string, amount: number, ageH: number, status?: string) =>
    table("transactions").push({ id, reference: `SUS-${id}`, transaction_type: "suspense_credit", status: "success", total_amount: amount, created_at: ago(ageH * H), metadata: status === undefined ? {} : { resolutionStatus: status } });
  const held = (txId: string, amount: number, type = "credit") => table("ledger_entries").push({ id: `le-${txId}-${type}`, account_id: "susp", transaction_id: txId, entry_type: type, amount, balance_after: amount, created_at: ago(H) });

  it("an item with NO resolution status is treated as unresolved and escalates by age (it used to be invisible)", async () => {
    suspenseAccount(500); item("i1", 500, 80); held("i1", 500);
    const s = await runReconciliation("suspense_age");
    expect(open("suspense_item_aged")).toHaveLength(1);
    expect(open("suspense_item_aged")[0]).toMatchObject({ severity: "critical" });
    expect(open("suspense_item_aged")[0].description).toMatch(/ESCALATED/);
    expect(open("suspense_item_aged")[0].description).toMatch(/resolution status not recorded: treated as unresolved/);
    expect(s.criticalCount).toBe(1);
  });

  it("resolved and refunded items are not unresolved", async () => {
    suspenseAccount(0); item("r1", 100, 200, "resolved"); item("r2", 100, 200, "refunded");
    const s = await runReconciliation("suspense_age");
    expect(s).toMatchObject({ status: "completed", mismatchCount: 0, criticalCount: 0 });
  });

  it("the balance is explained by what the unresolved items actually hold in Suspense, not by the amount a row claims", async () => {
    suspenseAccount(600); item("i1", 1000, 2, "pending"); held("i1", 600);          // the row says 1000 but only 600 reached Suspense
    expect((await runReconciliation("suspense_age")).criticalCount).toBe(0);
    expect(open("suspense_unexplained_balance")).toHaveLength(0);
  });

  it("money in Suspense that no unresolved item accounts for is CRITICAL (test credits posted straight to the account)", async () => {
    suspenseAccount(320_002);
    const s = await runReconciliation("suspense_age");
    expect(s.criticalCount).toBe(1);
    expect(open("suspense_unexplained_balance")[0].description).toMatch(/₦320002 .* explain ₦0.*held with no item/);
  });

  it("an unreadable Suspense ledger FAILS the check", async () => {
    suspenseAccount(100); item("i1", 100, 2, "pending");
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      if (t !== "ledger_entries") return real(t);
      const b: any = { select: () => b, eq: () => b, in: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "timeout" } }).then(res) };
      return b;
    });
    const s = await runReconciliation("suspense_age");
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/could not read the Suspense ledger entries.*timeout/);
  });
});

describe("provider settlement reconciliation (mock provider; real-provider verification is a separate claim)", () => {
  const pay = (n: number, status = "success", amount = 1000) => {
    table("transactions").push({ id: `tx${n}`, reference: `R${n}`, transaction_type: "withdrawal", status: "success", total_amount: amount, created_at: ago(H) });
    table("payment_references").push({ id: `pr${n}`, transaction_id: `tx${n}`, provider: "mock", provider_reference: `PR-${n}`, status, created_at: ago(H) });
  };
  const statement = (n: number, status = "settled", amount = 0, extra: Record<string, unknown> = {}) =>
    table("external_statements").push({ id: `es${n}-${table("external_statements").length}`, external_reference: `PR-${n}`, transaction_id: `tx${n}`, source: "mock", status, amount, raw_payload: {}, created_at: ago(H), ...extra });
  const providerSays = (map: Record<string, "success" | "failed" | "pending" | "throw">) =>
    providerMock.checkStatus.mockImplementation(async (ref: string) => {
      const v = map[ref] ?? "success";
      if (v === "throw") throw new Error("VFD 503");
      return { success: v === "success", status: v };
    });

  it("healthy: internal success and provider settled for every payment -> no findings", async () => {
    pay(1); pay(2);
    const s = await runReconciliation("provider_settlement");
    expect(s).toMatchObject({ status: "completed", itemsChecked: 2, mismatchCount: 0, criticalCount: 0 });
  });

  it("we say success, the provider says FAILED -> a CRITICAL dispute", async () => {
    pay(1); providerSays({ "PR-1": "failed" });
    const s = await runReconciliation("provider_settlement");
    expect(s.criticalCount).toBe(1);
    expect(open("settlement_dispute")[0].description).toMatch(/DISPUTE/);
  });

  it("we say success, the provider has not settled it -> HIGH, not critical", async () => {
    pay(1); providerSays({ "PR-1": "pending" });
    await runReconciliation("provider_settlement");
    expect(open("settlement_pending")[0]).toMatchObject({ severity: "high" });
  });

  it("the provider says settled but we do not record success -> HIGH 'unrecorded internally' (money may have moved)", async () => {
    pay(1, "pending"); providerSays({ "PR-1": "success" });
    await runReconciliation("provider_settlement");
    expect(open("settlement_unrecorded_internally")[0]).toMatchObject({ severity: "high" });
    expect(open("settlement_unrecorded_internally")[0].description).toMatch(/money may have moved/);
  });

  it("a provider that cannot be asked for ONE payment gives an 'unverifiable' finding, never a match against our own status", async () => {
    pay(1); pay(2); providerSays({ "PR-2": "throw" });
    const s = await runReconciliation("provider_settlement");
    expect(s.status).toBe("completed");
    expect(open("settlement_unverifiable")).toHaveLength(1);
    expect(open("settlement_unverifiable")[0].description).toMatch(/NOT verified/);
    expect(table("reconciliation_items").some(i => i.match_status === "matched" && i.notes.includes("PR-2"))).toBe(false);
  });

  it("a provider that answers NOTHING fails the check: no settlement was verified", async () => {
    pay(1); pay(2); providerSays({ "PR-1": "throw", "PR-2": "throw" });
    const s = await runReconciliation("provider_settlement");
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/answered none of the 2 status request/);
  });

  it("two settlement records for one provider reference -> HIGH duplicate", async () => {
    pay(1); statement(1); statement(1);
    await runReconciliation("provider_settlement");
    expect(open("settlement_duplicate")).toHaveLength(1);
    expect(open("settlement_duplicate")[0].description).toMatch(/2 settlement records/);
  });

  it("one provider reference claimed by two payments -> HIGH duplicate", async () => {
    pay(1); pay(2);
    table("payment_references").find(r => r.id === "pr2").provider_reference = "PR-1";
    await runReconciliation("provider_settlement");
    expect(open("settlement_duplicate").some(m => /recorded on 2 different payments/.test(m.description))).toBe(true);
  });

  it("a settlement record with no payment of ours -> HIGH (the provider side claims money we have no record of)", async () => {
    pay(1); statement(1); statement(99, "settled", 5000);
    table("external_statements").find(s => s.external_reference === "PR-99").transaction_id = null;
    await runReconciliation("provider_settlement");
    expect(open("settlement_without_payment_reference")).toHaveLength(1);
    expect(open("settlement_without_payment_reference")[0].description).toMatch(/PR-99.*₦5000.*no payment reference/);
  });

  it("a payment with no settlement record -> medium 'missing external statement' (only possible once import could not write it)", async () => {
    pay(1);
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      const b: any = real(t);
      if (t !== "external_statements") return b;
      const insert = b.insert.bind(b);
      b.insert = (p: any) => { const c: any = insert(p); c.then = (res: any) => Promise.resolve({ data: null, error: { message: "disk full" } }).then(res); return c; };
      return b;
    });
    await runReconciliation("provider_settlement");
    expect(open("missing_external_statement")).toHaveLength(1);
  });

  it("when the provider SUPPLIES an amount that differs from ours -> CRITICAL; the same amount, or no amount supplied, is not a finding", async () => {
    pay(1, "success", 1000); statement(1, "settled", 900);        // provider settled 900, we sent 1000
    pay(2, "success", 1000); statement(2, "settled", 1000);       // agrees
    pay(3, "success", 1000); statement(3, "settled", 0);          // provider supplied no amount: nothing is claimed either way
    const s = await runReconciliation("provider_settlement");
    expect(s.criticalCount).toBe(1);
    expect(open("settlement_amount_mismatch")).toHaveLength(1);
    expect(open("settlement_amount_mismatch")[0].description).toMatch(/PR-1.*settled ₦900.*₦1000.*Variance: ₦100\.00/);
    expect(table("reconciliation_items").find(i => i.notes.includes("provider supplied none"))).toBeTruthy();
  });

  it("an unreadable payment_references table FAILS the check (it used to return 'completed, 0 items')", async () => {
    pay(1);
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      if (t !== "payment_references") return real(t);
      const b: any = { select: () => b, order: () => b, range: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "connection reset" } }).then(res) };
      return b;
    });
    const s = await runReconciliation("provider_settlement");
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/provider_settlement could not read the payment references.*connection reset/);
  });

  it("covers every payment past the 1,000-row page cap, and re-asks the provider only for recent or unsettled ones", async () => {
    limits.maxRows = 1000; limits.noLatency = true;
    for (let i = 1; i <= 1100; i++) pay(i);
    // an old, already-agreed payment is not re-asked every night
    table("payment_references").find(r => r.id === "pr1").created_at = ago(90 * 24 * H);
    statement(1, "settled");
    providerSays({ "PR-1100": "failed" });                         // the LAST payment is the one with the problem
    const s = await runReconciliation("provider_settlement");
    expect(s.itemsChecked).toBeGreaterThanOrEqual(1100);
    expect(open("settlement_dispute")).toHaveLength(1);
    expect(providerMock.checkStatus.mock.calls.some(c => c[0] === "PR-1")).toBe(false);
    expect(providerMock.checkStatus.mock.calls.some(c => c[0] === "PR-1100")).toBe(true);
  }, 120_000);
});
