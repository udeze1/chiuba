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

export type SendSmsHookResult = { status: 200 | 400 | 401 | 500 | 502; body: Record<string, unknown> };

/** Full handler logic, separated from Express so it is testable. */
export async function handleSendSmsHook(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, deps: { send?: (p: { phoneNumber: string; message: string }) => Promise<ChannelSendResult>; env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<SendSmsHookResult> {
  const env = deps.env ?? process.env; const send = deps.send ?? ((p) => notificationProviders.sendSMS(p));
  const secret = env.SUPABASE_SEND_SMS_HOOK_SECRET;
  if (!secret) return { status: 500, body: { error: { http_code: 500, message: "SMS hook is not configured" } } };            // fail closed: never send without being able to verify the caller
  if (!rawBody || !verifyStandardWebhook(rawBody, headers, secret, deps.now)) return { status: 401, body: { error: { http_code: 401, message: "Invalid hook signature" } } };
  let payload: { user?: { phone?: string; new_phone?: string }; sms?: { otp?: string } };
  try { payload = JSON.parse(rawBody.toString("utf8")); } catch { return { status: 400, body: { error: { http_code: 400, message: "Malformed hook payload" } } }; }
  // A phone-NUMBER CHANGE code must go to the NEW number (user.new_phone), never the old one. UNVERIFIED against a real Supabase project: whether the hook payload carries new_phone
  // for the phone_change flow must be confirmed on a disposable project before PHONE_CHANGE_NATIVE_VERIFIED is switched on.
  const phone = payload.user?.new_phone || payload.user?.phone, otp = payload.sms?.otp;
  if (!phone || !/^\+?234\d{10}$/.test(phone) || !otp || !/^\d{4,8}$/.test(otp)) return { status: 400, body: { error: { http_code: 400, message: "Invalid phone or code" } } };
  const expiry = Number(env.SMS_OTP_EXPIRY_MINUTES);
  if (!Number.isFinite(expiry) || expiry <= 0) return { status: 500, body: { error: { http_code: 500, message: "SMS_OTP_EXPIRY_MINUTES must match the Supabase OTP expiry" } } };   // never state an expiry we have not been told
  // The provider can THROW (for example live mode without an API key). An unhandled rejection here would end the process (see lib/lifecycle.ts), so it is caught and answered as a failed send; the reason is logged without the code or the number.
  let result: ChannelSendResult;
  try { result = await send({ phoneNumber: phone.startsWith("+") ? phone : `+${phone}`, message: buildOtpMessage({ code: otp, expiryMinutes: expiry }) }); }
  catch (err) { console.error("[SMS_HOOK] provider threw:", (err as Error).message); return { status: 502, body: { error: { http_code: 502, message: "Verification code could not be sent" } } }; }
  // "success" here means Termii ACCEPTED the message. It is not a delivery confirmation.
  if (!result.success) return { status: 502, body: { error: { http_code: 502, message: "Verification code could not be sent" } } };
  return { status: 200, body: {} };
}
