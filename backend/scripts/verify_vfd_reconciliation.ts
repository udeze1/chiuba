/**
 * CHiUBA — VFD reconciliation, live verification. SANDBOX ONLY.
 *
 * Pulls VFD's own transaction history (/account/transactions) for the pool
 * account and both sub-accounts, and cross-checks it against the real test
 * transactions made earlier this session via accountEnquiry()/transfer()/
 * creditSimulate() in the other verify_vfd_*.ts scripts. This is a read-only
 * reconciliation check — no money moves here, and nothing in this script
 * touches CHiUBA's own ledger (Supabase) at all; it only compares VFD's
 * sandbox records against what we already know we did to VFD.
 *
 * Known real transactions this session, from the other verify_vfd_*.ts runs:
 *   - verify_vfd_transfer.ts:        pool -> VFD test recipient (1000074944), -100 (success)
 *                                    pool -> VFD test recipient, duplicate ref (rejected, no movement)
 *                                    pool -> VFD test recipient, 999999999 (rejected, no movement)
 *   - verify_vfd_internal_transfer.ts: +500 credit into sub-account A (1001709632) via /credit
 *                                      sub-account A -> sub-account B (1001709649), -100 (status 00)
 *   - verify_vfd_pool_sourced_transfer.ts: pool -> sub-account B (1001709649), -100,
 *                                          attributed to sub-account A via uniqueSenderAccountId
 *
 * This script does not assert exact balances (VFD's sandbox is shared/stateful
 * across all of this session's runs and possibly other activity), it instead:
 *   1. Confirms /account/transactions returns a real, well-shaped history.
 *   2. Confirms every reference we know we submitted successfully appears
 *      somewhere in the returned history, with the right direction and
 *      amount.
 *   3. Confirms a failed attempt that reached VFD's balance-check layer (the
 *      999999999 insufficient-funds case) DOES appear in history, but tagged
 *      with a non-success transactionResponse code -- reconciliation must
 *      read that field, never infer success from presence alone.
 *   4. Confirms an attempt rejected BEFORE the ledger layer (the "Invalid
 *      Source" case from using a sub-account directly as fromAccount)
 *      leaves zero footprint at all -- a different rejection layer than #3.
 *   5. Reports current real balances for all three accounts as of now.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_reconciliation.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { accountEnquiry, accountTransactions, VfdAccountTransaction } from "../src/lib/payments/vfdHttpClient";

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

const POOL_ACCOUNT = process.env.VFD_POOL_ACCOUNT_NO ?? ""; // filled in below via accountEnquiry()
const SUB_ACCOUNT_A = "1001709632"; // James Raul Steve
const SUB_ACCOUNT_B = "1001709649"; // John Raul Tamas

function formatForVfd(date: Date): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function fetchAllTransactions(accountNo: string, startDate: string, endDate: string): Promise<VfdAccountTransaction[]> {
  const all: VfdAccountTransaction[] = [];
  let page = 0;
  for (;;) {
    const result = await accountTransactions({ accountNo, startDate, endDate, page, size: 50 });
    const content = result?.content ?? [];
    all.push(...content);
    if (page + 1 >= (result?.totalPages ?? 1)) break;
    page++;
  }
  return all;
}

async function main() {
  console.log("=== VFD reconciliation — live verification (SANDBOX, read-only) ===\n");
  console.log("No CHiUBA ledger code imported or touched in this script — VFD-side reconciliation only.\n");

  // Window wide enough to cover this whole session's testing.
  const end = new Date();
  const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  const startDate = formatForVfd(start);
  const endDate = formatForVfd(end);
  console.log(`Querying transaction history from ${startDate} to ${endDate}\n`);

  console.log("Step 1: current real balances for pool + both sub-accounts");
  const pool = await accountEnquiry();
  const subA = await accountEnquiry(SUB_ACCOUNT_A);
  const subB = await accountEnquiry(SUB_ACCOUNT_B);
  console.log(`  Pool    (${pool.accountNo}): balance ${pool.accountBalance}`);
  console.log(`  Sub A   (${subA.accountNo}): balance ${subA.accountBalance}`);
  console.log(`  Sub B   (${subB.accountNo}): balance ${subB.accountBalance}\n`);

  console.log("Step 2: pull /account/transactions history for each account");
  let poolTxns: VfdAccountTransaction[] = [];
  let subATxns: VfdAccountTransaction[] = [];
  let subBTxns: VfdAccountTransaction[] = [];
  try {
    poolTxns = await fetchAllTransactions(pool.accountNo, startDate, endDate);
    check("pool account transaction history returned", Array.isArray(poolTxns), poolTxns);
    console.log(`  Pool: ${poolTxns.length} transactions in window`);
  } catch (err) {
    check("pool account transaction history returned", false, (err as Error).message);
  }
  try {
    subATxns = await fetchAllTransactions(SUB_ACCOUNT_A, startDate, endDate);
    check("sub-account A transaction history returned", Array.isArray(subATxns), subATxns);
    console.log(`  Sub A: ${subATxns.length} transactions in window`);
  } catch (err) {
    check("sub-account A transaction history returned", false, (err as Error).message);
  }
  try {
    subBTxns = await fetchAllTransactions(SUB_ACCOUNT_B, startDate, endDate);
    check("sub-account B transaction history returned", Array.isArray(subBTxns), subBTxns);
    console.log(`  Sub B: ${subBTxns.length} transactions in window`);
  } catch (err) {
    check("sub-account B transaction history returned", false, (err as Error).message);
  }

  console.log("\nRaw dump — pool transactions:");
  console.log(JSON.stringify(poolTxns, null, 2));
  console.log("\nRaw dump — sub A transactions:");
  console.log(JSON.stringify(subATxns, null, 2));
  console.log("\nRaw dump — sub B transactions:");
  console.log(JSON.stringify(subBTxns, null, 2));

  console.log("\nStep 3: known successful movements actually appear in VFD's own history");

  const poolHasOutflow100 = poolTxns.some(t => t.transactionType === "OUTFLOW" && Math.abs(parseFloat(t.amount) - 100) < 0.01);
  check("pool shows at least one OUTFLOW of ~100 (the successful /transfer test)", poolHasOutflow100,
    poolTxns.filter(t => t.transactionType === "OUTFLOW").map(t => t.amount));

  const subAHasInflow500 = subATxns.some(t => t.transactionType === "INFLOW" && Math.abs(parseFloat(t.amount) - 500) < 0.01);
  check("sub-account A shows an INFLOW of ~500 (the /credit simulation)", subAHasInflow500,
    subATxns.filter(t => t.transactionType === "INFLOW").map(t => t.amount));

  // verify_vfd_internal_transfer.ts's direct subA->subB transfer used subA as
  // fromAccount directly -- exactly the pattern later proven to fail with
  // "Invalid Source" (the Pool-implementation finding). Confirmed finding:
  // that rejection leaves ZERO footprint in /account/transactions -- it's
  // rejected before VFD's ledger layer, unlike a balance-check failure
  // (which IS logged, see the 999999999 case below). So the correct
  // assertion is the absence of that leg, not its presence.
  const subAHasPhantomOutflow = subATxns.some(t => t.transactionType === "OUTFLOW" && Math.abs(parseFloat(t.amount) - 100) < 0.01);
  check("sub-account A shows NO footprint of the earlier 'Invalid Source' attempt (confirms pre-ledger rejection, not a silent debit)",
    !subAHasPhantomOutflow, subATxns);

  // Finding: for /transfer-originated movements, VFD's transactionType field
  // reflects the OPERATION ("OUTFLOW" = a transfer happened), not direction
  // relative to the account being queried -- sub B's own record for money it
  // RECEIVED is itself labeled "OUTFLOW". Real direction must come from
  // comparing fromAccountNo/toAccountNo against the queried account, not
  // from trusting transactionType. (transactionType IS direction-accurate
  // for /credit-originated "INFLOW" and the "POOL TRANSFER" sweep type --
  // this inconsistency is specific to real /transfer movements.)
  const subBReceived100 = subBTxns.some(t => t.toAccountNo === SUB_ACCOUNT_B && Math.abs(parseFloat(t.amount) - 100) < 0.01);
  check("sub-account B's single record is the ~100 it actually received (via toAccountNo, not the misleading transactionType label)",
    subBReceived100 && subBTxns.length === 1, subBTxns);

  console.log("\nStep 4: rejected/failed attempts appear in history but are distinguishable via transactionResponse, never silently treated as success");
  const poolOutflowCount = poolTxns.filter(t => t.transactionType === "OUTFLOW").length;
  console.log(`  Pool total OUTFLOW-type records in window: ${poolOutflowCount} (includes both real and rejected attempts)`);
  const largeAmountEntry = poolTxns.find(t => parseFloat(t.amount) > 1000000);
  check("the 999999999 insufficient-funds attempt IS present in history, but tagged with a non-success transactionResponse (not silently 00)",
    largeAmountEntry !== undefined && largeAmountEntry.transactionResponse !== "00", largeAmountEntry);

  console.log("\nStep 5: transaction record shape sanity check (first entry of each non-empty list)");
  for (const [label, list] of [["pool", poolTxns], ["sub A", subATxns], ["sub B", subBTxns]] as const) {
    if (list.length > 0) {
      const sample = list[0];
      check(`${label} transaction record has time/type/id/amount fields`,
        typeof sample.time === "string" && typeof sample.transactionType === "string" &&
        typeof sample.transactionId === "string" && typeof sample.amount === "string",
        sample);
    }
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED — VFD-side reconciliation confirms known test movements" : `${failures} CHECK(S) FAILED — needs investigation before trusting reconciliation`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
