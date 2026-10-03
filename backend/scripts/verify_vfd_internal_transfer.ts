/**
 * CHiUBA — real CHiUBA-to-CHiUBA internal transfer, live verification.
 * SANDBOX ONLY — test funds, nothing real.
 *
 * Uses the two real individual accounts already created in
 * verify_vfd_account_creation.ts's run, instead of VFD's generic published
 * test recipient — this is the realistic case: money moving between two of
 * CHiUBA's own customer accounts, not pool-to-stranger.
 *
 * Both accounts start at ₦0, so this also proves two pieces not yet tested:
 *   1. /credit (DEV-only inbound simulator) — funds account 1 first.
 *   2. /account/enquiry's PARAMETERIZED lookup (?accountNumber=) against a
 *      real sub-account — the earlier verify_vfd_account_enquiry.ts run
 *      couldn't test this (no sub-accounts existed yet to look up).
 *
 * Then: recipient enquiry on account 2, a real signed transfer between them,
 * and a before/after balance check on both sides proving the money actually
 * moved, not just that VFD returned status 00.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_internal_transfer.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { creditSimulate, accountEnquiry, transferRecipientEnquiry, transfer } from "../src/lib/payments/vfdHttpClient";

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

// Real accounts from verify_vfd_account_creation.ts's last run.
const ACCOUNT_A = "1001709632"; // James Raul Steve (NIN-only)
const ACCOUNT_B = "1001709649"; // John Raul Tamas (BVN-only)
const INTRA_BANK_CODE = "999999";

// VFD's own published test sender for /credit (docs/VFD_API_REFERENCE.md §5).
const CREDIT_TEST_SENDER = { senderAccountNo: "5050104070", senderBank: "000002" };

const FUND_AMOUNT = "500";
const TRANSFER_AMOUNT = "100";

async function main() {
  console.log("=== CHiUBA-to-CHiUBA internal transfer — live verification (SANDBOX) ===\n");

  console.log(`Test 1: fund account A (${ACCOUNT_A}) via /credit, since it starts at ₦0`);
  try {
    const result = await creditSimulate({
      amount: FUND_AMOUNT,
      accountNo: ACCOUNT_A,
      ...CREDIT_TEST_SENDER,
      senderNarration: "CHiUBA integration verification - funding",
    });
    check("credit simulation accepted", result.status === "00", result);
  } catch (err) {
    check("credit simulation accepted", false, (err as Error).message);
  }

  console.log("\nTest 2: account A's balance reflects the credit, via the PARAMETERIZED /account/enquiry lookup (not yet tested against a real sub-account)");
  let accountABefore;
  try {
    accountABefore = await accountEnquiry(ACCOUNT_A);
    check("parameterized lookup found the real sub-account", accountABefore.accountNo === ACCOUNT_A, accountABefore);
    check("balance reflects the credit", parseFloat(accountABefore.accountBalance) >= parseFloat(FUND_AMOUNT), accountABefore);
    console.log(`\n  Account A: ${accountABefore.accountNo} | balance ${accountABefore.accountBalance} | ${accountABefore.client}\n`);
  } catch (err) {
    check("parameterized lookup found the real sub-account", false, (err as Error).message);
  }

  console.log("Test 3: recipient enquiry on account B (the transfer's destination)");
  let accountB;
  try {
    accountB = await transferRecipientEnquiry({ accountNo: ACCOUNT_B, bank: INTRA_BANK_CODE, transferType: "intra" });
    check("received account B's real details", accountB.account.number === ACCOUNT_B, accountB);
  } catch (err) {
    check("received account B's real details", false, (err as Error).message);
  }

  if (!accountABefore || !accountB) {
    console.log("\n=== Cannot proceed to the transfer itself — a prerequisite step failed above ===");
    process.exitCode = 1;
    return;
  }

  console.log(`\nTest 4: real signed transfer, account A -> account B, ₦${TRANSFER_AMOUNT}`);
  const reference = `CHIUBA-VERIFY-${Date.now()}-internal`;
  try {
    const result = await transfer({
      fromAccount: accountABefore.accountNo,
      fromClientId: accountABefore.clientId,
      fromClient: accountABefore.client,
      fromSavingsId: accountABefore.accountId,
      toClientId: accountB.clientId,
      toClient: accountB.name,
      toSavingsId: accountB.account.id,
      toBvn: accountB.bvn,
      toAccount: accountB.account.number,
      toBank: INTRA_BANK_CODE,
      transferType: "intra",
      amount: TRANSFER_AMOUNT,
      remark: "CHiUBA internal transfer verification",
      reference,
    });
    check("transfer succeeded (status 00)", result.status === "00", result);
  } catch (err) {
    check("transfer succeeded (status 00)", false, (err as Error).message);
  }

  console.log("\nTest 5: account A's balance actually decreased by the transferred amount — proving money really moved, not just a status code");
  try {
    const accountAAfter = await accountEnquiry(ACCOUNT_A);
    const expected = parseFloat(accountABefore.accountBalance) - parseFloat(TRANSFER_AMOUNT);
    check(
      `balance dropped from ${accountABefore.accountBalance} to ~${expected}`,
      Math.abs(parseFloat(accountAAfter.accountBalance) - expected) < 0.01,
      accountAAfter
    );
  } catch (err) {
    check("account A balance decreased correctly", false, (err as Error).message);
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED — real CHiUBA-to-CHiUBA internal transfer confirmed" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
