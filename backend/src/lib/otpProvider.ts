// ── OTP Provider Abstraction ─────────────────────────────────────────────────
//
// Same "one interface, swappable implementation" discipline already used for
// payments (PaymentProvider/VFDPaymentProvider) and notification channels
// (notificationProviders.ts). auth.ts's OTP routes call this interface, never
// Supabase directly — so replacing Supabase's phone-OTP mechanism with a
// Termii-backed one later (Step 2 of the notification roadmap, if that
// decision is made) means writing a new class here and swapping the
// exported instance, not touching route logic, rate limiting, validation, or
// error handling in auth.ts.
//
// Honest scope note: a TermiiOtpProvider would need to do real work no class
// here does yet — generate its own code, persist it (hashed, with an
// expiry), send it via Termii using otpMessages.ts's buildOtpMessage(), and
// verify a submitted code against its own stored record. Supabase's
// signInWithOtp/verifyOtp currently do all of that server-side, invisibly.
// This file only defines the seam; it doesn't pre-build the replacement.

import { createAuthClient } from "./supabase";

export type OtpSendResult = { success: boolean; error?: string };
// token/refreshToken: verifying an OTP with Supabase also signs the user in
// and issues a real session in the same call — carried through here so
// auth.ts's routes don't need to know that detail is Supabase-specific. A
// future provider whose verify step doesn't also produce a session (e.g. a
// custom Termii-backed one) would need to mint one itself here, not push
// that gap onto the route.
export type OtpVerifyResult = { success: boolean; userId?: string; token?: string; refreshToken?: string; error?: string };

export interface OtpProvider {
  readonly name: string;
  sendPhoneOtp(phone: string): Promise<OtpSendResult>;
  verifyPhoneOtp(phone: string, code: string): Promise<OtpVerifyResult>;
  sendEmailOtp(email: string): Promise<OtpSendResult>;
  verifyEmailOtp(email: string, code: string): Promise<OtpVerifyResult>;
}

class SupabaseOtpProvider implements OtpProvider {
  readonly name = "supabase";

  async sendPhoneOtp(phone: string): Promise<OtpSendResult> {
    const { error } = await createAuthClient().auth.signInWithOtp({ phone });
    if (error) return { success: false, error: error.message };
    return { success: true };
  }

  async verifyPhoneOtp(phone: string, code: string): Promise<OtpVerifyResult> {
    const { data, error } = await createAuthClient().auth.verifyOtp({ phone, token: code, type: "sms" });
    if (error || !data.user) return { success: false, error: "Invalid or expired code" };
    return { success: true, userId: data.user.id, token: data.session?.access_token, refreshToken: data.session?.refresh_token };
  }

  async sendEmailOtp(email: string): Promise<OtpSendResult> {
    // shouldCreateUser: false — this is a verification code for an existing
    // flow (change-email, sensitive-action confirmation), not a magic-link
    // signup path. Never silently create a new auth user off an OTP request.
    const { error } = await createAuthClient().auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) return { success: false, error: error.message };
    return { success: true };
  }

  async verifyEmailOtp(email: string, code: string): Promise<OtpVerifyResult> {
    const { data, error } = await createAuthClient().auth.verifyOtp({ email, token: code, type: "email" });
    if (error || !data.user) return { success: false, error: "Invalid or expired code" };
    return { success: true, userId: data.user.id, token: data.session?.access_token, refreshToken: data.session?.refresh_token };
  }
}

export const otpProvider: OtpProvider = new SupabaseOtpProvider();
