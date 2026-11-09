// Which requests the backend expects to be device-signed: the money-movement
// routes behind requireDeviceSignature (wallet deposit/transfer/withdraw,
// utilities airtime/data/bill, group contribute, Emergency Fund repay).
// Pure so a backend test can pin it against the server's real route list and
// catch drift. If the server demands a signature this list didn't predict, the
// API client signs and retries once (DEVICE_SIGNATURE_REQUIRED), so a missed
// entry costs one extra round trip, never a failed payment.
const SIGNED_ROUTES: RegExp[] = [
  /^\/wallet\/(deposit|transfer|withdraw)(\?|$)/,
  /^\/utilities\/(airtime|data|bill)(\?|$)/,
  /^\/utilities\/airtime\/schedule(\?|$)/,
  /^\/groups\/contribute(\?|$)/,
  /^\/groups\/[^/?]+\/emergency-fund\/repay(\?|$)/,
  // PIN and phone-number changes are also signed by the bound device (backend: routes/authPin.ts, routes/phoneChange.ts).
  /^\/auth\/pin\/(enroll|change|upgrade)(\?|$)/,
  /^\/auth\/tx-pin\/(create|change|reset|biometric\/enable|biometric\/disable)(\?|$)/,
  /^\/auth\/tx-auth\/(begin|confirm)(\?|$)/,
  /^\/auth\/phone-change\/(request|verify)(\?|$)/,
];

export function requiresDeviceSignature(method: string, path: string): boolean {
  return method.toUpperCase() === "POST" && SIGNED_ROUTES.some((re) => re.test(path));
}
