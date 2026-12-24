// ── Biometric-gated signing key (the ONLY acceptable proof of a biometric payment approval) ─────────────────────────────────────────────────────────────
// The server accepts a biometric approval only as a signature, made by a key that lives in the phone's secure hardware and is released only after a successful Face ID / fingerprint, over the
// server's challenge for ONE payment. A visual "Face ID succeeded" result is never sent or trusted.
//
// WHAT THIS PROJECT CAN DO TODAY (verified against the installed packages, see docs/launch/TWO_PIN_TRANSACTION_AUTH_LEDGER.md):
//   * expo-local-authentication only reports "the user passed the prompt": it cannot sign anything.
//   * expo-secure-store can keep a secret behind biometrics (requireAuthentication), but it has no signing operation, its iOS behaviour allows the phone passcode, it is not supported in Expo Go,
//     and any secret it releases would then be used in JavaScript memory. That is a weaker design than the requirement, so it is NOT used as a substitute.
//   * expo-crypto has no key-pair or signing API.
// So a real signer needs a NATIVE module (iOS Keychain/Secure Enclave key with biometry access control; Android Keystore key with user authentication required, used through a BiometricPrompt
// crypto object) in a development build. No such module is installed, so NO SIGNER IS REGISTERED: the app offers the Transaction PIN only and never shows the biometric offer. When a signer is
// installed it registers itself here, and the offer, registration and per-payment approval switch on without any other change (the server side is already in place).
export type BiometricPlatform = "ios" | "android";

export interface BiometricSigner {
  /** Does this phone have an enrolled biometric AND hardware key support? */
  isSupported(): Promise<boolean>;
  /** Create (or replace) the biometric-gated P-256 key pair. Returns the public key as base64 SubjectPublicKeyInfo. The private key never leaves the secure hardware. */
  createKey(): Promise<{ publicKey: string; platform: BiometricPlatform }>;
  /** Show the OS biometric prompt (NO passcode fallback) and sign `message` with ECDSA P-256 / SHA-256. Resolves with the DER signature (base64), or null if the customer cancelled or it failed. */
  sign(message: string, promptMessage: string): Promise<string | null>;
  /** Remove the key (biometric preference switched off, or enrolment changed). */
  deleteKey(): Promise<void>;
}

let signer: BiometricSigner | null = null;
export const registerBiometricSigner = (s: BiometricSigner | null): void => { signer = s; };
export const getBiometricSigner = (): BiometricSigner | null => signer;
export async function biometricApprovalSupported(): Promise<boolean> { try { return !!signer && (await signer.isSupported()); } catch { return false; } }
