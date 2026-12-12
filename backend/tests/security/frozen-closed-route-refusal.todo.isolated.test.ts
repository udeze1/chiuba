import { describe, it } from "vitest";

// PREPARED, NOT IMPLEMENTED (OW-66 W0-C, Day 73). Route-level frozen/closed-account refusal tests for a LATER, separately approved stage.
// Why they are not written now: they need a running API process against a disposable database (the backend must not be started in W0) and the customer-facing refusal wording and the hold/credit policy for a frozen member's payout are
// founder decisions (D-MF-35 is not approved). The database trigger passing its own suite does NOT prove route-level enforcement; today no test exercises a money route with a frozen or closed customer.
// Each todo names the route, the expected status and the evidence to assert. Vitest reports them as "todo" (neither passed nor failed).
// Day 83 (D1): the two freeze/unfreeze items that used to be listed here are now IMPLEMENTED in tests/security/admin-freeze-account-authority.isolated.test.ts (12 tests).
describe("OW-66 route-level frozen/closed refusal (todo, later stage)", () => {
  const routes = [
    "POST /wallet/withdraw", "POST /wallet/transfer (frozen SENDER)", "POST /wallet/transfer (frozen RECIPIENT)", "POST /utilities/airtime", "POST /utilities/data", "POST /utilities/bills (each category)", "POST /groups/contribute",
    "scheduled airtime run", "automatic group payout to a frozen member", "emergency-fund repayment of a frozen member", "referral reward to a frozen referrer", "POST /wallet/deposit and inbound provider credit to a frozen account",
    "inbound provider credit to a CLOSED account (expect Suspense)", "admin reversal of a transaction owned by a frozen account", "chargeback refund to a frozen customer", "stranded-transaction recovery credit to a frozen account",
  ];
  for (const r of routes) it.todo(`${r}: a frozen or closed customer is refused with a clear message (not a misleading 404), nothing is posted, no success row is left, and the refusal is recorded; corrective credits follow the approved policy`);
  it.todo("a freeze arriving between the debit and the fee of an in-flight withdrawal: corrective steps finish, new ones are refused, no partial financial transaction remains");
});
