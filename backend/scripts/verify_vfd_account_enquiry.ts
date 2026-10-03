/**
 * CHiUBA — VFD /account/enquiry, live verification.
 *
 * Second real endpoint proven against VFD's DEV sandbox, after auth. Still
 * zero money movement — this is a read-only lookup of our own pool account.
 * No change to VFD_MOCK_MODE, nothing in VFDPaymentProvider.ts touched.
 *
 * Verified against docs/VFD_API_REFERENCE.md §3.6.1 / §5.1 before writing
 * any code — not guessed.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_account_enquiry.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { accountEnquiry } from "../src/lib/payments/vfdHttpClient";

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

async function main() {
  console.log("=== VFD /account/enquiry — live verification ===\n");

  console.log("Test 1: enquiry with NO accountNumber (should return the pool account)");
  try {
    const pool = await accountEnquiry();
    check("received a real account response", typeof pool.accountNo === "string" && pool.accountNo.length > 0, pool);
    console.log(`\n  Pool account: ${pool.accountNo} | balance ${pool.accountBalance} | ${pool.client} | ${pool.savingsProductName}\n`);
  } catch (err) {
    check("received a real account response", false, (err as Error).message);
  }

  // Test 2 deliberately NOT included yet: an earlier version of this script
  // tried re-querying the pool account's own number via the accountNumber
  // param and got "status=01 Account Not Found". Re-reading VFD's own doc
  // line ("When accountNumber is not passed the pool account details is
  // returned") - the parameterized path is for looking up a specific
  // CUSTOMER sub-account, not the pool account itself. There's no real
  // customer account to test this against until account creation is built,
  // so this is deferred rather than tested with a known-invalid case.

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED — /account/enquiry (pool lookup) confirmed working" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
