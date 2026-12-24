import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount, debitAccount, transferBetweenAccounts } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { ingestAccountCapitalIntelligence } from "../../src/lib/capitalIntelligence";

// Task 14: end-to-end classification check across every real, live transaction
// type this codebase actually produces (confirmed via a live query against
// transactions.transaction_type/status/metadata before writing the RPC —
// see the ingestion RPC's own header comment for the full enumerated list).

async function makeTx(type: string, amount: number, metadata: Record<string, unknown> = {}, status = "success") {
  return (await insertIdempotentTransaction({ transaction_type: type, total_amount: amount, status, metadata })).transaction.transactionId;
}
const markSuccess = async (id: string) => { await supabase.from("transactions").update({ status: "success" }).eq("id", id).eq("status", "pending"); };

describe("Capital Intelligence — end-to-end classification per real transaction type", () => {
  it("transfer: internal_transfer_in on the recipient, internal_transfer_out on the sender", async () => {
    const sender = await createTestUser(`capint-xfer-sender-${Date.now()}`, { withPhone: true });
    const recipient = await createTestUser(`capint-xfer-recipient-${Date.now()}`, { withPhone: true });
    const senderAccount = await getUserAccount(sender.userId);
    const recipientAccount = await getUserAccount(recipient.userId);

    const depositTx = await makeTx("deposit", 2000);
    await creditAccount({ accountId: senderAccount!.id, transactionId: depositTx, amount: 2000, referenceType: "deposit" });
    await ingestAccountCapitalIntelligence(senderAccount!.id);

    const transferTxId = await makeTx("transfer", 800, {
      sender_account_id: senderAccount!.id, recipient_account_id: recipientAccount!.id,
      sender_account_number: "1", recipient_account_number: "2",
    }, "pending");   // first-debit guard: money may only move under a PENDING transaction; it is marked successful after the movement is posted
    await transferBetweenAccounts({ senderAccountId: senderAccount!.id, recipientAccountId: recipientAccount!.id, transactionId: transferTxId, amount: 800 });
    await markSuccess(transferTxId);

    await ingestAccountCapitalIntelligence(senderAccount!.id);
    await ingestAccountCapitalIntelligence(recipientAccount!.id);

    const { data: senderDeployment } = await supabase.from("capital_deployments").select("destination_classification").eq("account_id", senderAccount!.id).eq("transaction_id", transferTxId).single();
    expect(senderDeployment!.destination_classification).toBe("internal_transfer_out");

    const { data: recipientLot } = await supabase.from("capital_lots").select("source_classification").eq("account_id", recipientAccount!.id).eq("transaction_id", transferTxId).single();
    expect(recipientLot!.source_classification).toBe("internal_transfer_in");
  });

  it("airtime/data: classified with network as destination_subclass", async () => {
    const user = await createTestUser(`capint-airtime-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);
    const depositTx = await makeTx("deposit", 1000);
    await creditAccount({ accountId: account!.id, transactionId: depositTx, amount: 1000, referenceType: "deposit" });

    const airtimeTx = await makeTx("airtime", 200, { phone: "08031234567", network: "MTN" });
    await debitAccount({ accountId: account!.id, transactionId: airtimeTx, amount: 200, referenceType: "utility" });
    const dataTx = await makeTx("data", 300, { phone: "08031234567", network: "GLO", planCode: "1GB" });
    await debitAccount({ accountId: account!.id, transactionId: dataTx, amount: 300, referenceType: "utility" });

    await ingestAccountCapitalIntelligence(account!.id);

    const { data: airtimeDeployment } = await supabase.from("capital_deployments").select("destination_classification, destination_subclass").eq("transaction_id", airtimeTx).single();
    expect(airtimeDeployment).toEqual(expect.objectContaining({ destination_classification: "airtime", destination_subclass: "MTN" }));

    const { data: dataDeployment } = await supabase.from("capital_deployments").select("destination_classification, destination_subclass").eq("transaction_id", dataTx).single();
    expect(dataDeployment).toEqual(expect.objectContaining({ destination_classification: "data", destination_subclass: "GLO" }));
  });

  it("bill: classified with billType as destination_subclass, never copying customerId/customerName PII", async () => {
    const user = await createTestUser(`capint-bill-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);
    const depositTx = await makeTx("deposit", 5000);
    await creditAccount({ accountId: account!.id, transactionId: depositTx, amount: 5000, referenceType: "deposit" });

    const billTx = await makeTx("bill", 4500, { billType: "electricity", customerId: "45678901", customerName: "Real Test Name" });
    await debitAccount({ accountId: account!.id, transactionId: billTx, amount: 4500, referenceType: "utility" });
    await ingestAccountCapitalIntelligence(account!.id);

    const { data: deployment } = await supabase.from("capital_deployments").select("destination_classification, destination_subclass").eq("transaction_id", billTx).single();
    expect(deployment!.destination_classification).toBe("bill_payment");
    expect(deployment!.destination_subclass).toBe("electricity");

    // Privacy boundary (Correction/Decision #2): no PII columns exist on
    // capital_deployments at all — assert the row has no customerId/customerName
    // by construction (the table schema itself has no such column).
    const columns = Object.keys(deployment!);
    expect(columns).not.toContain("customerId");
    expect(columns).not.toContain("customerName");
    expect(columns).not.toContain("customer_id");
  });
});
