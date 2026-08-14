import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { computeRetentionForUser, reconcileCapitalIntelligence, ingestAccountCapitalIntelligence } from "../../src/lib/capitalIntelligence";

async function makeTx(type: string, amount: number) {
  return (await insertIdempotentTransaction({ transaction_type: type, total_amount: amount, status: "success", metadata: {} })).transaction.transactionId;
}

describe("Capital Intelligence — retention rollup (Task 11)", () => {
  it("aggregates dwell time, retention, and velocity correctly, idempotently", async () => {
    const user = await createTestUser(`capint-retention-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);

    const depositTx = await makeTx("deposit", 1000);
    await creditAccount({ accountId: account!.id, transactionId: depositTx, amount: 1000, referenceType: "deposit" });
    const billTx = await makeTx("bill", 400);
    await debitAccount({ accountId: account!.id, transactionId: billTx, amount: 400, referenceType: "utility" });

    await ingestAccountCapitalIntelligence(account!.id);
    await computeRetentionForUser(user.userId, "lifetime");

    const { data: metrics } = await supabase
      .from("capital_retention_metrics")
      .select("*")
      .eq("user_id", user.userId)
      .eq("window_type", "lifetime")
      .single();

    expect(Number(metrics!.total_capital_in)).toBe(1000);
    expect(Number(metrics!.total_capital_deployed)).toBe(400);
    expect(Number(metrics!.total_capital_retained)).toBe(600);
    expect(metrics!.avg_dwell_time_seconds).not.toBeNull();
    expect(metrics!.reversed_deployment_count).toBe(0);

    // Re-run: idempotency_key is hour-bucketed, so an immediate re-run
    // upserts the SAME row rather than creating a second one.
    await computeRetentionForUser(user.userId, "lifetime");
    const { count } = await supabase
      .from("capital_retention_metrics")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.userId)
      .eq("window_type", "lifetime");
    expect(count).toBe(1);
  });

  it("reversed deployments are counted separately, excluded from genuine deployment totals", async () => {
    const user = await createTestUser(`capint-reversed-retention-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);

    const depositTx = await makeTx("deposit", 1000);
    await creditAccount({ accountId: account!.id, transactionId: depositTx, amount: 1000, referenceType: "deposit" });
    const withdrawTx = await makeTx("withdrawal", 600);
    await debitAccount({ accountId: account!.id, transactionId: withdrawTx, amount: 600, referenceType: "withdrawal" });
    await supabase.from("transactions").update({ status: "reversed" }).eq("id", withdrawTx);
    const reversalTx = await makeTx("reversal", 600);
    await creditAccount({ accountId: account!.id, transactionId: reversalTx, amount: 600, referenceType: "reversal" });

    await ingestAccountCapitalIntelligence(account!.id);
    await computeRetentionForUser(user.userId, "lifetime");

    const { data: metrics } = await supabase
      .from("capital_retention_metrics")
      .select("total_capital_deployed, reversed_deployment_count, reversed_deployment_amount")
      .eq("user_id", user.userId)
      .eq("window_type", "lifetime")
      .single();

    expect(Number(metrics!.total_capital_deployed)).toBe(0); // the reversed withdrawal must NOT count as a genuine deployment
    expect(metrics!.reversed_deployment_count).toBe(1);
    expect(Number(metrics!.reversed_deployment_amount)).toBe(600);
  });
});

describe("Capital Intelligence — reconciliation backstop (Task 12)", () => {
  it("catches an account whose real-time trigger never fired (stale/missing cursor)", async () => {
    const user = await createTestUser(`capint-backstop-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);
    const depositTx = await makeTx("deposit", 300);
    // Deliberately do NOT ingest — simulates a dropped fire-and-forget call.
    await creditAccount({ accountId: account!.id, transactionId: depositTx, amount: 300, referenceType: "deposit" });

    const { data: staleBefore } = await supabase.rpc("list_stale_capital_intelligence_accounts" as never);
    expect((staleBefore as { account_id: string }[] ?? []).some(r => r.account_id === account!.id)).toBe(true);

    const result = await reconcileCapitalIntelligence();
    expect(result.success).toBe(true);
    expect(result.accountsCaughtUp).toBeGreaterThanOrEqual(1);

    const { count: after } = await supabase.from("capital_lots").select("id", { count: "exact", head: true }).eq("account_id", account!.id);
    expect(after).toBe(1);

    const { data: staleAfter } = await supabase.rpc("list_stale_capital_intelligence_accounts" as never);
    expect((staleAfter as { account_id: string }[] ?? []).some(r => r.account_id === account!.id)).toBe(false);
  }, 120_000);
});
