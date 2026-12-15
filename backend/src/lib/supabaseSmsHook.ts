// ── Supabase "Send SMS" auth hook → Termii ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Why a hook and not a self-issued OTP: Supabase Auth keeps generating, expiring, rate-limiting and verifying the code and issuing the session (all existing
// security controls, unchanged). The only thing replaced is DELIVERY: instead of Supabase's own SMS provider (disabled), Supabase calls this endpoint with the
// code and we send it through Termii. Nothing here stores or validates a code.
//
// Security: Supabase signs the call (Standard Webhooks: HMAC-SHA256 of "<id>.<timestamp>.<raw body>" with the base64 secret). An unsigned, wrongly signed, stale
// or replayed-timestamp call is refused and nothing is sent. The code is never logged. Hosted wiring (Auth → Hooks → Send SMS) is a Chiuba-dev/launch setting:
// docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md section 2.x.
import crypto from "node:crypto";
import { buildOtpMessage } from "./otpMessages";
import { notificationProviders, type ChannelSendResult } from "./notificationProviders";

export const HOOK_TOLERANCE_SECONDS = 300;
/** Supabase gives an HTTP auth hook 5 seconds IN TOTAL (docs, auth-hooks overview). The Termii call inside the hook therefore gets at most 3.5 s, leaving margin for the network and our own work. */
export const HOOK_PROVIDER_TIMEOUT_MS = 3500;

// A webhook-id that was already delivered by SMS is not sent again if the same call arrives twice (a Supabase retry after a slow answer, or a replay inside the 5-minute tolerance): the second call answers 200 without a second paid SMS.
// In-memory and per process (an honest limit: with several backend instances a retry could reach another one). Only a SUCCESSFUL send is remembered, so a failed send can still be retried.
const DELIVERED_IDS = new Map<string, number>();
const DEDUPE_TTL_MS = (HOOK_TOLERANCE_SECONDS + 60) * 1000;
function alreadyDelivered(id: string | undefined, nowMs: number): boolean {
  for (const [k, t] of DELIVERED_IDS) if (nowMs - t > DEDUPE_TTL_MS) DELIVERED_IDS.delete(k);
  return !!id && DELIVERED_IDS.has(id);
}
export function _resetHookDedupeForTests(): void { DELIVERED_IDS.clear(); }

/** Standard Webhooks verification. `secret` is the hook secret as Supabase shows it ("v1,whsec_<base64>"). Pure; never throws. */
export function verifyStandardWebhook(rawBody: Buffer | string, headers: Record<string, string | string[] | undefined>, secret: string, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  const h = (k: string) => { const v = headers[k]; return Array.isArray(v) ? v[0] : v; };
  const id = h("webhook-id"), ts = h("webhook-timestamp"), sigHeader = h("webhook-signature");
  if (!id || !ts || !sigHeader || !secret) return false;
  const tsNum = Number(ts); if (!Number.isFinite(tsNum) || Math.abs(nowSeconds - tsNum) > HOOK_TOLERANCE_SECONDS) return false;
  const b64 = secret.replace(/^v1,/, "").replace(/^whsec_/, ""); let key: Buffer; try { key = Buffer.from(b64, "base64"); } catch { return false; }
  if (key.length === 0) return false;
  const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  const expected = crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest();
  for (const part of sigHeader.split(" ")) {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) continue;
    let given: Buffer; try { given = Buffer.from(sig, "base64"); } catch { continue; }
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return true;
  }
  return false;
}

export type SendSmsHookResult = { status: 200 | 400 | 401 | 500 | 502 | 503; body: Record<string, unknown> };

