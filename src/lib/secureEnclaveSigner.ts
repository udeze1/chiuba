// The real biometric signer: expo-secure-enclave 0.2.0 (exact pin; source of the published tarball read and audited line by line for this project, see
// docs/launch/TWO_PIN_TRANSACTION_AUTH_LEDGER.md). It does exactly what the server's proof needs and nothing else:
//   iOS     a P-256 key created INSIDE the Secure Enclave with access control [.privateKeyUsage, .biometryCurrentSet]: signing needs a live Face ID / Touch ID match, there is no passcode
//           fallback for this key, and iOS destroys the key if the enrolled face/fingerprint set changes.
//   Android a P-256 key in the Keystore (StrongBox where present) with user authentication required, BIOMETRIC_STRONG only (no device credential), invalidated on new biometric
//           enrolment, used through BiometricPrompt with a CryptoObject (the signature object is unlocked only by the biometric).
// sign() returns an ECDSA P-256 / SHA-256 DER signature, which the backend verifies against the registered public key (backend/src/lib/transactionAuth.ts).
// The package returns the public key as a raw X9.63 point (0x04|X|Y); the backend stores SubjectPublicKeyInfo, so the point is wrapped in the fixed P-256 SPKI header here.
// NOT part of Expo Go: it needs a development build. In Expo Go / an old build isolation is automatic: isAvailable() resolves false and the app keeps using the Transaction PIN.
import { Platform } from "react-native";
import { isAvailable, getOrCreatePublicKey, sign, deleteKey, SecureEnclaveError } from "expo-secure-enclave";
import { registerBiometricSigner, type BiometricSigner } from "./biometricSigner";
import { pointToSpkiBase64 } from "./p256Spki";

const ALIAS = "chiuba-transaction-approval-v1";
export const secureEnclaveSigner: BiometricSigner = {
  async isSupported() { try { return await isAvailable(); } catch { return false; } },
  async createKey() {
    await deleteKey(ALIAS).catch(() => undefined);                    // always a fresh key: a replaced key means a new registration on the server
    const point = await getOrCreatePublicKey(ALIAS);
    return { publicKey: pointToSpkiBase64(point), platform: Platform.OS === "ios" ? "ios" : "android" };
  },
  async sign(message: string, _promptMessage: string) {
    try { return await sign(message, ALIAS); }
    catch (e) {
      // The key can never sign again (biometrics changed): remove it so the offer can be shown again; the server-side key is replaced when the customer sets biometrics up again.
      if (e instanceof SecureEnclaveError && e.reason === "key_invalidated") await deleteKey(ALIAS).catch(() => undefined);
      return null;                                                    // cancelled / not recognised / unavailable -> the caller falls back to the Transaction PIN
    }
  },
  async deleteKey() { await deleteKey(ALIAS); },
};

export function registerSecureEnclaveSigner(): void { registerBiometricSigner(secureEnclaveSigner); }
