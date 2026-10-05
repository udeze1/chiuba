import { isValidPrivateKeyHex } from "./deviceProof";

// CBN device binding — key lifecycle, with the platform pieces injected so the
// rules below are testable in plain Node (backend/tests/security/
// device-key-protection.test.ts). deviceKey.ts wires in expo-secure-store and
// expo-crypto.
//
// What this guarantees (and what it does not):
//  • Exactly ONE key is ever created per install, even if several callers ask
//    at the same instant (a legacy user's first launch triggers biometric
//    auto-unlock and a PIN entry together — without this they could each
//    generate a different key, bind one, present the other, and be signed out).
//  • A key is never used unless it was confirmed persisted (read back equal).
//    A key that "worked" once but wasn't stored would make the phone look like
//    a different device on the next launch.
//  • A storage READ that fails never triggers regeneration. Only a definite
//    "no key" (null) or a value that is not a valid key does. Regeneration is
//    always the safe direction: a new key is a new device (OTP + 24h cap), it
//    can never grant anything.
//  • It does NOT make the key hardware-resident. The private key is generated
//    and used in JavaScript; the OS secure store protects it at rest only.

export type KeyStorage = {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
};

export type DeviceKeyDeps = {
  storage: KeyStorage;
  randomBytes: (length: number) => Uint8Array;
  // Called when a stored value exists but is not a usable key (and is replaced).
  onInvalidStoredKey?: () => void;
};

const MAX_GENERATION_ATTEMPTS = 5;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createDeviceKeyManager(deps: DeviceKeyDeps) {
  let creating: Promise<string> | null = null;

  async function createAndPersist(): Promise<string> {
    // Another caller may have finished creating while we waited our turn.
    const raced = await deps.storage.get();
    if (raced !== null && isValidPrivateKeyHex(raced)) return raced;

    let candidate: string | null = null;
    for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
      const hex = toHex(deps.randomBytes(32));
      if (isValidPrivateKeyHex(hex)) { candidate = hex; break; }
    }
    if (candidate === null) throw new Error("Could not create a device key");

    await deps.storage.set(candidate);
    const stored = await deps.storage.get();
    if (stored !== candidate) throw new Error("Device key could not be saved securely");
    return candidate;
  }

  // Throws if storage cannot be read or written — callers must treat that as
  // "can't prove which device this is right now", never as "make a new one".
  async function getOrCreate(): Promise<string> {
    const existing = await deps.storage.get();
    if (existing !== null) {
      if (isValidPrivateKeyHex(existing)) return existing;
      deps.onInvalidStoredKey?.();
    }
    if (!creating) {
      creating = createAndPersist().finally(() => { creating = null; });
    }
    return creating;
  }

  // For signing requests: returns the key if one exists, null if there is none.
  // NEVER creates one — a freshly generated key can't be the registered device
  // key, so signing with it would only produce a refusal. Throws if storage
  // can't be read (same rule as getOrCreate).
  async function getExisting(): Promise<string | null> {
    const existing = await deps.storage.get();
    return existing !== null && isValidPrivateKeyHex(existing) ? existing : null;
  }

  return { getOrCreate, getExisting };
}
