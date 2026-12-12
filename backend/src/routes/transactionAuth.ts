import { Router } from "express";
import { authMiddleware } from "../middleware/auth";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
import { requirePinVerified } from "../middleware/requirePinVerified";
import { getBoundDevice } from "../lib/deviceBinding";
import { sessionIdOf } from "../lib/pinService";
import { consumeAllowance } from "../lib/attemptGuard";
import { invalidateLostNumberRequests } from "../lib/lostNumberInvalidation";
import { checkTransactionPinAgainstLoginPin, reportOverlapCheckFailure } from "../lib/loginPinGuard";
import { emitEvent } from "../lib/events";
import { writeAuditLog } from "../lib/compliance";
import { lockedMessage } from "../lib/attemptGuard";
import { isTransactionPinShape } from "../lib/pinPolicy";
import { isValidIdempotencyKey } from "../lib/strictIdempotencyKey";
import { checkTransactionPin, getTransactionPinRecord, TransactionPinUnavailableError } from "../lib/transactionPin";
import {
  canonicalPayment, paymentHash, newChallenge, signingMessage, beginAuthorisation, markAuthorised, getChallengeRow, getActiveBiometricKey, verifyBiometricSignature,
} from "../lib/transactionAuth";

// ── Authorising ONE payment (/auth/tx-auth/*) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
//   begin   { purpose, details, idempotencyKey } -> a short-lived record bound to THIS customer, session, bound device and a hash of the exact payment, plus a server challenge.
//   confirm { authId, pin }        -> the Transaction PIN is verified (own lockout) and the record becomes 'authorised'
//           { authId, signature }  -> a signature, made by the biometric-gated key registered for this device over (challenge + payment hash), is verified and the record becomes 'authorised'
// A phone's "Face ID succeeded" is never sent or trusted: only a verified signature counts. The money route then consumes the authorisation (middleware/requireTransactionAuthorisation.ts).
const router = Router();
const guards = [authMiddleware, requireBoundDevice, requirePinVerified, requireDeviceSignature];

router.post("/begin", ...guards, async (req, res) => {
  try {
    const userId = req.userId!, sessionId = sessionIdOf(req.headers.authorization);
    const { purpose, details, idempotencyKey } = (req.body ?? {}) as { purpose?: unknown; details?: unknown; idempotencyKey?: unknown };
    const payment = typeof purpose === "string" ? canonicalPayment(purpose, details) : null;
    // Day 15: the shared strict key rule is applied here too (the existing 8-character minimum is kept, so nothing that was refused before is now accepted).
    if (!payment || !isValidIdempotencyKey(idempotencyKey) || idempotencyKey.length < 8) { res.status(400).json({ error: "We couldn't read that payment. Please try again.", code: "TRANSACTION_AUTH_INVALID_REQUEST" }); return; }
    const device = await getBoundDevice(userId);
    if (!sessionId || !device) { res.status(403).json({ error: "This phone isn't set up yet.", code: "DEVICE_NOT_BOUND" }); return; }
    if (!(await getTransactionPinRecord(userId))) { res.status(403).json({ error: "Please create your Transaction PIN to continue.", code: "TRANSACTION_PIN_REQUIRED" }); return; }
    const allowance = await consumeAllowance(`txauth-begin:${userId}`, 60_000, 30);
    if (!allowance.allowed) { res.setHeader("Retry-After", String(allowance.retryAfterSeconds)); res.status(429).json({ error: "Too many attempts. Please wait a moment.", code: "TOO_MANY_REQUESTS" }); return; }
    const hash = paymentHash(payment, { userId, sessionId, deviceId: device.device_id, idempotencyKey });
    const challenge = newChallenge();
    const started = await beginAuthorisation({ userId, sessionId, deviceId: device.device_id, purpose: payment.purpose, hash, idempotencyKey, challenge });
    if (!started) { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "TRANSACTION_AUTH_UNAVAILABLE" }); return; }
    const key = await getActiveBiometricKey(userId, device.device_id);
    // signingMessage: the exact text a biometric-gated key signs (server challenge + the hash of THIS payment). The phone signs it as given; the server re-derives it when verifying.
    res.json({ success: true, authId: started.id, challenge, signingMessage: signingMessage(challenge, hash).toString("utf8"), expiresAt: started.expiresAt, biometricAvailable: !!key });
  } catch (err) {
    if (err instanceof TransactionPinUnavailableError) { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "TRANSACTION_AUTH_UNAVAILABLE" }); return; }
    console.error("[TX_AUTH] begin failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't start that. Please try again.", code: "TRANSACTION_AUTH_ERROR" });
  }
});

