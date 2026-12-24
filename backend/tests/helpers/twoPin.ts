import { createAccountPin, recordOtpProof, markPinVerified } from "../../src/lib/pinService";
import { createTransactionPin } from "../../src/lib/transactionPin";
import { TRANSACTION_AUTH_HEADER } from "../../src/middleware/requireTransactionAuthorisation";
import { signedHeaders } from "./deviceSigning";

// Test helper that follows the REAL Two-PIN protocol (it never bypasses or merges the two controls):
//   * LOGIN PIN (6 digits)      authenticates access for a SESSION: enrolled with createAccountPin, then the session is unlocked by proving the OTP (recordOtpProof) and verifying the Login PIN (markPinVerified).
//   * TRANSACTION PIN (4 digits) authorises FINANCIAL ACTIONS: enrolled with createTransactionPin, then entered at POST /auth/tx-auth/confirm for ONE payment.
//   * per-payment authorisation  POST /auth/tx-auth/begin + /confirm return an authId; the money request carries it in the X-Transaction-Authorisation header. Both calls are device-signed.
// The two PINs are different values on purpose, so a test can never pass by using one where the other is required.
// The PIN secrets are test-only values (the same ones money-flows-http uses); without them the real PIN service refuses to hash.
process.env.PIN_PEPPER_V1 ||= "ab".repeat(32); process.env.PIN_PEPPER_CURRENT ||= "1"; process.env.PIN_SCRYPT_LOG2N ||= "14";
export const LOGIN_PIN = "482915";
export const TX_PIN = "3917";

export function sessionIdOf(accessToken: string): string {
  const payload = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8")) as { session_id?: string };
  if (!payload.session_id) throw new Error("the access token carries no session_id: the Two-PIN gates are keyed by session");
  return payload.session_id;
}

/** Enrols BOTH PINs for the user and unlocks THIS session (what a customer does at onboarding and sign-in). */
export async function enrolTwoPins(userId: string, accessToken: string): Promise<void> {
  const version = await createAccountPin(userId, LOGIN_PIN);
  const sid = sessionIdOf(accessToken);
  await recordOtpProof(sid, userId);
  await markPinVerified(sid, userId, version ?? 1, LOGIN_PIN);
  await createTransactionPin(userId, TX_PIN);
}

type Auth = { token: string; key: string };
async function signedPost(base: string, c: Auth, p: string, body: unknown): Promise<{ status: number; body: Record<string, any> }> {
  const text = JSON.stringify(body);
  const res = await fetch(`${base}${p}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.token}`, ...signedHeaders(c.key, "POST", p, text) }, body: text });
  return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, any> };
}

/** Authorises ONE payment (purpose is the route's purpose: withdraw, transfer, airtime, data, bill). Returns the authId to send in X-Transaction-Authorisation. */
export async function authorisePayment(base: string, c: Auth, purpose: string, body: Record<string, unknown>): Promise<string> {
  const begun = await signedPost(base, c, "/auth/tx-auth/begin", { purpose, details: body, idempotencyKey: body.idempotencyKey });
  if (begun.status !== 200 || !begun.body.authId) throw new Error(`tx-auth begin refused: ${begun.status} ${JSON.stringify(begun.body)}`);
  const confirmed = await signedPost(base, c, "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: TX_PIN });
  if (confirmed.status !== 200) throw new Error(`tx-auth confirm refused: ${confirmed.status} ${JSON.stringify(confirmed.body)}`);
  return begun.body.authId as string;
}

export const authHeader = (authId: string): Record<string, string> => ({ [TRANSACTION_AUTH_HEADER]: authId });

export const subOf = (accessToken: string): string => (JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8")) as { sub: string }).sub;
