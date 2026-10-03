/**
 * Triggers a single real DEV-sandbox inbound credit, specifically to produce
 * a real VFD-originated W-01 webhook delivery to our standalone test
 * receiver (backend/scripts/verify_vfd_webhook_receiver.ts), now configured
 * in VFD's dashboard. Sandbox-only simulated credit, not real money.
 *
 * Does NOT touch CHiUBA's ledger, VFDPaymentProvider.ts, or production
 * webhooks.ts -- this only calls VFD's own DEV-only /credit endpoint via the
 * already-verified vfdHttpClient.ts.
 *
 * Run: npx ts-node --transpile-only scripts/trigger_vfd_w01_webhook_test.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { creditSimulate } from "../src/lib/payments/vfdHttpClient";

const CREDIT_TEST_SENDER = { senderAccountNo: "5050104070", senderBank: "000002" };
const TARGET_SUB_ACCOUNT = "1001709632";
const AMOUNT = "500";

async function main() {
  console.log(`Triggering a ${AMOUNT} sandbox credit to ${TARGET_SUB_ACCOUNT}, to produce a real W-01 webhook delivery...\n`);
  const result = await creditSimulate({
    amount: AMOUNT,
    accountNo: TARGET_SUB_ACCOUNT,
    ...CREDIT_TEST_SENDER,
    senderNarration: "CHiUBA W-01 webhook live verification",
  });
  console.log("VFD /credit response:", JSON.stringify(result));
  console.log("\nCheck the webhook receiver log now for a real inbound delivery.");
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
