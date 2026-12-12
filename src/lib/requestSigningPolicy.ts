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
  /^\/auth\/pin\/(enroll|change|upgrade|reset)(\?|$)/,
  /^\/auth\/tx-pin\/(create|change|reset|biometric\/enable|biometric\/disable)(\?|$)/,
  /^\/auth\/tx-auth\/(begin|confirm)(\?|$)/,
  /^\/auth\/phone-change\/(request|verify)(\?|$)/,
  // FG-35 / FG-40 (9 December 2026): sensitive group actions (backend: middleware/sensitiveAction.ts).
  /^\/groups\/(create|join|join-request)(\?|$)/,
  /^\/groups\/invites\/[^/?]+\/accept(\?|$)/,
  /^\/groups\/join-requests\/[^/?]+\/approve(\?|$)/,
  /^\/groups\/migration-confirmation\/[^/?]+\/confirm(\?|$)/,      // W33 (founder-approved)
  /^\/groups\/[^/?]+\/(leave|activate|renew|dissolve|invite-link\/regenerate|invitation-links|transfer-leadership|early-access\/mark-paid)(\?|$)/,
];
// The same protected actions that are not POSTs. DELETE and PATCH carry the same signature (a body-less request signs the empty body).
const SIGNED_OTHER: { method: string; re: RegExp }[] = [
  { method: "DELETE", re: /^\/auth\/account(\?|$)/ },
  { method: "DELETE", re: /^\/auth\/devices\/[^/?]+(\?|$)/ },
  { method: "PATCH", re: /^\/groups\/[^/?]+(\?|$)/ },
  { method: "PATCH", re: /^\/auth\/biometric(\?|$)/ },      // the server asks for the signature only when the request turns biometrics ON; turning it off is refused-and-re-sent-signed at worst
];

export function requiresDeviceSignature(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === "POST") return SIGNED_ROUTES.some((re) => re.test(path));
  return SIGNED_OTHER.some((r) => r.method === m && r.re.test(path));
}
