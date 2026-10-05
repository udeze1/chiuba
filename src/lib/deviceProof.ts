import { p256 } from "@noble/curves/p256";
import { bytesToHex, hexToBytes } from "@noble/curves/abstract/utils";

// CBN device binding — the pure, platform-free half of the device credential.
// No React Native / Expo imports on purpose: backend/tests run this exact code
// against the server's verifier (backend/src/lib/deviceBinding.ts), so the
// signing format can never drift from what the server accepts.
//
// The device identity is a P-256 key pair generated on the phone. The private
// key stays in the phone's secure storage (see deviceKey.ts); only the public
// key and a signature over a server challenge ever leave it. No IMEI, MAC
// address or any hardware identifier is read or sent.

export type DeviceProofBody = {
  publicKey: string;   // uncompressed P-256 point, 130 hex chars
  challenge: string;
  signature: string;   // r||s, 128 hex chars
  deviceType?: "ios" | "android";
  osVersion?: string;
};

export function isValidPrivateKeyHex(hex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  return p256.utils.isValidPrivateKey(hexToBytes(hex));
}

export function publicKeyHexFromPrivate(privateKeyHex: string): string {
  return bytesToHex(p256.getPublicKey(hexToBytes(privateKeyHex), false));
}

// Must match backend deviceProofMessage() byte for byte. `context` pins a
// proof to one use: "otp:<phone>", "login:<identifier>" or "bind:<userId>".
export function proofMessage(challenge: string, publicKeyHex: string, context: string): string {
  return `chiuba-device-v1|${challenge}|${publicKeyHex.toLowerCase()}|${context}`;
}

export function signDeviceProof(
  privateKeyHex: string,
  challenge: string,
  context: string,
  extras: { deviceType?: "ios" | "android"; osVersion?: string } = {},
): DeviceProofBody {
  const publicKey = publicKeyHexFromPrivate(privateKeyHex);
  const message = new TextEncoder().encode(proofMessage(challenge, publicKey, context));
  const signature = bytesToHex(p256.sign(message, hexToBytes(privateKeyHex), { prehash: true }).toCompactRawBytes());
  return { publicKey, challenge, signature, ...extras };
}

// ── Per-request signing ──────────────────────────────────────────────────────
// For a bound device, every money-movement request carries a signature over
//   chiuba-req-v1 | METHOD | path+query | SHA-256(exact body) | challenge
// made with this device's key (X-Device-Challenge / X-Device-Signature
// headers). Must match backend deviceRequestSigning.ts byte for byte. The body
// hash is computed by the caller (expo-crypto on the phone, node:crypto in
// tests) so this module stays free of platform imports.
export function requestSigningMessage(parts: { method: string; path: string; bodySha256Hex: string; challenge: string }): string {
  return `chiuba-req-v1|${parts.method.toUpperCase()}|${parts.path}|${parts.bodySha256Hex.toLowerCase()}|${parts.challenge}`;
}

export function signRequest(
  privateKeyHex: string,
  parts: { method: string; path: string; bodySha256Hex: string; challenge: string },
): string {
  const message = new TextEncoder().encode(requestSigningMessage(parts));
  return bytesToHex(p256.sign(message, hexToBytes(privateKeyHex), { prehash: true }).toCompactRawBytes());
}
