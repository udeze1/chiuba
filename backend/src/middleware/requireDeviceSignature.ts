import type { Request, Response, NextFunction } from "express";
import { getBoundDevice, hasEverBoundDevice, isChallengeValid, consumeChallengeNonce } from "../lib/deviceBinding";
import {
  DEVICE_CHALLENGE_HEADER, DEVICE_SIGNATURE_HEADER, verifyRequestSignature,
} from "../lib/deviceRequestSigning";

// CBN device binding, per-request proof of possession. Chained AFTER
// authMiddleware and requireBoundDevice on every money-movement route. For a
// user with a bound device, the request must be signed by that device's key
// (see deviceRequestSigning.ts) — a stolen bearer token alone is not enough.
//
// Order is deliberate: verify the signature FIRST, then consume the nonce, so a
// request that fails verification never burns a challenge, and a valid request
// can be used exactly once (the nonce's primary key is the atomic referee for
// concurrent duplicates). Every failure and every lookup error blocks (fails
// closed). Users who have never been bound have no key to prove and pass
// through unchanged, exactly like requireBoundDevice (a previously-bound account with no bound device does not).
//
// Needs req.rawBody (stashed by index.ts's express.json `verify` hook) so the
// signature covers the exact bytes the client sent.
export async function requireDeviceSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const bound = await getBoundDevice(req.userId);
    if (!bound) {
      // Same rule as requireBoundDevice: only a never-bound account passes. A
      // previously-bound account with no bound device has no key to prove, and
      // must not be waved through (defence in depth; requireBoundDevice runs first).
      if (await hasEverBoundDevice(req.userId)) {
        res.status(403).json({
          error: "This device isn't verified for your account. Please sign in again on this device to continue.",
          code: "DEVICE_NOT_VERIFIED",
        });
        return;
      }
      next();
      return;
    }

    const challenge = req.header(DEVICE_CHALLENGE_HEADER);
    const signature = req.header(DEVICE_SIGNATURE_HEADER);
    if (!challenge || !signature) {
      res.status(403).json({
        error: "This action needs to be confirmed from your registered phone. Please update the app and try again.",
        code: "DEVICE_SIGNATURE_REQUIRED",
      });
      return;
    }

    if (!isChallengeValid(challenge)) {
      res.status(403).json({ error: "That confirmation expired. Please try again.", code: "DEVICE_SIGNATURE_EXPIRED" });
      return;
    }

    const valid = verifyRequestSignature({
      publicKeyHex: bound.public_key,
      signatureHex: signature,
      method: req.method,
      path: req.originalUrl,
      rawBody: (req as Request & { rawBody?: Buffer }).rawBody,
      challenge,
    });
    if (!valid) {
      res.status(403).json({ error: "We couldn't confirm this request came from your registered phone.", code: "DEVICE_SIGNATURE_INVALID" });
      return;
    }

    const nonce = await consumeChallengeNonce(challenge, req.userId, "request");
    if (nonce === "replayed") {
      res.status(403).json({ error: "This request was already used. Please try again.", code: "DEVICE_SIGNATURE_REPLAY" });
      return;
    }

    next();
  } catch (err) {
    console.error("[DEVICE_BINDING] request-signature check failed — blocking:", (err as Error).message);
    res.status(503).json({ error: "We couldn't verify your device right now. Please try again in a moment." });
  }
}
