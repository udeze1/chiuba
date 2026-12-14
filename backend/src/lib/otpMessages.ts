// ── OTP / Verification Code Messaging ───────────────────────────────────────
//
// Deliberately separate from the Canonical Notification Registry
// (eventRegistry.ts / notificationTemplates.ts / notificationEventMapping.ts /
// notificationDecisionEngine.ts / notificationQueue.ts). An OTP is a
// synchronous, security-critical credential exchange, not a user-facing event
// notification — see the explanation that shipped alongside this file for why
// the two are kept structurally apart.
//
// CURRENT WIRING (updated 14 December 2026; the earlier text here said Termii was not started): OTP codes are still generated, expired, rate-limited and
// verified by Supabase Auth (signInWithOtp / verifyOtp in routes/auth.ts, unchanged). Only DELIVERY is ours: Supabase's "Send SMS" auth hook calls
// POST /hooks/supabase/send-sms (lib/supabaseSmsHook.ts), which verifies the Standard Webhooks signature, builds THIS message and sends it through Termii
// (notificationProviders.sendSMS). The hosted hook setting (Auth > Hooks > Send SMS) and the production switches are launch settings that are NOT activated.
//
// Plain ASCII punctuation only (no em dashes/curly quotes) — deliberate,
// unlike the Canonical Registry's templates. A single non-GSM-7 character
// forces the whole SMS into UCS-2 encoding, cutting the single-segment limit
// from 160 characters to 70 and silently doubling the segment (cost) for
// every OTP sent. OTP is the highest-volume SMS this app will ever send, so
// this is the one template where that tradeoff actually matters.

export type OtpMessageOptions = {
  code: string;
  expiryMinutes: number; // required, not defaulted — pass the real configured OTP expiry, don't let this file guess it
};

export function buildOtpMessage({ code, expiryMinutes }: OtpMessageOptions): string {
  return `Your CHiUBA verification code is ${code}. It expires in ${expiryMinutes} minutes. Never share this code with anyone - not even CHiUBA staff.`;
}
