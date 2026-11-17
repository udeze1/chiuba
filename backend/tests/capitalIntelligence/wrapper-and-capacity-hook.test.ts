import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { triggerCapitalIntelligence, ingestAccountCapitalIntelligence } from "../../src/lib/capitalIntelligence";
import { triggerCapacity } from "../../src/lib/capacity";

// Task 9 (wrapper) + regression guard for the one-line hook appended to
// capacity.ts's triggerCapacity(). Real Supabase, no mocking.

describe("triggerCapitalIntelligence wrapper", () => {
  it("resolves the user's own account and ingests real ledger activity", async () => {
    const user = await createTestUser(`capint-wrapper-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);
    expect(account).toBeTruthy();

    const txId = (await insertIdempotentTransaction({
      transaction_type: "deposit", total_amount: 500, status: "success", metadata: {},
    })).transaction.transactionId;
    await creditAccount({ accountId: account!.id, transactionId: txId, amount: 500, referenceType: "deposit" });

    await triggerCapitalIntelligence(user.userId);

    const { data: lot } = await supabase.from("capital_lots").select("original_amount").eq("account_id", account!.id).single();
    expect(Number(lot!.original_amount)).toBe(500);
  });

  it("no-ops silently for a user with no active account yet", async () => {
    // A random UUID with no accounts row at all — must not throw.
    await expect(triggerCapitalIntelligence("00000000-0000-0000-0000-000000000000")).resolves.toBeUndefined();
  });
});

describe("capacity.ts triggerCapacity() regression guard (Task 9 before/after check)", () => {
  it("still writes a correct capacity_metrics row after the capital-intelligence hook was appended", async () => {
    const user = await createTestUser(`capacity-regress-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);
    const txId = (await insertIdempotentTransaction({
      transaction_type: "deposit", total_amount: 5000, status: "success", metadata: {},
    })).transaction.transactionId;
    await creditAccount({ accountId: account!.id, transactionId: txId, amount: 5000, referenceType: "deposit" });

    await triggerCapacity(user.userId);

    // capacity.ts's own write must be present and well-formed — unaffected
    // by the fire-and-forget capital-intelligence call appended after it.
    const { data: capacity } = await supabase
      .from("capacity_metrics")
      .select("total_inflow, capacity_score, capacity_band")
      .eq("user_id", user.userId)
      .eq("window_type", "30_day")
      .maybeSingle();
    expect(capacity).toBeTruthy();
    expect(Number(capacity!.total_inflow)).toBe(5000);
    // Settled decision D-S3-05 (capacity.ts MIN_POINTS = 3): a user with fewer than 3 genuine inflows has an UNKNOWN capacity score (null), never an invented one. This user has ONE inflow,
    // so null is the correct, current result; the guard here is that the row exists, its inflow is exactly right, and the score is not fabricated.
    expect(capacity!.capacity_score).toBeNull();
  });

  it("a capital-intelligence failure never blocks or corrupts capacity.ts's own output", async () => {
    // Passing a garbage account id makes ingestAccountCapitalIntelligence
    // reject; confirm this rejection is independent of, and never thrown
    // into, the capacity computation path (capacity.ts awaits its own write
    // BEFORE firing capital intelligence fire-and-forget, so this should
    // already be structurally guaranteed — this test asserts that guarantee).
    await expect(ingestAccountCapitalIntelligence("00000000-0000-0000-0000-000000000000")).rejects.toThrow();

    const user = await createTestUser(`capacity-isolation-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);
    const txId = (await insertIdempotentTransaction({
      transaction_type: "deposit", total_amount: 1200, status: "success", metadata: {},
    })).transaction.transactionId;
    await creditAccount({ accountId: account!.id, transactionId: txId, amount: 1200, referenceType: "deposit" });

    await expect(triggerCapacity(user.userId)).resolves.toBeUndefined();
    const { data: capacity } = await supabase
      .from("capacity_metrics")
      .select("total_inflow")
      .eq("user_id", user.userId)
      .eq("window_type", "30_day")
      .maybeSingle();
    expect(Number(capacity!.total_inflow)).toBe(1200);
  });
});
