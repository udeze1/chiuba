import { describe, it, expect, vi, beforeEach } from "vitest";

// Two simultaneous liquidity events must both land in the treasury balance. Runs the REAL recordLiquidityEvent over an
// in-memory database whose requests take a moment (so concurrent calls genuinely interleave). No network, no live project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/ledger", () => ({ creditAccount: async () => ({}), debitAccount: async () => ({}) }));
vi.mock("../../src/lib/platformAccounts", () => ({ getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));

import { recordLiquidityEvent } from "../../src/lib/treasury";
import { db, resetAll } from "../helpers/fakeMoney";

const float = () => db.treasury_accounts.find((a: any) => a.account_type === "float")!;
beforeEach(() => {
  resetAll();
  (db as any).treasury_accounts = [{ id: "ta-float", account_type: "float", status: "active", balance: 1000 }];
});

describe("treasury balance under concurrent events", () => {
  it("20 simultaneous deposits are all counted", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => recordLiquidityEvent({ eventType: "deposit_received", amount: 100 + i })));
    expect(float().balance).toBe(1000 + 20 * 100 + (19 * 20) / 2);
    expect((db as any).liquidity_events).toHaveLength(20);
  });

  it("simultaneous deposits and withdrawals net out exactly", async () => {
    await Promise.all([
      ...Array.from({ length: 10 }, () => recordLiquidityEvent({ eventType: "deposit_received", amount: 500 })),
      ...Array.from({ length: 10 }, () => recordLiquidityEvent({ eventType: "withdrawal_processed", amount: 200 })),
    ]);
    expect(float().balance).toBe(1000 + 10 * 500 - 10 * 200);
  });

  it("a single event still behaves as before, and a neutral event does not move the balance", async () => {
    await recordLiquidityEvent({ eventType: "deposit_received", amount: 250 });
    expect(float().balance).toBe(1250);
    await recordLiquidityEvent({ eventType: "payout_disbursed", amount: 999 });
    expect(float().balance).toBe(1250);
  });
});
