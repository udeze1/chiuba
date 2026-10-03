/**
 * CHiUBA — testing the "Invalid Source" hypothesis: a transfer must
 * originate from the POOL account, with a sub-account attributed via
 * uniqueSenderAccountId, not used directly as fromAccount. SANDBOX ONLY.
 *
 * Uses the pool account's real settled balance (not the still-unsettled
 * /credit test), so this is independent of that separate open question.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_pool_sourced_transfer.ts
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

const SUB_ACCOUNT_A = "1001709632"; // James Raul Steve — the "attributed" originator
const ACCOUNT_B = "1001709649";     // John Raul Tamas — destination
const INTRA_BANK_CODE = "999999";

async function main() {
  console.log("=== Testing: pool as fromAccount + uniqueSenderAccountId (SANDBOX) ===\n");

  const pool = await accountEnquiry();
  console.log(`Pool account: ${pool.accountNo} | balance ${pool.accountBalance}\n`);

  const subAccountA = await accountEnquiry(SUB_ACCOUNT_A);
  console.log(`Sub-account A (attributed sender): ${subAccountA.accountNo} | accountId ${subAccountA.accountId}\n`);

  const to = await transferRecipientEnquiry({ accountNo: ACCOUNT_B, bank: INTRA_BANK_CODE, transferType: "intra" });
  console.log(`To: ${to.name} | account ${to.account.number}\n`);

  console.log("Test: transfer with fromAccount=pool, uniqueSenderAccountId=sub-account A's accountId");
  try {
    const result = await transfer({
      fromAccount: pool.accountNo,
      uniqueSenderAccountId: subAccountA.accountId,
      fromClientId: pool.clientId,
      fromClient: pool.client,
      fromSavingsId: pool.accountId,
      toClientId: to.clientId,
      toClient: to.name,
      toSavingsId: to.account.id,
      toBvn: to.bvn,
      toAccount: to.account.number,
      toBank: INTRA_BANK_CODE,
      transferType: "intra",
      amount: "100",
      remark: "CHiUBA pool-sourced transfer hypothesis test",
      reference: `CHIUBA-VERIFY-${Date.now()}-poolsourced`,
    });
    check("transfer succeeded (status 00) — confirms Pool implementation + uniqueSenderAccountId is the correct pattern", result.status === "00", result);
    console.log(`\n  ${JSON.stringify(result)}\n`);
  } catch (err) {
    check("transfer succeeded (status 00)", false, (err as Error).message);
  }

  console.log(`\n=== ${failures === 0 ? "HYPOTHESIS CONFIRMED" : "HYPOTHESIS NOT CONFIRMED — needs more investigation, not a guess"} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
