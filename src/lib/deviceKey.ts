import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { apiRequest, ApiError } from "./apiClient";
import { getSession } from "./session";
import { signDeviceProof, signRequest, type DeviceProofBody } from "./deviceProof";
import { createDeviceKeyManager } from "./deviceKeyCore";

// CBN device binding — this phone's identity. One P-256 private key per app
// install, kept in the platform secure store. It is deliberately NOT part of
// session.ts's clearSession(): logging out must not change which device this
// is, or "same phone, log out and back in" would look like a brand-new device.
//
// WHAT PROTECTS IT (be precise — see docs/CBN_DEVICE_BINDING_IMPLEMENTATION.md):
//  • iOS: a Keychain item, accessibility WHEN_UNLOCKED_THIS_DEVICE_ONLY — kept
//    out of iCloud/iTunes backups so it can't be restored onto another phone.
//    The Keychain generally survives delete + reinstall on the same phone
//    (platform behaviour, unverified on a device).
//  • Android: encrypted with an AES-256-GCM key in the Android Keystore
//    (expo-secure-store 15.0.8; no StrongBox requested, hardware backing not
//    verified). Uninstalling erases the Keystore key, so the stored key is
//    lost and the app generates a new one — a new device (OTP + 24h cap).
//  • NOT hardware-resident: the P-256 key is generated and used in JavaScript,
//    so it is exposed in app memory while signing. A non-extractable
//    Secure Enclave / Keystore / StrongBox key needs a native module and a
//    custom build (see the doc above); do not describe this as hardware-backed.

const DEVICE_PRIVATE_KEY = "chiuba_device_private_key";

const keyManager = createDeviceKeyManager({
  storage: {
    get: () => SecureStore.getItemAsync(DEVICE_PRIVATE_KEY),
    set: (value) => SecureStore.setItemAsync(DEVICE_PRIVATE_KEY, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  },
  randomBytes: (length) => Crypto.getRandomBytes(length),
  onInvalidStoredKey: () => console.warn("[DEVICE_KEY] stored device key was not usable; creating a new one"),
});

function platformExtras(): { deviceType?: "ios" | "android"; osVersion?: string } {
  const deviceType = Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : undefined;
  return { deviceType, osVersion: String(Platform.Version) };
}

// Fetches a fresh server challenge and signs it, pinned to `context`
// ("otp:<phone>" for verify-otp, "bind:<userId>" for POST /auth/device/bind).
export async function buildDeviceProof(context: string): Promise<DeviceProofBody> {
  const { challenge } = await apiRequest<{ challenge: string }>("/auth/device/challenge", { auth: false });
  const privateKey = await keyManager.getOrCreate();
  return signDeviceProof(privateKey, challenge, context, platformExtras());
}

export type DeviceBindResult = "bound_first" | "unchanged" | "verification_required" | "skipped";

// Binds or re-confirms THIS device for the signed-in session. Called after
// onboarding and on every unlock; idempotent. Never throws — a network or
// secure-store failure returns "skipped" (money routes enforce the real gate
// server-side), and a failed key read NEVER causes a new key to be created.
// "verification_required" means the account is bound to a different phone: the
// caller must sign the user out and send them through the OTP sign-in.
export async function ensureDeviceBound(): Promise<DeviceBindResult> {
  try {
    const session = await getSession();
    if (!session) return "skipped";
    const proof = await buildDeviceProof(`bind:${session.userId}`);
    const res = await apiRequest<{ outcome: "bound_first" | "unchanged" }>("/auth/device/bind", { method: "POST", body: proof });
    return res.outcome;
  } catch (err) {
    if (err instanceof ApiError && err.status === 403 && err.code === "NEW_DEVICE_VERIFICATION_REQUIRED") {
      return "verification_required";
    }
    return "skipped";
  }
}

// Headers that prove a money request came from THIS phone's registered key.
// Fetches a fresh single-use challenge and signs
// method | path | SHA-256(body) | challenge. Called by apiClient for every send
// (including the retry after a token refresh), never reused. If this phone has
// no key it throws DEVICE_KEY_MISSING — it must not mint a new key, which could
// not be the registered one.
export async function signRequestHeaders(method: string, path: string, bodyText: string): Promise<Record<string, string>> {
  const privateKey = await keyManager.getExisting();
  if (!privateKey) {
    throw new ApiError(403, "This phone needs to be verified again. Please sign out and sign in with a code.", "DEVICE_KEY_MISSING");
  }
  const { challenge } = await apiRequest<{ challenge: string }>("/auth/device/challenge", { auth: false });
  const bodySha256Hex = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, bodyText);
  const signature = signRequest(privateKey, { method, path, bodySha256Hex, challenge });
  return { "X-Device-Challenge": challenge, "X-Device-Signature": signature };
}
