import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";

const ACCESS_TOKEN_KEY = "chiuba_access_token";
const REFRESH_TOKEN_KEY = "chiuba_refresh_token";
const USER_ID_KEY = "chiuba_user_id";
const PHONE_KEY = "chiuba_phone";
const PIN_HASH_KEY = "chiuba_pin_hash";
const BIOMETRIC_ENABLED_KEY = "chiuba_biometric_enabled";
const LIVENESS_VERIFIED_KEY = "chiuba_liveness_verified";

export type Session = {
  accessToken: string;
  refreshToken: string;
  userId: string;
  phone: string;
};

export async function saveSession(session: Session): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, session.accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, session.refreshToken),
    SecureStore.setItemAsync(USER_ID_KEY, session.userId),
    SecureStore.setItemAsync(PHONE_KEY, session.phone),
  ]);
}

export async function getSession(): Promise<Session | null> {
  const [accessToken, refreshToken, userId, phone] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.getItemAsync(USER_ID_KEY),
    SecureStore.getItemAsync(PHONE_KEY),
  ]);
  if (!accessToken || !refreshToken || !userId || !phone) return null;
  return { accessToken, refreshToken, userId, phone };
}

export async function updateTokens(accessToken: string, refreshToken: string): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken),
  ]);
}

// Called after a successful POST /auth/change-phone — keeps the locally
// cached phone (used by derivePassword() if this device ever needs to
// re-derive a Supabase password) in sync with the real, just-changed value.
export async function updateStoredPhone(phone: string): Promise<void> {
  await SecureStore.setItemAsync(PHONE_KEY, phone);
}

export async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.deleteItemAsync(USER_ID_KEY),
    SecureStore.deleteItemAsync(PHONE_KEY),
    SecureStore.deleteItemAsync(PIN_HASH_KEY),
    SecureStore.deleteItemAsync(LIVENESS_VERIFIED_KEY),
  ]);
}

// The 4-digit app PIN never leaves the device — it only gates access to the
// already-issued Supabase session stored above, it is never sent to the
// server as-is (see derivePassword below for the one place it feeds into
// a server call, and even then only as a derived value).
export async function savePinHash(pin: string): Promise<void> {
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, pin);
  await SecureStore.setItemAsync(PIN_HASH_KEY, hash);
}

export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
  if (!stored) return false;
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, pin);
  return hash === stored;
}

export async function hasLocalPin(): Promise<boolean> {
  return (await SecureStore.getItemAsync(PIN_HASH_KEY)) !== null;
}

// Same local-flag pattern as hasLocalPin() above — set once POST
// /auth/verify-liveness succeeds (LivenessCheckScreen), checked at app
// startup (AuthProvider) so closing the app between VerifyIdentityScreen and
// LivenessCheckScreen resumes at the liveness step, not CreatePin. A stale
// false (e.g. a reinstall on a device that already verified server-side)
// just means an unnecessary but harmless re-check — enforceRules() on the
// backend is the real source of truth either way.
export async function markLivenessVerified(): Promise<void> {
  await SecureStore.setItemAsync(LIVENESS_VERIFIED_KEY, "true");
}

export async function hasCompletedLiveness(): Promise<boolean> {
  return (await SecureStore.getItemAsync(LIVENESS_VERIFIED_KEY)) === "true";
}

// A real, device-local preference (SecurityScreen's "Biometric Login"
// toggle) — LoginScreen reads this before auto-prompting or even offering
// the fingerprint/Face ID button, so turning it off genuinely stops
// biometric login rather than just flipping a decorative switch. Defaults
// to enabled (unset === true) so existing installs keep today's behavior
// — auto-prompt whenever compatible hardware is enrolled — until a user
// explicitly opts out.
export async function isBiometricLoginEnabled(): Promise<boolean> {
  const stored = await SecureStore.getItemAsync(BIOMETRIC_ENABLED_KEY);
  return stored !== "false";
}

export async function setBiometricLoginEnabled(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(BIOMETRIC_ENABLED_KEY, enabled ? "true" : "false");
}

// Supabase's email+password sign-in needs a real password, but this app's
// only user-facing credential is a 4-digit PIN. Deterministic so the same
// PIN always re-derives the same password for login — a dev/mock-mode shim
// until real phone+OTP passwordless auth is turned on (NODE_ENV=production
// switches backend/src/routes/auth.ts's verify-otp to that path already).
export function derivePassword(phone: string, pin: string): string {
  return `chiuba-${phone.replace(/\D/g, "")}-${pin}`;
}

// Supabase requires an email for reliable password-based sign-in in mock
// mode (see backend/src/routes/auth.ts's comments on phone+password support).
// This app only collects a phone number, so a synthetic, never-shown address
// stands in for it under the hood.
export function syntheticEmail(phone: string): string {
  return `${phone.replace(/\D/g, "")}@chiuba.local`;
}
