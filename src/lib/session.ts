import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { createDeviceOnlyItems } from "./secureItems";

const ACCESS_TOKEN_KEY = "chiuba_access_token";
const REFRESH_TOKEN_KEY = "chiuba_refresh_token";
const USER_ID_KEY = "chiuba_user_id";
const PHONE_KEY = "chiuba_phone";
const PIN_HASH_KEY = "chiuba_pin_hash";
const BIOMETRIC_ENABLED_KEY = "chiuba_biometric_enabled";
const LIVENESS_VERIFIED_KEY = "chiuba_liveness_verified";
const DISPLAY_NAME_KEY = "chiuba_display_name";
const PIN_FAILURES_KEY = "chiuba_pin_failures";

// Everything that can authorise or unlock a session (tokens, user id, phone,
// PIN hash, liveness flag) is kept device-only — excluded from iCloud/iTunes
// backups and never migrated to another phone — via secureItems.ts, which also
// migrates existing installs' legacy items safely on first read. The biometric
// preference below is not sensitive and stays in ordinary SecureStore.
const items = createDeviceOnlyItems(
  {
    get: (name) => SecureStore.getItemAsync(name),
    set: (name, value, deviceOnly) =>
      SecureStore.setItemAsync(name, value, deviceOnly ? { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY } : undefined),
    delete: (name) => SecureStore.deleteItemAsync(name),
  },
  (message) => console.warn("[SESSION_STORE]", message),
);

export type Session = {
  accessToken: string;
  refreshToken: string;
  userId: string;
  phone: string;
};

export async function saveSession(session: Session): Promise<void> {
  await Promise.all([
    items.write(ACCESS_TOKEN_KEY, session.accessToken),
    items.write(REFRESH_TOKEN_KEY, session.refreshToken),
    items.write(USER_ID_KEY, session.userId),
    items.write(PHONE_KEY, session.phone),
  ]);
}

export async function getSession(): Promise<Session | null> {
  const [accessToken, refreshToken, userId, phone] = await Promise.all([
    items.read(ACCESS_TOKEN_KEY),
    items.read(REFRESH_TOKEN_KEY),
    items.read(USER_ID_KEY),
    items.read(PHONE_KEY),
  ]);
  if (!accessToken || !refreshToken || !userId || !phone) return null;
  return { accessToken, refreshToken, userId, phone };
}

export async function updateTokens(accessToken: string, refreshToken: string): Promise<void> {
  await Promise.all([
    items.write(ACCESS_TOKEN_KEY, accessToken),
    items.write(REFRESH_TOKEN_KEY, refreshToken),
  ]);
}

// Called after a successful POST /auth/change-phone — keeps the locally
// cached phone (used by derivePassword() if this device ever needs to
// re-derive a Supabase password) in sync with the real, just-changed value.
export async function updateStoredPhone(phone: string): Promise<void> {
  await items.write(PHONE_KEY, phone);
}

export async function clearSession(): Promise<void> {
  // The device key (deviceKey.ts) is deliberately NOT cleared here: signing out
  // must not change which device this is.
  await Promise.all([
    items.remove(ACCESS_TOKEN_KEY),
    items.remove(REFRESH_TOKEN_KEY),
    items.remove(USER_ID_KEY),
    items.remove(PHONE_KEY),
    items.remove(PIN_HASH_KEY),
    items.remove(LIVENESS_VERIFIED_KEY),
    items.remove(DISPLAY_NAME_KEY),
    items.remove(PIN_FAILURES_KEY),
  ]);
  // Whatever ends a session (logout, switch account, session ended, wrong
  // device), this phone's push token must stop belonging to the account that
  // just left. Fire-and-forget and offline-safe: if it can't be released now it
  // is retried at the next app start. Imported lazily to avoid an import cycle.
  void import("./pushRegistration").then((m) => m.releasePushTokenIfSignedOut()).catch(() => undefined);
}

// The account holder's real name, cached on this phone (device-only, like the
// session) so the Login screen can say whose account it is unlocking before
// anything has been fetched. Sourced from GET /auth/me's profile.fullName —
// never invented; null until a real name has been seen on this device.
export async function saveDisplayName(name: string | null | undefined): Promise<void> {
  const trimmed = name?.trim();
  if (!trimmed) return;
  await items.write(DISPLAY_NAME_KEY, trimmed);
}

export async function getDisplayName(): Promise<string | null> {
  return items.read(DISPLAY_NAME_KEY);
}

// Local PIN attempt limit. The PIN only gates the already-issued session on
// THIS phone, so this is a device-side brake (5 wrong tries → a lock that
// doubles each further round, capped at 15 min) — it is not a server-side
// lockout, and a server-side per-account limit does not exist yet.
export const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCK_BASE_MS = 60_000;
const PIN_LOCK_MAX_MS = 15 * 60_000;