/** Full handler logic, separated from Express so it is testable. */
export async function handleSendSmsHook(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, deps: { send?: (p: { phoneNumber: string; message: string; timeoutMs?: number }) => Promise<ChannelSendResult>; env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<SendSmsHookResult> {
  const env = deps.env ?? process.env; const send = deps.send ?? ((p) => notificationProviders.sendSMS(p));
  const secret = env.SUPABASE_SEND_SMS_HOOK_SECRET;
  if (!secret) return { status: 500, body: { error: { http_code: 500, message: "SMS hook is not configured" } } };            // fail closed: never send without being able to verify the caller
  if (!rawBody || !verifyStandardWebhook(rawBody, headers, secret, deps.now)) return { status: 401, body: { error: { http_code: 401, message: "Invalid hook signature" } } };
  let payload: { user?: { phone?: string; new_phone?: string }; sms?: { otp?: string } };
  try { payload = JSON.parse(rawBody.toString("utf8")); } catch { return { status: 400, body: { error: { http_code: 400, message: "Malformed hook payload" } } }; }
  // A phone-NUMBER CHANGE code must go to the NEW number (user.new_phone), never the old one. UNVERIFIED against a real Supabase project: whether the hook payload carries new_phone
  // for the phone_change flow must be confirmed on a disposable project before PHONE_CHANGE_NATIVE_VERIFIED is switched on.
  const phone = payload.user?.new_phone || payload.user?.phone, otp = payload.sms?.otp;
  // While delivery is NOT live (mock mode) log which fields the real Supabase payload carried (names and kinds only, never the code or the number): this settles the open phone-change question (does it carry new_phone?) without a send.
  if (env.SMS_MOCK_MODE !== "false") console.log("[SMS_HOOK] payload shape (mock mode, nothing sent):", JSON.stringify({ user: { phone: payload.user?.phone ? "present" : "absent", new_phone: payload.user?.new_phone ? "present" : "absent" }, sms: { otp: otp ? (/^d{6}$/.test(otp) ? "six digits" : "other") : "absent" } }));
  if (!phone || !/^\+?234\d{10}$/.test(phone) || !otp || !/^\d{4,8}$/.test(otp)) return { status: 400, body: { error: { http_code: 400, message: "Invalid phone or code" } } };
  // Mock SMS in PRODUCTION would answer 200 "sent" while no message leaves, and the customer would wait for a code that never comes. Refuse instead (503), so Supabase reports a real failure. Outside production, mock mode keeps answering 200 (local development).
  if (env.SMS_MOCK_MODE !== "false" && env.NODE_ENV === "production") return { status: 503, body: { error: { http_code: 503, message: "SMS delivery is not active" } } };
  const expiry = Number(env.SMS_OTP_EXPIRY_MINUTES);
  if (!Number.isInteger(expiry) || expiry < 1 || expiry > 1440) return { status: 500, body: { error: { http_code: 500, message: "SMS_OTP_EXPIRY_MINUTES must match the Supabase OTP expiry" } } };   // never state an expiry we have not been told
  const hookId = Array.isArray(headers["webhook-id"]) ? headers["webhook-id"][0] : headers["webhook-id"];
  if (alreadyDelivered(hookId, Date.now())) return { status: 200, body: {} };
  // The provider can THROW (for example live mode without an API key). An unhandled rejection here would end the process (see lib/lifecycle.ts), so it is caught and answered as a failed send; the reason is logged without the code or the number.
  let result: ChannelSendResult;
  try { result = await send({ phoneNumber: phone.startsWith("+") ? phone : `+${phone}`, message: buildOtpMessage({ code: otp, expiryMinutes: expiry }), timeoutMs: HOOK_PROVIDER_TIMEOUT_MS }); }
  catch (err) { console.error("[SMS_HOOK] provider threw:", (err as Error).message); return { status: 502, body: { error: { http_code: 502, message: "Verification code could not be sent" } } }; }
  // "success" here means Termii ACCEPTED the message. It is not a delivery confirmation.
  if (!result.success) return { status: 502, body: { error: { http_code: 502, message: "Verification code could not be sent" } } };
  if (hookId) DELIVERED_IDS.set(hookId, Date.now());
  return { status: 200, body: {} };
}
