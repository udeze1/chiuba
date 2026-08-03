// ── OTP / Verification Code Messaging ───────────────────────────────────────
//
// Deliberately separate from the Canonical Notification Registry
// (eventRegistry.ts / notificationTemplates.ts / notificationEventMapping.ts /
// notificationDecisionEngine.ts / notificationQueue.ts). An OTP is a
// synchronous, security-critical credential exchange, not a user-facing event
// notification — see the explanation that shipped alongside this file for why
// the two are kept structurally apart.
//
// Not wired to a real send yet. Two things still need to happen before this
// is live:
//   1. Termii integration (Step 2 of the notification roadmap — deliberately
//      not started here).
//   2. A real architectural change this file does NOT make: production OTP
//      today (backend/src/routes/auth.ts's /request-otp and /verify-otp)
//      delegates entirely to Supabase Auth's own phone-OTP mechanism
//      (supabase.auth.signInWithOtp / verifyOtp) — Supabase generates the
//      code, sends it via whichever SMS provider is configured in the
//      Supabase dashboard, and verifies it server-side. None of that path
//      currently calls this function, or Termii, or any custom message.
//      Routing OTP through Termii means replacing that delegation with a
//      self-issued code (generate, hash + expire it in our own storage, send
//      via Termii, verify against our own record) — real, separate work, not
//      a byproduct of adding this template.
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
  return `Your Chiuba verification code is ${code}. It expires in ${expiryMinutes} minutes. Never share this code with anyone - not even Chiuba staff.`;
}
