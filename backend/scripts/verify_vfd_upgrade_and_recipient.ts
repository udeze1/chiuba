/**
 * CHiUBA — VFD tier upgrade (/client/update) + beneficiary enquiry
 * (/transfer/recipient), live verification.
 *
 * Two independent, unrelated capabilities tested together per request:
 * 1. Upgrading the two real accounts from verify_vfd_account_creation.ts to
 *    Tier 2 — a capability check only. Does NOT change the 2026-10-01
 *    decision to launch on Tier 1; nothing calls this from a real route.
 * 2. /transfer/recipient — the REAL nameEnquiry() target (not
 *    /account/enquiry), using VFD's own published test recipients. Read-only.
 *
 * No change to VFD_MOCK_MODE, nothing in VFDPaymentProvider.ts touched.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_upgrade_and_recipient.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { upgradeIndividualAccountTier, transferRecipientEnquiry } from "../src/lib/payments/vfdHttpClient";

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

// Real accounts created in verify_vfd_account_creation.ts's last run, plus
// the missing identity field for each (from the same VFD test-data table —
// James Raul Steve's BVN, John Raul Tamas's NIN).
const NIN_ONLY_ACCOUNT = { accountNo: "1001709632", missingBvn: "22222222264" };
const BVN_ONLY_ACCOUNT = { accountNo: "1001709649", missingNin: "12193230212" };

async function main() {
  console.log("=== Part 1: Tier upgrade (/client/update) — capability check only ===\n");

  console.log("Test 1: upgrade the NIN-only account to Tier 2 by supplying its BVN");
  try {
    const result = await upgradeIndividualAccountTier({ accountNo: NIN_ONLY_ACCOUNT.accountNo, bvn: NIN_ONLY_ACCOUNT.missingBvn });
    check("currentTier is now 2", result.currentTier === "2", result);
    check("bvnVerification succeeded", result.bvnVerification === "Successful", result);
  } catch (err) {
    check("currentTier is now 2", false, (err as Error).message);
  }

  console.log("\nTest 2: upgrade the BVN-only account to Tier 2 by supplying its NIN");
  try {
    const result = await upgradeIndividualAccountTier({ accountNo: BVN_ONLY_ACCOUNT.accountNo, nin: BVN_ONLY_ACCOUNT.missingNin });
    check("currentTier is now 2", result.currentTier === "2", result);
    check("ninVerification succeeded", result.ninVerification === "Successful", result);
  } catch (err) {
    check("currentTier is now 2", false, (err as Error).message);
  }

  console.log("\n=== Part 2: /transfer/recipient (the real nameEnquiry() target) ===\n");

  console.log("Test 3: inter-bank recipient lookup (VFD's own published test data)");
  try {
    const result = await transferRecipientEnquiry({ accountNo: "1111111103", bank: "000002", transferType: "inter" });
    check("received a real recipient name", typeof result.name === "string" && result.name.length > 0, result);
    console.log(`\n  Recipient: ${result.name} | account ${result.account.number} | ${result.bank} | ${result.status}\n`);
  } catch (err) {
    check("received a real recipient name", false, (err as Error).message);
  }

  console.log("Test 4: intra-bank (VFD-to-VFD) recipient lookup (VFD's own published test data)");
  try {
    const result = await transferRecipientEnquiry({ accountNo: "1000074944", bank: "999999", transferType: "intra" });
    check("received a real recipient name", typeof result.name === "string" && result.name.length > 0, result);
    console.log(`\n  Recipient: ${result.name} | account ${result.account.number} | ${result.bank} | ${result.status}\n`);
  } catch (err) {
    check("received a real recipient name", false, (err as Error).message);
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