router.post("/confirm", ...guards, async (req, res) => {
  try {
    const userId = req.userId!, sessionId = sessionIdOf(req.headers.authorization);
    const { authId, pin, signature } = (req.body ?? {}) as { authId?: unknown; pin?: unknown; signature?: unknown };
    const device = await getBoundDevice(userId);
    if (typeof authId !== "string" || !sessionId || !device || (pin === undefined) === (signature === undefined)) { res.status(400).json({ error: "We couldn't read that. Please try again.", code: "TRANSACTION_AUTH_INVALID_REQUEST" }); return; }
    const row = await getChallengeRow(authId, userId);
    if (!row || row.device_id !== device.device_id || row.status !== "challenge") { res.status(409).json({ error: "That payment confirmation has expired. Please try again.", code: "TRANSACTION_AUTH_NOT_PENDING" }); return; }

    let method: "pin" | "biometric"; let txPinVersion: number | null = null;
    if (pin !== undefined) {
      if (!isTransactionPinShape(pin)) { res.status(400).json({ error: "Your Transaction PIN must be 4 digits.", code: "TX_PIN_FORMAT" }); return; }
      const out = await checkTransactionPin(userId, pin);
      if (out.kind === "not_enrolled") { res.status(403).json({ error: "Please create your Transaction PIN to continue.", code: "TRANSACTION_PIN_REQUIRED" }); return; }
      if (out.kind === "unavailable") { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "TRANSACTION_AUTH_UNAVAILABLE" }); return; }
      if (out.kind === "locked" || (out.kind === "wrong" && out.justLocked)) {
        if (out.kind === "wrong") {
          emitEvent({ eventType: "transaction_pin_locked", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] transaction_pin_locked failed:", (e as Error).message));
          writeAuditLog({ action: "transaction_pin_locked", userId, entityId: userId, entityType: "user", metadata: { retryAfterSeconds: out.lock.retryAfterSeconds } }).catch(() => undefined);
        }
        res.setHeader("Retry-After", String(out.lock.retryAfterSeconds)); res.status(429).json({ error: lockedMessage(out.lock), code: "TX_PIN_LOCKED", retryAfterSeconds: out.lock.retryAfterSeconds }); return;
      }
      if (out.kind === "wrong") { res.status(401).json({ error: "That Transaction PIN isn't right.", code: "TX_PIN_INCORRECT" }); return; }
      // FG-39: "the Transaction PIN is not part of the Login PIN" is applied HERE, only to someone who has just entered the correct Transaction PIN, so the answer tells them nothing new about it.
      // It can only be judged while this session holds the keyed record of its Login PIN (lib/loginPinGuard.ts). FG-39 (9 December 2026): when it CANNOT be judged the payment is refused, never allowed:
      // no record -> ask for the Login PIN again (the app opens its normal PIN check); lookup failure or missing server key -> refuse as unavailable and record it. Nothing about the overlap is revealed.
      const overlap = await checkTransactionPinAgainstLoginPin(sessionId, userId, pin, { ignoreExpiry: true });
      if (overlap === "no_guard") { res.status(403).json({ error: "For your security, please enter your Login PIN to continue.", code: "PIN_VERIFICATION_REQUIRED" }); return; }
      if (overlap === "lookup_failed" || overlap === "key_missing") { reportOverlapCheckFailure(overlap, userId); res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "TRANSACTION_AUTH_UNAVAILABLE" }); return; }
      if (overlap === "conflict") {
        res.status(403).json({ error: "For your security, choose a new Transaction PIN before paying. It must not be part of your Login PIN (Settings, Change Transaction PIN).", code: "TX_PIN_UPDATE_REQUIRED" }); return;
      }
      method = "pin"; txPinVersion = out.record.pin_version;
    } else {
      const allowance = await consumeAllowance(`txauth-sig:${userId}`, 60_000, 30);
      if (!allowance.allowed) { res.status(429).json({ error: "Too many attempts. Please use your Transaction PIN.", code: "TOO_MANY_REQUESTS" }); return; }
      const key = await getActiveBiometricKey(userId, device.device_id);
      if (!key || typeof signature !== "string") { res.status(409).json({ error: "Fingerprint or Face ID isn't set up on this phone. Please use your Transaction PIN.", code: "BIOMETRIC_NOT_REGISTERED" }); return; }
      if (!verifyBiometricSignature(key.public_key, signingMessage(row.challenge, row.payload_hash), signature)) { res.status(401).json({ error: "We couldn't confirm that. Please use your Transaction PIN.", code: "BIOMETRIC_SIGNATURE_INVALID" }); return; }
      await invalidateLostNumberRequests(userId);             // a fingerprint or Face ID confirmation is use of the old access too
      method = "biometric";
    }
    const marked = await markAuthorised({ authId, userId, sessionId, deviceId: device.device_id, method, txPinVersion });
    if (marked !== "authorised") { res.status(409).json({ error: "That payment confirmation has expired. Please try again.", code: "TRANSACTION_AUTH_NOT_PENDING", reason: marked }); return; }
    res.json({ success: true, authId, method });
  } catch (err) {
    console.error("[TX_AUTH] confirm failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't confirm that. Please try again.", code: "TRANSACTION_AUTH_ERROR" });
  }
});

export default router;
