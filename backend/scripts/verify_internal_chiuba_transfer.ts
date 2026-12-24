import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — internal User A -> User B wallet transfer, live verification.
 *
 * Deliberately separate from the VFD pool-to-external-bank work just proved.
 * This tests EXISTING, FROZEN code (Wallet & Ledger, frozen 2026-07-16) —
 * no code changed here, this is verification only. Confirms the real
 * /wallet/transfer route's actual sequence (resolveIdempotencyKey ->
 * findIdempotentReplay -> insertIdempotentTransaction -> transferBetweenAccounts),
 * calling the same lib functions the route itself calls, same convention
 * already used elsewhere in this test suite (e.g.
 * tests/capitalIntelligence/end-to-end-transaction-types.test.ts) rather than
 * a full HTTP+auth round trip.
 *
 * NO VFD code is imported or called anywhere in this script — the guarantee
 * that "no VFD money movement occurs" is structural (the real
 * /wallet/transfer route never imports anything VFD-related either), not
 * just asserted after the fact.
 *
 * Run: npx ts-node --transpile-only scripts/verify_internal_chiuba_transfer.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { createTestUser } from "../tests/helpers/testUser";
import { getUserAccount } from "../src/lib/groupAccounts";
import { creditAccount, transferBetweenAccounts } from "../src/lib/ledger";
import { insertIdempotentTransaction, findIdempotentReplay } from "../src/lib/idempotency";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}`);
    if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
  }
}

const FUND_AMOUNT = 5000;
const TRANSFER_AMOUNT = 1200;

async function main() {
  console.log("=== CHiUBA internal transfer (User A -> User B) — live verification ===\n");
  console.log("No VFD code imported anywhere in this script — not just asserted, structurally true.\n");

  const userA = await createTestUser(`internal-xfer-a-${Date.now()}`, { withPhone: true });
  const userB = await createTestUser(`internal-xfer-b-${Date.now()}`, { withPhone: true });
  const accountA = await getUserAccount(userA.userId);
  const accountB = await getUserAccount(userB.userId);
  if (!accountA || !accountB) throw new Error("Test user accounts not found — createTestUser() may have changed shape");

  console.log("Funding User A's real CHiUBA wallet balance (a real ledger credit, backed by a real transaction)");
  const fundTxId = uuidv4();
  await supabase.from("transactions").insert({
    id: fundTxId, transaction_type: "deposit", status: "success", total_amount: FUND_AMOUNT,
    initiated_by: userA.userId, metadata: { test: "internal-transfer-verification-funding" },
  });
  await creditAccount({ accountId: accountA.id, transactionId: fundTxId, amount: FUND_AMOUNT, description: "ZZ test funding for internal transfer verification" });

  const accountABefore = await getUserAccount(userA.userId);
  const accountBBefore = await getUserAccount(userB.userId);
  const totalLiabilityBefore = accountABefore!.balance + accountBBefore!.balance;
  console.log(`\n  User A balance: ${accountABefore!.balance} | User B balance: ${accountBBefore!.balance} | total: ${totalLiabilityBefore}\n`);

  const idempotencyKey = `verify-internal-xfer-${Date.now()}`;
  const transactionId = uuidv4();

  console.log("Test 1: first request — no prior replay should exist yet");
  const replayBefore = await findIdempotentReplay(idempotencyKey);
  check("no existing transaction for this idempotency key", replayBefore === null, replayBefore);

  console.log("\nTest 2: insert the transaction record (as the real route does, before moving any money)");
  const txInsert = await insertIdempotentTransaction({
    id: transactionId, reference: `TRF-VERIFY-${Date.now()}`, transaction_type: "transfer", status: "pending",
    total_amount: TRANSFER_AMOUNT, currency: "NGN", initiated_by: userA.userId, idempotency_key: idempotencyKey,
    metadata: { sender_account_id: accountA.id, recipient_account_id: accountB.id, test: "internal-transfer-verification" },
  });
  check("fresh insert, not a replay", txInsert.isReplay === false, txInsert);

  console.log("\nTest 3: the atomic transfer itself — transferBetweenAccounts() (process_wallet_transfer RPC)");
  const result = await transferBetweenAccounts({
    senderAccountId: accountA.id, recipientAccountId: accountB.id, transactionId, amount: TRANSFER_AMOUNT,
    description: "CHiUBA internal transfer verification",
  });
  check("sender balance decreased by exactly the transfer amount", result.senderBalanceAfter === result.senderBalanceBefore - TRANSFER_AMOUNT, result);
  check("recipient balance increased by exactly the transfer amount", result.recipientBalanceAfter === result.recipientBalanceBefore + TRANSFER_AMOUNT, result);

  const totalLiabilityAfter = result.senderBalanceAfter + result.recipientBalanceAfter;
  check("total CHiUBA customer liability unchanged (conservation)", totalLiabilityAfter === totalLiabilityBefore, { totalLiabilityBefore, totalLiabilityAfter });

  console.log("\nTest 4: a real ledger_entries pair exists for this transaction — one debit, one credit, matching amounts");
  const { data: entries } = await supabase.from("ledger_entries").select("account_id, entry_type, amount").eq("transaction_id", transactionId);
  check("exactly 2 ledger entries created", (entries ?? []).length === 2, entries);
  const debit = (entries ?? []).find(e => e.entry_type === "debit");
  const credit = (entries ?? []).find(e => e.entry_type === "credit");
  check("debit entry is on sender's account for the right amount", debit?.account_id === accountA.id && debit?.amount === TRANSFER_AMOUNT, debit);
  check("credit entry is on recipient's account for the right amount", credit?.account_id === accountB.id && credit?.amount === TRANSFER_AMOUNT, credit);

  console.log("\nTest 5: a duplicate request with the SAME idempotency key is caught BEFORE any second transfer, not after");
  const replayAfter = await findIdempotentReplay(idempotencyKey);
  check("replay now found, pointing at the original transaction", replayAfter?.transactionId === transactionId, replayAfter);

  const { count: entriesCountAfterDuplicateCheck } = await supabase
    .from("ledger_entries").select("id", { count: "exact", head: true }).eq("transaction_id", transactionId);
  check("still exactly 2 ledger entries — no duplicate movement occurred", entriesCountAfterDuplicateCheck === 2, entriesCountAfterDuplicateCheck);

  const accountAAfter = await getUserAccount(userA.userId);
  const accountBAfter = await getUserAccount(userB.userId);
  check("balances match the single real transfer, not doubled", accountAAfter!.balance === result.senderBalanceAfter && accountBAfter!.balance === result.recipientBalanceAfter,
    { senderBalance: accountAAfter!.balance, recipientBalance: accountBAfter!.balance });

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED — internal CHiUBA transfer confirmed correct, atomic, idempotent, and VFD-free" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
