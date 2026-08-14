import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";

// Capital Intelligence — process_capital_intelligence_ingestion RPC.
// Real Supabase, no mocking, same convention as the rest of this suite.
// Covers: FIFO split-lot, split-debit, exact-cover, idempotent replay,
// reversal-aware classification, and concurrent-call safety.

async function makeTransaction(type: string, amount: number, status = "success") {
  const result = await insertIdempotentTransaction({
    transaction_type: type,
    total_amount: amount,
    status,
    metadata: {},
  });
  return result.transaction.transactionId;
}

async function setupAccount(label: string) {
  const user = await createTestUser(`capint-${label}-${Date.now()}`, { withPhone: true });
  const account = await getUserAccount(user.userId);
  if (!account) throw new Error("Test account not found after onboarding");
  return { user, accountId: account.id as string };
}

async function ingest(accountId: string) {
  const { data, error } = await supabase.rpc("process_capital_intelligence_ingestion", { p_account_id: accountId });
  if (error) throw new Error(`Ingestion RPC failed: ${error.message}`);
  return data[0] as { lots_created: number; deployments_created: number; entries_processed: number };
}

describe("process_capital_intelligence_ingestion", () => {
  it("exact-cover: one credit fully consumed by one matching debit", async () => {
    const { accountId } = await setupAccount("exact");
    const depositTxId = await makeTransaction("deposit", 1000);
    await creditAccount({ accountId, transactionId: depositTxId, amount: 1000, referenceType: "deposit" });
    const withdrawTxId = await makeTransaction("withdrawal", 1000);
    await debitAccount({ accountId, transactionId: withdrawTxId, amount: 1000, referenceType: "withdrawal" });

    const result = await ingest(accountId);
    expect(result.lots_created).toBe(1);
    expect(result.deployments_created).toBe(1);

    const { data: lots } = await supabase.from("capital_lots").select("*").eq("account_id", accountId);
    expect(lots).toHaveLength(1);
    expect(Number(lots![0].remaining_amount)).toBe(0);
    expect(lots![0].is_fully_consumed).toBe(true);

    const { data: deployments } = await supabase.from("capital_deployments").select("*").eq("account_id", accountId);
    expect(deployments).toHaveLength(1);
    expect(Number(deployments![0].amount_allocated)).toBe(1000);
    expect(deployments![0].destination_classification).toBe("external_withdrawal");
  });

  it("split-lot: one debit spans two credits, oldest first", async () => {
    const { accountId } = await setupAccount("splitlot");
    const tx1 = await makeTransaction("deposit", 500);
    await creditAccount({ accountId, transactionId: tx1, amount: 500, referenceType: "deposit" });
    const tx2 = await makeTransaction("deposit", 500);
    await creditAccount({ accountId, transactionId: tx2, amount: 500, referenceType: "deposit" });
    const withdrawTxId = await makeTransaction("withdrawal", 800);
    await debitAccount({ accountId, transactionId: withdrawTxId, amount: 800, referenceType: "withdrawal" });

    await ingest(accountId);

    const { data: deployments } = await supabase
      .from("capital_deployments")
      .select("amount_allocated, capital_lot_id")
      .eq("account_id", accountId)
      .order("amount_allocated", { ascending: false });
    expect(deployments).toHaveLength(2);
    expect(Number(deployments![0].amount_allocated)).toBe(500); // fully drains the first (oldest) lot
    expect(Number(deployments![1].amount_allocated)).toBe(300); // partially drains the second lot

    const { data: lots } = await supabase.from("capital_lots").select("remaining_amount").eq("account_id", accountId).order("credited_at", { ascending: true });
    expect(Number(lots![0].remaining_amount)).toBe(0);
    expect(Number(lots![1].remaining_amount)).toBe(200);
  });

  it("split-debit: one credit is consumed by two separate debits", async () => {
    const { accountId } = await setupAccount("splitdebit");
    const depositTxId = await makeTransaction("deposit", 1000);
    await creditAccount({ accountId, transactionId: depositTxId, amount: 1000, referenceType: "deposit" });
    const bill1 = await makeTransaction("bill", 400);
    await debitAccount({ accountId, transactionId: bill1, amount: 400, referenceType: "utility" });
    const bill2 = await makeTransaction("bill", 600);
    await debitAccount({ accountId, transactionId: bill2, amount: 600, referenceType: "utility" });

    await ingest(accountId);

    const { data: lot } = await supabase.from("capital_lots").select("remaining_amount").eq("account_id", accountId).single();
    expect(Number(lot!.remaining_amount)).toBe(0);

    const { data: deployments } = await supabase.from("capital_deployments").select("amount_allocated, destination_classification").eq("account_id", accountId);
    expect(deployments).toHaveLength(2);
    expect(deployments!.every(d => d.destination_classification === "bill_payment")).toBe(true);
  });

  it("idempotent replay: re-running with no new entries is a no-op", async () => {
    const { accountId } = await setupAccount("idem");
    const depositTxId = await makeTransaction("deposit", 250);
    await creditAccount({ accountId, transactionId: depositTxId, amount: 250, referenceType: "deposit" });

    const first = await ingest(accountId);
    expect(first.lots_created).toBe(1);

    const second = await ingest(accountId);
    expect(second).toEqual({ lots_created: 0, deployments_created: 0, entries_processed: 0 });

    const { count } = await supabase.from("capital_lots").select("id", { count: "exact", head: true }).eq("account_id", accountId);
    expect(count).toBe(1);
  });

  it("reversal-aware classification: a reversed withdrawal is tagged distinctly, and the compensating credit is a fresh reversal-sourced lot", async () => {
    const { accountId } = await setupAccount("reversal");
    const depositTxId = await makeTransaction("deposit", 1000);
    await creditAccount({ accountId, transactionId: depositTxId, amount: 1000, referenceType: "deposit" });

    const withdrawTxId = await makeTransaction("withdrawal", 700);
    await debitAccount({ accountId, transactionId: withdrawTxId, amount: 700, referenceType: "withdrawal" });

    // Mirror the real reversal pattern (wallet.ts): mark the original
    // transaction reversed, then a SEPARATE transaction credits the money back.
    await supabase.from("transactions").update({ status: "reversed" }).eq("id", withdrawTxId);
    const reversalTxId = await makeTransaction("reversal", 700);
    await supabase.from("transactions").update({ metadata: { originalTransactionId: withdrawTxId, reason: "provider_failure" } }).eq("id", reversalTxId);
    await creditAccount({ accountId, transactionId: reversalTxId, amount: 700, referenceType: "reversal" });

    await ingest(accountId);

    const { data: deployment } = await supabase
      .from("capital_deployments")
      .select("destination_classification")
      .eq("account_id", accountId)
      .eq("transaction_id", withdrawTxId)
      .single();
    expect(deployment!.destination_classification).toBe("withdrawal_reversed");

    const { data: reversalLot } = await supabase
      .from("capital_lots")
      .select("source_classification, remaining_amount, original_amount")
      .eq("account_id", accountId)
      .eq("transaction_id", reversalTxId)
      .single();
    expect(reversalLot!.source_classification).toBe("reversal");
    expect(Number(reversalLot!.original_amount)).toBe(700);
    expect(Number(reversalLot!.remaining_amount)).toBe(700); // fresh, unconsumed lot
  });

  it("concurrent ingestion calls for the same account never double-allocate", async () => {
    const { accountId } = await setupAccount("concurrent");
    const depositTxId = await makeTransaction("deposit", 1000);
    await creditAccount({ accountId, transactionId: depositTxId, amount: 1000, referenceType: "deposit" });
    const withdrawTxId = await makeTransaction("withdrawal", 1000);
    await debitAccount({ accountId, transactionId: withdrawTxId, amount: 1000, referenceType: "withdrawal" });

    const [r1, r2] = await Promise.all([ingest(accountId), ingest(accountId)]);
    const totalDeployments = r1.deployments_created + r2.deployments_created;
    expect(totalDeployments).toBe(1); // exactly one of the two calls does the real work; the other sees a caught-up cursor

    const { data: deployments } = await supabase.from("capital_deployments").select("id").eq("account_id", accountId);
    expect(deployments).toHaveLength(1); // never duplicated

    const { data: lot } = await supabase.from("capital_lots").select("remaining_amount").eq("account_id", accountId).single();
    expect(Number(lot!.remaining_amount)).toBe(0); // never double-decremented
  });

  it("rejects a non-user (group) account by design (Phase 1 v1 scope)", async () => {
    const { data: groupAccount } = await supabase.from("accounts").select("id").eq("owner_type", "group").limit(1).single();
    expect(groupAccount).toBeTruthy();
    const { error } = await supabase.rpc("process_capital_intelligence_ingestion", { p_account_id: groupAccount!.id });
    expect(error).toBeTruthy();
    expect(error!.message).toMatch(/out of Phase 1 v1 scope/);
  });
});
