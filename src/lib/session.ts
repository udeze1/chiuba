import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { createDeviceOnlyItems } from "./secureItems";
import { createPinRecord, checkPinRecord, isPinRecord, pinOwnerMatches } from "./pinHash";
import { PIN_MAX_ATTEMPTS, parsePinLock, serializePinLock, pinLockState, afterWrongPin, type PinLockState } from "./pinLockout";

const ACCESS_TOKEN_KEY = "chiuba_access_token";
const REFRESH_TOKEN_KEY = "chiuba_refresh_token";
const USER_ID_KEY = "chiuba_user_id";
const PHONE_KEY = "chiuba_phone";
const PIN_HASH_KEY = "chiuba_pin_hash";
const BIOMETRIC_ENABLED_KEY = "chiuba_biometric_enabled";
const LIVENESS_VERIFIED_KEY = "chiuba_liveness_verified";
const DISPLAY_NAME_KEY = "chiuba_display_name";
const PIN_FAILURES_KEY = "chiuba_pin_failures";
const PIN_LENGTH_KEY = "chiuba_pin_length";    // how many digits this phone's Login PIN has (4 = legacy, 6); absent = 4
const PIN_OWNER_KEY = "chiuba_pin_owner";      // the user id this phone's PIN belongs to: a PIN is never inherited by a different account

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

// Called after a successful POST /auth/change-phone — keeps the locally cached phone in sync with the real, just-changed value.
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
    items.remove(PIN_OWNER_KEY),
    items.remove(PIN_LENGTH_KEY),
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

/**
 * The session EXPIRED or could not be refreshed. The customer proves the phone again with a code, but this phone's PIN, its wrong-PIN counter and the device key stay: nothing
 * about the device changed, so there is no reason to make them invent a new PIN. (Device replacement is a different event, handled by the bound-device check, and a deliberate
 * sign-out or account switch uses clearSession(), which removes everything including the PIN.) The PIN stays tied to its owner (see hasLocalPinFor).
 */
export async function clearSessionKeepingPin(): Promise<void> {
  await Promise.all([
    items.remove(ACCESS_TOKEN_KEY),
    items.remove(REFRESH_TOKEN_KEY),
    items.remove(USER_ID_KEY),
    items.remove(PHONE_KEY),
    items.remove(DISPLAY_NAME_KEY),
  ]);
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

// Local PIN attempt limit (logic in pinLockout.ts). The PIN only gates the already-issued session on THIS phone, so this is a device-side brake: 5 wrong tries lock the
// screen, each further round doubles the lock up to 15 minutes, the counter survives restarts, and a clock set backwards does not release a lock.
export { PIN_MAX_ATTEMPTS };
export type { PinLockState };

export async function getPinLockState(now: number = Date.now()): Promise<PinLockState> {
  return pinLockState(parsePinLock(await items.read(PIN_FAILURES_KEY)), now);
}

export async function recordPinFailure(now: number = Date.now()): Promise<PinLockState> {
  const next = afterWrongPin(parsePinLock(await items.read(PIN_FAILURES_KEY)), now);
  await items.write(PIN_FAILURES_KEY, serializePinLock(next));
  return pinLockState(next, now);
}

export async function resetPinFailures(): Promise<void> {
  await items.remove(PIN_FAILURES_KEY);
}

const randomBytes = (n: number): Uint8Array => Crypto.getRandomBytes(n);

// The 4-digit app PIN never leaves the device and the server never receives it or anything derived from it. It is kept as a salted PBKDF2 record (pinHash.ts) in the platform
// secure store, bound to the account that chose it.
export async function savePinHash(pin: string): Promise<void> {
  const record = await createPinRecord(pin, randomBytes);
  await items.write(PIN_HASH_KEY, record);
  await items.write(PIN_LENGTH_KEY, String(pin.length === 6 ? 6 : 4));
  const session = await getSession();
  if (session) await items.write(PIN_OWNER_KEY, session.userId);
  // A freshly chosen PIN (create / change / forgot-PIN reset) replaces the old one completely and starts with a clean slate.
  await items.remove(PIN_FAILURES_KEY);
}

export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await items.read(PIN_HASH_KEY);
  const result = await checkPinRecord(pin, stored, randomBytes);
  if (result.ok && result.upgradedRecord) await items.write(PIN_HASH_KEY, result.upgradedRecord);   // old bare-hash or lower-cost record is replaced the moment the right PIN is entered
  return result.ok;
}

/** The length of the Login PIN this phone holds: 6, or 4 for a PIN made before the 6-digit change. */
export async function getLocalPinLength(): Promise<4 | 6> { return (await items.read(PIN_LENGTH_KEY)) === "6" ? 6 : 4; }

export async function hasLocalPin(): Promise<boolean> {
  return isPinRecord(await items.read(PIN_HASH_KEY));
}

/** Does this phone hold a PIN that belongs to THIS account? A PIN left by a different account is not usable: the new account chooses its own. */
export async function hasLocalPinFor(userId: string): Promise<boolean> {
  if (!(await hasLocalPin())) return false;
  return pinOwnerMatches(await items.read(PIN_OWNER_KEY), userId);
}

/** A PIN created before owners were recorded: adopt it for the signed-in account (done at launch, while that account's session is the one in use). */
export async function adoptLegacyPinOwner(userId: string): Promise<void> {
  if ((await hasLocalPin()) && (await items.read(PIN_OWNER_KEY)) === null) await items.write(PIN_OWNER_KEY, userId);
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

export async function clearLivenessFlag(): Promise<void> {
  await items.remove(LIVENESS_VERIFIED_KEY);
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
// The phone-number contract lives in ./phoneCanonical (one place). Re-exported here only so older imports keep working.
export { canonicalPhone } from "./phoneCanonical";

// Supabase requires an email for reliable password-based sign-in in mock
// mode (see backend/src/routes/auth.ts's comments on phone+password support).
// This app only collects a phone number, so a synthetic, never-shown address
// stands in for it under the hood.
export function syntheticEmail(phone: string): string {
  return `${phone.replace(/\D/g, "")}@chiuba.local`;
}
