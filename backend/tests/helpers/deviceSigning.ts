import crypto from "crypto";
import { issueDeviceChallenge } from "../../src/lib/deviceBinding";
// The REAL client signer — requests are signed with exactly what a phone produces.
import { signRequest } from "../../../src/lib/deviceProof";

// Builds the X-Device-Challenge / X-Device-Signature headers for a request
// the way the app does (src/lib/deviceKey.ts signRequestHeaders): fresh
// server challenge, SHA-256 of the exact body bytes, signature over
// method | path+query | body hash | challenge.
export function signedHeaders(
  privateKeyHex: string,
  method: string,
  path: string,
  bodyText: string,
  overrides: { challenge?: string } = {},
): Record<string, string> {
  const challenge = overrides.challenge ?? issueDeviceChallenge().challenge;
  const bodySha256Hex = crypto.createHash("sha256").update(bodyText, "utf8").digest("hex");
  const signature = signRequest(privateKeyHex, { method, path, bodySha256Hex, challenge });
  return { "X-Device-Challenge": challenge, "X-Device-Signature": signature };
}
