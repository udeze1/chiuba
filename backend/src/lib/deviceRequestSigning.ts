import crypto from "crypto";
import { publicKeyObjectFromHex } from "./deviceBinding";

// ── Per-request device signing ────────────────────────────────────────────────
// A bearer token alone must not be able to move money. For a user with a bound
// device, every money-movement request must also carry a signature made with
// that device's private key over:
//
//   chiuba-req-v1 | METHOD | request path+query | SHA-256(exact body bytes) | challenge
//
// The challenge is server-issued (GET /auth/device/challenge), HMAC-
// authenticated and short-lived, and its nonce is single-use
// (consumeChallengeNonce), so a captured request can't be replayed, and no
// client clock is involved. Binding the method, path and body hash means a
// signature can't be reused for a different request or have its amount edited.
//
// Headers: X-Device-Challenge, X-Device-Signature (r||s, 128 hex chars).

export const DEVICE_CHALLENGE_HEADER = "x-device-challenge";
export const DEVICE_SIGNATURE_HEADER = "x-device-signature";

const SIGNATURE_REGEX = /^[0-9a-f]{128}$/i;

export function requestSigningMessage(parts: { method: string; path: string; bodySha256Hex: string; challenge: string }): string {
  return `chiuba-req-v1|${parts.method.toUpperCase()}|${parts.path}|${parts.bodySha256Hex.toLowerCase()}|${parts.challenge}`;
}

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function verifyRequestSignature(params: {
  publicKeyHex: string;
  signatureHex: string;
  method: string;
  path: string;
  rawBody: Buffer | undefined;
  challenge: string;
}): boolean {
  const { publicKeyHex, signatureHex, method, path, rawBody, challenge } = params;
  if (!SIGNATURE_REGEX.test(signatureHex)) return false;
  try {
    const message = requestSigningMessage({ method, path, bodySha256Hex: sha256Hex(rawBody ?? Buffer.alloc(0)), challenge });
    return crypto.verify(
      "sha256",
      Buffer.from(message, "utf8"),
      { key: publicKeyObjectFromHex(publicKeyHex), dsaEncoding: "ieee-p1363" },
      Buffer.from(signatureHex, "hex"),
    );
  } catch {
    return false;
  }
}
