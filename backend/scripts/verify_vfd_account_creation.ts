/**
 * CHiUBA — VFD /client/tiers/individual (account creation), live verification.
 *
 * Third real endpoint proven against VFD's DEV sandbox. Creates REAL test
 * accounts in VFD's sandbox (using VFD's own published test BVN/NIN data,
 * not invented values) — this is Tier 1 only, per the 2026-10-01 decision
 * to keep VFD's Tier 1 limit for launch. No change to VFD_MOCK_MODE, nothing
 * in VFDPaymentProvider.ts touched, no CHiUBA ledger/database involved.
 *
 * Verified against docs/VFD_API_REFERENCE.md §1 / §3.3 before writing any
 * code — including the easy-to-miss two-different-date-formats trap.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_account_creation.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createIndividualAccount } from "../src/lib/payments/vfdHttpClient";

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

// Real VFD-published test identities (docs/VFD_API_REFERENCE.md §5) — not
// invented. Two different identities used for the two paths so a real
// "Client Account Exists" collision doesn't happen until Test 3, on purpose.
const NIN_ONLY_TEST = { nin: "74353922112", dobTableFormat: "05-Apr-1994" }; // James Raul Steve
const BVN_ONLY_TEST = { bvn: "22222222265", dobTableFormat: "05-Apr-1994" }; // John Raul Tamas

// The test-data table only gives one DOB format (DD-Mon-YYYY); the NIN-only
// endpoint needs ISO (YYYY-MM-DD) instead — converting here, not guessing a
// second test value.
function toIsoDate(ddMonYyyy: string): string {
  const months: Record<string, string> = {
    Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
    Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
  };
  const [day, mon, year] = ddMonYyyy.split("-");
  return `${year}-${months[mon]}-${day.padStart(2, "0")}`;
}

async function main() {
  console.log("=== VFD /client/tiers/individual (account creation) — live verification ===\n");

  console.log("Test 1: create a Tier 1 account with NIN + DOB only (ISO date format)");
  try {
    const result = await createIndividualAccount({
      nin: NIN_ONLY_TEST.nin,
      dateOfBirth: toIsoDate(NIN_ONLY_TEST.dobTableFormat),
    });
    check("received a real accountNo", typeof result.accountNo === "string" && result.accountNo.length > 0, result);
    check("currentTier is 1", result.currentTier === "1" || result.alreadyExisted, result);
    console.log(`\n  Account: ${result.accountNo} | ${result.firstname} ${result.lastname} | tier ${result.currentTier} | alreadyExisted=${result.alreadyExisted}\n`);
  } catch (err) {
    check("received a real accountNo", false, (err as Error).message);
  }

  console.log("Test 2: create a Tier 1 account with BVN + DOB only (DD-Mon-YYYY date format)");
  let bvnAccountNo: string | null = null;
  try {
    const result = await createIndividualAccount({
      bvn: BVN_ONLY_TEST.bvn,
      dateOfBirth: BVN_ONLY_TEST.dobTableFormat,
    });
    bvnAccountNo = result.accountNo;
    check("received a real accountNo", typeof result.accountNo === "string" && result.accountNo.length > 0, result);
    console.log(`\n  Account: ${result.accountNo} | ${result.firstname} ${result.lastname} | tier ${result.currentTier} | alreadyExisted=${result.alreadyExisted}\n`);
  } catch (err) {
    check("received a real accountNo", false, (err as Error).message);
  }

  console.log("Test 3: repeat Test 2's exact call — must come back as an idempotent 'already exists', not an error");
  try {
    const result = await createIndividualAccount({
      bvn: BVN_ONLY_TEST.bvn,
      dateOfBirth: BVN_ONLY_TEST.dobTableFormat,
    });
    check("alreadyExisted is true on repeat", result.alreadyExisted === true, result);
    check("same accountNo as Test 2", bvnAccountNo !== null && result.accountNo === bvnAccountNo, { expected: bvnAccountNo, got: result.accountNo });
  } catch (err) {
    check("alreadyExisted is true on repeat", false, (err as Error).message);
  }

  console.log("Test 4: wrong date format for a nin-only call is rejected locally, before ever reaching VFD");
  try {
    await createIndividualAccount({ nin: "00000000000", dateOfBirth: "05-Apr-1994" }); // BVN-style format on a NIN-only call — deliberately wrong
    check("rejected the wrong date format", false, "did not throw");
  } catch (err) {
    check("rejected the wrong date format", (err as Error).message.includes("YYYY-MM-DD"), (err as Error).message);
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED — account creation confirmed working" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
