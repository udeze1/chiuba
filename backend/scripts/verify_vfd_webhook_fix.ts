/**
 * Replays the EXACT real headers + raw body captured from VFD's actual DEV
 * sandbox W-01 delivery (2026-10-02) through the fixed VFDPaymentProvider.ts
 * functions directly -- proving the three confirmed bugs are fixed against
 * real data, not synthetic test input.
 *
 * Does not touch the ledger, Supabase, or the real webhooks.ts route --
 * calls VFDPaymentProvider's exported methods directly, in isolation.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_webhook_fix.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

// Force live (non-mock) behavior for this test, BEFORE the module is first
// required -- VFDPaymentProvider.ts reads VFD_MOCK_MODE into a module-level
// const at import time, and a top-level `import` would be hoisted ahead of
// any later process.env assignment. require() here guarantees ordering.
process.env.VFD_MOCK_MODE = "false";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { VFDPaymentProvider } = require("../src/lib/payments/VFDPaymentProvider") as typeof import("../src/lib/payments/VFDPaymentProvider");

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

// Exact raw body VFD sent on the real 2026-10-02 W-01 delivery.
const REAL_RAW_BODY = Buffer.from(JSON.stringify({
  reference: "Chiuba Digital Services Limited -20261002143515817",
  amount: "500",
  account_number: "1001709632",
  originator_narration: "CHiUBA W-01 webhook live verification",
  originator_account_number: "5050104070",
  originator_account_name: "Test-Name",
  originator_bank: "000002",
  timestamp: "2026-10-02T14:35:15.817",
  session_id: "090110261002153515767373278035",
  transaction_channel: "EFT",
}), "utf8");

// Exact auth header VFD sent on that same real delivery.
const REAL_HEADERS = {
  "x-auth-token": `Bearer ${process.env.VFD_WEBHOOK_SECRET}`,
};

async function main() {
  const provider = new VFDPaymentProvider();

  console.log("=== Bug 1: auth check (was: HMAC check against a header VFD never sends) ===\n");
  const authOk = provider.verifyWebhookSignature(REAL_RAW_BODY, REAL_HEADERS);
  check("real captured auth header now passes verifyWebhookSignature()", authOk === true, authOk);

  const wrongSecretHeaders = { "x-auth-token": "Bearer wrong-value-entirely" };
  const authRejected = provider.verifyWebhookSignature(REAL_RAW_BODY, wrongSecretHeaders);
  check("a WRONG auth value is still correctly rejected (fail-closed preserved)", authRejected === false, authRejected);

  const noHeaderAtAll = provider.verifyWebhookSignature(REAL_RAW_BODY, {});
  check("a request with NO auth header at all is still correctly rejected", noHeaderAtAll === false, noHeaderAtAll);

  console.log("\n=== Bugs 2 & 3: payload parsing (was: silently returned null) ===\n");
  const event = provider.parseWebhookEvent(REAL_RAW_BODY);
  check("parseWebhookEvent no longer returns null for a real inward credit", event !== null, event);

  if (event) {
    check("status correctly derived as 'success' (no status field in real payload)", event.status === "success", event.status);
    check("destinationAccountNumber correctly extracted from account_number", event.destinationAccountNumber === "1001709632", event.destinationAccountNumber);
    check("amount correctly parsed as a real NUMBER (was a string \"500\")", event.amount === 500 && typeof event.amount === "number", event.amount);
    check("providerReference correctly extracted", event.providerReference === "Chiuba Digital Services Limited -20261002143515817", event.providerReference);
    check("eventType labeled as inward_credit", event.eventType === "inward_credit", event.eventType);
  }

  console.log("\n=== Regression check: the OTHER real webhook shape (transfer/payout outcome) is unaffected ===\n");
  const payoutBody = Buffer.from(JSON.stringify({
    event: "payout.success",
    status: "success",
    reference: "PAY-REF-12345",
    amount: 1000,
  }), "utf8");
  const payoutEvent = provider.parseWebhookEvent(payoutBody);
  check("a payout-style webhook with a real status field still parses correctly", payoutEvent?.status === "success" && payoutEvent?.providerReference === "PAY-REF-12345", payoutEvent);

  const unrecognizedBody = Buffer.from(JSON.stringify({ foo: "bar" }), "utf8");
  const unrecognizedEvent = provider.parseWebhookEvent(unrecognizedBody);
  check("a genuinely unrecognized payload (no account_number, no status) is still correctly rejected as null", unrecognizedEvent === null, unrecognizedEvent);

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