export type PinLockState = { failures: number; lockedUntil: number | null; attemptsLeft: number };

function parsePinFailures(raw: string | null): { failures: number; lockedUntil: number } {
  if (!raw) return { failures: 0, lockedUntil: 0 };
  const [f, l] = raw.split("|");
  const failures = Number.parseInt(f, 10);
  const lockedUntil = Number.parseInt(l, 10);
  return { failures: Number.isFinite(failures) ? failures : 0, lockedUntil: Number.isFinite(lockedUntil) ? lockedUntil : 0 };
}

function toPinLockState(failures: number, lockedUntil: number, now: number): PinLockState {
  const locked = lockedUntil > now;
  return {
    failures,
    lockedUntil: locked ? lockedUntil : null,
    attemptsLeft: locked ? 0 : PIN_MAX_ATTEMPTS - (failures % PIN_MAX_ATTEMPTS),
  };
}

export async function getPinLockState(now: number = Date.now()): Promise<PinLockState> {
  const { failures, lockedUntil } = parsePinFailures(await items.read(PIN_FAILURES_KEY));
  return toPinLockState(failures, lockedUntil, now);
}

export async function recordPinFailure(now: number = Date.now()): Promise<PinLockState> {
  const prev = parsePinFailures(await items.read(PIN_FAILURES_KEY));
  const failures = prev.failures + 1;
  let lockedUntil = prev.lockedUntil;
  if (failures % PIN_MAX_ATTEMPTS === 0) {
    const rounds = failures / PIN_MAX_ATTEMPTS;
    lockedUntil = now + Math.min(PIN_LOCK_BASE_MS * 2 ** (rounds - 1), PIN_LOCK_MAX_MS);
  }
  await items.write(PIN_FAILURES_KEY, `${failures}|${lockedUntil}`);
  return toPinLockState(failures, lockedUntil, now);
}

export async function resetPinFailures(): Promise<void> {
  await items.remove(PIN_FAILURES_KEY);
}

// The 4-digit app PIN never leaves the device — it only gates access to the
// already-issued Supabase session stored above, it is never sent to the
// server as-is (see derivePassword below for the one place it feeds into
// a server call, and even then only as a derived value).
export async function savePinHash(pin: string): Promise<void> {
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, pin);
  await items.write(PIN_HASH_KEY, hash);
  // A freshly chosen PIN (create / change / forgot-PIN reset) starts with a clean slate.
  await items.remove(PIN_FAILURES_KEY);
}

export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await items.read(PIN_HASH_KEY);
  if (!stored) return false;
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, pin);
  return hash === stored;
}

export async function hasLocalPin(): Promise<boolean> {
  return (await items.read(PIN_HASH_KEY)) !== null;
}

// Same local-flag pattern as hasLocalPin() above — set once POST
// /auth/verify-liveness succeeds (LivenessCheckScreen), checked at app
// startup (AuthProvider) so closing the app between VerifyIdentityScreen and
// LivenessCheckScreen resumes at the liveness step, not CreatePin. A stale
// false (e.g. a reinstall on a device that already verified server-side)
// just means an unnecessary but harmless re-check — enforceRules() on the
// backend is the real source of truth either way.
export async function markLivenessVerified(): Promise<void> {
  await items.write(LIVENESS_VERIFIED_KEY, "true");
}

export async function hasCompletedLiveness(): Promise<boolean> {
  return (await items.read(LIVENESS_VERIFIED_KEY)) === "true";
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
/** The canonical E.164 spelling (+2348012345678) of whatever Nigerian spelling a screen holds. The server signs/verifies device proofs over THIS string (contract: lib/phone.ts on the backend). */
export function canonicalPhone(phone: string): string {
  const digits = phone.replace(/D/g, "");
  return `+${digits.startsWith("234") ? digits : `234${digits.replace(/^0+/, "")}`}`;
}

export function derivePassword(phone: string, pin: string): string {
  // Always derive from the international digits (234801...), whichever spelling the screen holds (+234..., 234..., 0801...): the same customer must always
  // get the same password. Accounts created through the app already used these digits, so nothing about them changes.
  const digits = phone.replace(/\D/g, "");
  const international = digits.startsWith("234") ? digits : `234${digits.replace(/^0+/, "")}`;
  return `chiuba-${international}-${pin}`;
}

// Supabase requires an email for reliable password-based sign-in in mock
// mode (see backend/src/routes/auth.ts's comments on phone+password support).
// This app only collects a phone number, so a synthetic, never-shown address
// stands in for it under the hood.
export function syntheticEmail(phone: string): string {
  return `${phone.replace(/\D/g, "")}@chiuba.local`;
}
