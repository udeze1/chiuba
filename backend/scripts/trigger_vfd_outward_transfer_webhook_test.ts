/**
 * Triggers a single real DEV-sandbox outward transfer, to see whether VFD
 * fires a real payout.success/payout.failed webhook to the same URL
 * registered for W-01 (inward credit), or whether outward notifications need
 * a separate dashboard registration we haven't found yet.
 *
 * Reuses the already-verified pool-sourced transfer pattern from
 * verify_vfd_pool_sourced_transfer.ts. Sandbox-only, not real money.
 *
 * Run: npx ts-node --transpile-only scripts/trigger_vfd_outward_transfer_webhook_test.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { accountEnquiry, transferRecipientEnquiry, transfer } from "../src/lib/payments/vfdHttpClient";

const SUB_ACCOUNT_A = "1001709632"; // James Raul Steve — attributed originator
const INTRA_RECIPIENT = { accountNo: "1000074944", bank: "999999" }; // VFD's published intra test recipient

async function main() {
  console.log("=== Triggering a real outward sandbox transfer, to observe any payout webhook ===\n");

  const pool = await accountEnquiry();
  console.log(`Pool account: ${pool.accountNo} | balance ${pool.accountBalance}`);

  const subAccountA = await accountEnquiry(SUB_ACCOUNT_A);
  const to = await transferRecipientEnquiry({ ...INTRA_RECIPIENT, transferType: "intra" });
  console.log(`To: ${to.name} | account ${to.account.number}\n`);

  const reference = `CHIUBA-W02-TEST-${Date.now()}`;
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
    toBank: INTRA_RECIPIENT.bank,
    transferType: "intra",
    amount: "100",
    remark: "CHiUBA outward webhook live test",
    reference,
  });

  console.log("Transfer response:", JSON.stringify(result));
  console.log(`\nReference used: ${reference}`);
  console.log("Check the webhook receiver log now for any payout.success/payout.failed delivery.");
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
