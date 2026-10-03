/**
 * CHiUBA — VFD /transfer, live verification. SANDBOX ONLY — test funds in
 * VFD's dev environment, nothing real.
 *
 * Fifth real endpoint, and the first that moves money. Composes the pieces
 * already proven: /account/enquiry for the "from" side (our own pool
 * account), /transfer/recipient for the "to" side (VFD's own published
 * intra test recipient), then /transfer itself with a real SHA-512
 * signature. Per explicit instruction, VFDPaymentProvider.ts and
 * VFD_MOCK_MODE are untouched — nothing outside this script calls transfer().
 *
 * Tests a real success AND real failure handling, since a transfer's status
 * code is itself the meaningful result (docs/VFD_API_REFERENCE.md §4), not
 * just a pass/fail flag:
 *   1. A real small intra transfer — proves the signature is computed
 *      correctly (a wrong signature fails closed with "02 Signature
 *      Mismatch", not a silent success).
 *   2. Repeating the exact same reference — proves VFD's documented
 *      duplicate-reference handling ("98 Transaction Exists").
 *   3. A fresh reference for an amount exceeding the pool's real balance —
 *      proves a real failure-category response, not asserting one exact
 *      code since that's not independently confirmed for this sandbox.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_transfer.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { accountEnquiry, transferRecipientEnquiry, transfer } from "../src/lib/payments/vfdHttpClient";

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

// VFD's own published intra-bank test recipient (docs/VFD_API_REFERENCE.md §5).
const INTRA_RECIPIENT = { accountNo: "1000074944", bank: "999999" };

function reference(suffix: string): string {
  return `CHIUBA-VERIFY-${Date.now()}-${suffix}`;
}

async function main() {
  console.log("=== VFD /transfer — live verification (SANDBOX, test funds only) ===\n");

  const from = await accountEnquiry();
  console.log(`From (our pool account): ${from.accountNo} | balance ${from.accountBalance}\n`);

  const to = await transferRecipientEnquiry({ ...INTRA_RECIPIENT, transferType: "intra" });
  console.log(`To (test recipient): ${to.name} | account ${to.account.number}\n`);

  const sharedParams = {
    fromAccount: from.accountNo,
    fromClientId: from.clientId,
    fromClient: from.client,
    fromSavingsId: from.accountId,
    toClientId: to.clientId,
    toClient: to.name,
    toSavingsId: to.account.id,
    toBvn: to.bvn,
    toAccount: to.account.number,
    toBank: INTRA_RECIPIENT.bank,
    transferType: "intra" as const,
    remark: "CHiUBA VFD integration verification",
  };

  console.log("Test 1: a real, small, successful intra transfer");
  const ref1 = reference("success");
  let firstResult;
  try {
    firstResult = await transfer({ ...sharedParams, amount: "100", reference: ref1 });
    check("status 00 (success)", firstResult.status === "00", firstResult);
    check("received a real txnId", typeof firstResult.txnId === "string" && firstResult.txnId.length > 0, firstResult);
    console.log(`\n  ${JSON.stringify(firstResult)}\n`);
  } catch (err) {
    check("status 00 (success)", false, (err as Error).message);
  }

  console.log("Test 2: repeating the exact same reference — must be rejected as a duplicate, not silently re-processed");
  try {
    const result = await transfer({ ...sharedParams, amount: "100", reference: ref1 });
    check("duplicate reference rejected (status 98)", result.status === "98", result);
  } catch (err) {
    check("duplicate reference rejected (status 98)", false, (err as Error).message);
  }

  console.log("\nTest 3: a fresh reference, amount far exceeding the pool's real balance — must fail, not silently succeed");
  try {
    const result = await transfer({ ...sharedParams, amount: "999999999", reference: reference("insufficient") });
    check("rejected as a failure, not status 00", result.status !== "00", result);
    console.log(`\n  ${JSON.stringify(result)}\n`);
  } catch (err) {
    check("rejected as a failure, not status 00", false, (err as Error).message);
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED — /transfer confirmed working, including failure paths" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
