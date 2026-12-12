import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
import { authMiddleware } from "../middleware/auth";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
import { requirePinVerified } from "../middleware/requirePinVerified";
import { requireRecentPin } from "../middleware/requireRecentPin";
import { emitEvent } from "../lib/events";
import { writeAuditLog } from "../lib/compliance";
import { getBoundDevice } from "../lib/deviceBinding";
import { loadPeppers } from "../lib/pinVerifier";
import { isLoginPinShape, isTransactionPinShape, isAcceptableNewTransactionPin, weakPinReason, transactionPinConflictsWithLoginPin } from "../lib/pinPolicy";
import { sessionIdOf, sessionPinState, checkAccountPin } from "../lib/pinService";
import { deviceEstablishedBySession, openRecoveryCase, findApprovedCase, completeRecoveryCase, reopenCompletedCase } from "../lib/accountRecovery";
import { pinResetSafeguard } from "../lib/recoveryPolicy";
import {
  checkTransactionPin, createTransactionPin, replaceTransactionPin, getTransactionPinRecord, currentTransactionLock, TransactionPinUnavailableError, type TxCheckOutcome,
} from "../lib/transactionPin";
import { invalidateTransactionAuthorisations, getActiveBiometricKey, registerBiometricKey, revokeBiometricKeys, isP256PublicKey, verifyBiometricSignature } from "../lib/transactionAuth";
import { lockedMessage, consumeAllowance } from "../lib/attemptGuard";
import { checkTransactionPinAgainstLoginPin, clearLoginPinGuard } from "../lib/loginPinGuard";

// ── Transaction PIN (/auth/tx-pin/*) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// A SEPARATE 4-digit credential that authorises payments. Every route needs a signed-in session whose LOGIN PIN was proven (requirePinVerified), the bound device and, for changes, its
// signature. The Transaction PIN is created at the customer's first payment, never at onboarding, and is never copied from or derived from the Login PIN: creation and reset require the
// customer to type their Login PIN again (for a change or a reset; NOT for the first creation, see /create).
// A Login PIN reset never touches this credential and a Transaction PIN reset never touches the Login PIN. Neither is ever logged or returned.
const router = Router();
const baseGuards = [authMiddleware, requireBoundDevice, requirePinVerified];
const signedGuards = [...baseGuards, requireDeviceSignature];

const UNAVAILABLE = { error: "This isn't available right now. Please try again shortly.", code: "TX_PIN_UNAVAILABLE" };
const TX_FORMAT = { error: "Your Transaction PIN must be 4 digits.", code: "TX_PIN_FORMAT" };
const LOGIN_FORMAT = { error: "Please enter your Login PIN.", code: "PIN_FORMAT" };
const MIGRATION = { error: "This isn't available right now. Please try again shortly.", code: "TX_PIN_UNAVAILABLE" };

async function boundDeviceId(userId: string): Promise<string | null> { return (await getBoundDevice(userId))?.device_id ?? null; }

/** Same shape of answers as the Login PIN, with its own codes. Returns the record when the PIN was right. */
function answerTxCheck(res: Response, out: TxCheckOutcome, userId: string, req: Request): boolean {
  if (out.kind === "ok") return true;
  if (out.kind === "unavailable") { res.status(503).json(UNAVAILABLE); return false; }
  if (out.kind === "not_enrolled") { res.status(409).json({ error: "Please create your Transaction PIN first.", code: "TX_PIN_NOT_SET" }); return false; }
  const lock = out.kind === "locked" ? out.lock : out.lock;
  if (out.kind === "wrong" && !out.justLocked) { res.status(401).json({ error: "That Transaction PIN isn't right.", code: "TX_PIN_INCORRECT" }); return false; }
  if (out.kind === "wrong" && out.justLocked) {
    emitEvent({ eventType: "transaction_pin_locked", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] transaction_pin_locked failed:", (e as Error).message));
    writeAuditLog({ action: "transaction_pin_locked", userId, entityId: userId, entityType: "user", metadata: { retryAfterSeconds: lock.retryAfterSeconds, ip: req.ip ?? null } }).catch(() => undefined);
  }
  res.setHeader("Retry-After", String(lock.retryAfterSeconds));
  res.status(429).json({ error: lockedMessage(lock), code: "TX_PIN_LOCKED", retryAfterSeconds: lock.retryAfterSeconds });
  return false;
}

/** Re-prove the Login PIN (counts against the LOGIN lockout, exactly like any Login PIN attempt). */
async function proveLoginPin(req: Request, res: Response, userId: string, loginPin: unknown): Promise<boolean> {
  if (!isLoginPinShape(loginPin)) { res.status(400).json(LOGIN_FORMAT); return false; }
  const out = await checkAccountPin(userId, loginPin);
  if (out.kind === "ok") return true;
  if (out.kind === "unavailable") res.status(503).json(UNAVAILABLE);
  else if (out.kind === "not_enrolled") res.status(409).json({ error: "Please set up your Login PIN first.", code: "PIN_ENROLMENT_REQUIRED" });
  else if (out.kind === "locked" || (out.kind === "wrong" && out.justLocked)) { res.setHeader("Retry-After", String(out.lock.retryAfterSeconds)); res.status(429).json({ error: lockedMessage(out.lock), code: "PIN_LOCKED", retryAfterSeconds: out.lock.retryAfterSeconds }); }
  else res.status(401).json({ error: "That Login PIN isn't right.", code: "PIN_INCORRECT" });
  return false;
}

const WEAK_MESSAGE = (pin: string) => ({ error: `Choose a PIN that is harder to guess (${weakPinReason(pin) ?? "too simple"}).`, code: "TX_PIN_WEAK" });
const SAME_AS_LOGIN = { error: "Your Transaction PIN must be different from your Login PIN.", code: "TX_PIN_SAME_AS_LOGIN" };
function mapError(res: Response, err: unknown, what: string) {
  if (err instanceof TransactionPinUnavailableError) { res.status(503).json(MIGRATION); return; }
  console.error(`[TX_PIN] ${what} failed:`, err instanceof Error ? err.message : err);
  res.status(500).json({ error: "We couldn't do that just now. Please try again.", code: "TX_PIN_ERROR" });
}

// GET /auth/tx-pin/status
router.get("/status", ...baseGuards, async (req, res) => {
  try {
    const userId = req.userId!;
    const rec = await getTransactionPinRecord(userId);
    const lock = await currentTransactionLock(userId);
    const device = await boundDeviceId(userId);
    const key = device ? await getActiveBiometricKey(userId, device) : null;
    res.json({ success: true, enrolled: !!rec, biometricRegistered: !!key, locked: lock.locked, retryAfterSeconds: lock.retryAfterSeconds });
  } catch (err) { mapError(res, err, "status"); }
});

// POST /auth/tx-pin/create  { pin }  — the ONE-TIME setup, triggered by the customer's first eligible payment, inside the authenticated session. Founder decision (final): the customer is NOT asked for the
// Login PIN again here; the signed-in session, the bound device, the device signature and the Login-PIN proof for this session (requirePinVerified) are what protect it. The rule that the new PIN may not equal
// or sit inside the Login PIN is enforced without the Login PIN being retyped: see lib/loginPinGuard.ts. Refuses a weak PIN; never overwrites an existing Transaction PIN (changing one is /change, which needs
// the Login PIN).
router.post("/create", ...signedGuards, requireRecentPin, async (req, res) => {
  try {
    const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
    const { pin } = (req.body ?? {}) as { pin?: unknown };
    if (!isTransactionPinShape(pin)) { res.status(400).json(TX_FORMAT); return; }
    if (!isAcceptableNewTransactionPin(pin)) { res.status(400).json(WEAK_MESSAGE(pin)); return; }
    if (!loadPeppers()) { res.status(503).json(UNAVAILABLE); return; }
    if (await getTransactionPinRecord(userId)) { res.status(409).json({ error: "You already have a Transaction PIN.", code: "TX_PIN_ALREADY_SET" }); return; }
    const allowance = await consumeAllowance(`txpin-create:${userId}`, 10 * 60_000, 15);
    if (!allowance.allowed) { res.setHeader("Retry-After", String(allowance.retryAfterSeconds)); res.status(429).json({ error: "Too many attempts. Please wait a moment.", code: "TOO_MANY_REQUESTS" }); return; }
    const verdict = await checkTransactionPinAgainstLoginPin(sid, userId, pin);
    if (verdict === "lookup_failed" || verdict === "key_missing") { res.status(503).json(UNAVAILABLE); return; }
    if (verdict === "no_guard") { res.status(403).json({ error: "For your security, please enter your Login PIN to continue.", code: "PIN_VERIFICATION_REQUIRED" }); return; }
    if (verdict === "conflict") { res.status(400).json(SAME_AS_LOGIN); return; }
    const version = await createTransactionPin(userId, pin);
    if (version === null) { res.status(409).json({ error: "You already have a Transaction PIN.", code: "TX_PIN_ALREADY_SET" }); return; }
    await clearLoginPinGuard(sid, userId);
    writeAuditLog({ action: "transaction_pin_created", userId, entityId: userId, entityType: "user", metadata: { pinVersion: version, ip: req.ip ?? null } }).catch(() => undefined);
    emitEvent({ eventType: "transaction_pin_created", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] transaction_pin_created failed:", (e as Error).message));
    res.json({ success: true, pinVersion: version });
  } catch (err) { mapError(res, err, "create"); }
});

// POST /auth/tx-pin/change  { currentPin, newPin, loginPin }
router.post("/change", ...signedGuards, async (req, res) => {
  try {
    const userId = req.userId!;
    const { currentPin, newPin, loginPin } = (req.body ?? {}) as { currentPin?: unknown; newPin?: unknown; loginPin?: unknown };
    if (!isTransactionPinShape(currentPin) || !isTransactionPinShape(newPin)) { res.status(400).json(TX_FORMAT); return; }
    if (currentPin === newPin) { res.status(400).json({ error: "Choose a different PIN from your current one.", code: "TX_PIN_UNCHANGED" }); return; }
    if (!isAcceptableNewTransactionPin(newPin)) { res.status(400).json(WEAK_MESSAGE(newPin)); return; }
    const out = await checkTransactionPin(userId, currentPin);
    if (!answerTxCheck(res, out, userId, req) || out.kind !== "ok") return;
    if (!(await proveLoginPin(req, res, userId, loginPin))) return;
    if (transactionPinConflictsWithLoginPin(newPin, loginPin as string)) { res.status(400).json(SAME_AS_LOGIN); return; }
    const version = await replaceTransactionPin(userId, newPin, out.record.pin_version);
    await invalidateTransactionAuthorisations(userId);
    writeAuditLog({ action: "transaction_pin_changed", userId, entityId: userId, entityType: "user", metadata: { pinVersion: version, ip: req.ip ?? null } }).catch(() => undefined);
    emitEvent({ eventType: "transaction_pin_changed", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] transaction_pin_changed failed:", (e as Error).message));
    res.json({ success: true, pinVersion: version });
  } catch (err) { mapError(res, err, "change"); }
});

// POST /auth/tx-pin/reset  { loginPin, newPin }  — FORGOTTEN Transaction PIN. Needs a signed-in session whose Login PIN was proven, the Login PIN typed again, a phone code accepted on THIS
// session in the last 10 minutes, and the bound device. If the bound device was created by this same phone code the request is NOT granted on the spot: it becomes a recovery case that an
// authorised person must approve (202 RECOVERY_PENDING), exactly like a forgotten Login PIN. A reset removes every biometric key (they must be set up again) and voids unused authorisations.
router.post("/reset", ...signedGuards, async (req, res) => {
  try {
    const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
    const { loginPin, newPin } = (req.body ?? {}) as { loginPin?: unknown; newPin?: unknown };
    if (!isTransactionPinShape(newPin)) { res.status(400).json(TX_FORMAT); return; }
    if (!isAcceptableNewTransactionPin(newPin)) { res.status(400).json(WEAK_MESSAGE(newPin)); return; }
    if (!loadPeppers()) { res.status(503).json(UNAVAILABLE); return; }
    const state = await sessionPinState(userId, sid);
    if (!state.otpFresh) { res.status(403).json({ error: "For your security, please confirm your phone number with a code first.", code: "FRESH_OTP_REQUIRED" }); return; }
    const current = await getTransactionPinRecord(userId);
    if (!current) { res.status(409).json({ error: "You don't have a Transaction PIN yet.", code: "TX_PIN_NOT_SET" }); return; }
    if (!(await proveLoginPin(req, res, userId, loginPin))) return;
    if (transactionPinConflictsWithLoginPin(newPin, loginPin as string)) { res.status(400).json(SAME_AS_LOGIN); return; }

    const dev = await deviceEstablishedBySession(userId, sid);
    let caseId: string | null = null;
    if (pinResetSafeguard.reviewOnly || dev.established) {
      const approved = await findApprovedCase(userId, "forgot_transaction_pin");
      if (!approved) {
        const opened = await openRecoveryCase({ userId, kind: "forgot_transaction_pin", sessionId: sid, deviceId: dev.deviceId, established: dev.established });
        if (opened.outcome === "recently_rejected") { res.status(403).json({ error: "We couldn't approve your request. Please contact Chiuba support.", code: "RECOVERY_REJECTED" }); return; }
        if (opened.outcome === "error") { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "RECOVERY_UNAVAILABLE" }); return; }
        res.status(202).json({ success: false, code: "RECOVERY_PENDING", status: opened.status, caseId: opened.caseId,
          message: "For your security, a forgotten Transaction PIN can't be reset in the app yet. Nothing has changed and your money is safe. Please contact Chiuba support." });
        return;
      }
      const consumed = await completeRecoveryCase(approved.id, userId, dev.deviceId);
      if (consumed !== "completed" && consumed !== "already_completed") { res.status(403).json({ error: "This approval can't be used. Please start again or contact Chiuba support.", code: "RECOVERY_NOT_USABLE", reason: consumed }); return; }
      caseId = approved.id;
    }
    let version: number;
    try { version = await replaceTransactionPin(userId, newPin, current.pin_version); }
    catch (e) { if (caseId) await reopenCompletedCase(caseId); throw e; }
    await revokeBiometricKeys(userId, { reason: "transaction_pin_reset" });
    await invalidateTransactionAuthorisations(userId);
    writeAuditLog({ action: "transaction_pin_reset", userId, entityId: userId, entityType: "user", metadata: { pinVersion: version, ip: req.ip ?? null, recoveryCaseId: caseId } }).catch(() => undefined);
    emitEvent({ eventType: "transaction_pin_reset", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] transaction_pin_reset failed:", (e as Error).message));
    res.json({ success: true, pinVersion: version });
  } catch (err) { mapError(res, err, "reset"); }
});

// ── biometric authorisation (public key of a biometric-gated key held in the phone's secure hardware) ──────────────────────────────────────────────────────
// Registration is a two-step proof: (1) the server hands out a short-lived challenge bound to this user and device; (2) the phone sends its PUBLIC key and a signature over that challenge made
// with the matching private key, plus the Transaction PIN. So the server only ever stores a key the phone has just shown it controls, and only a customer who knows the PIN can enable it.
const ENROL_TTL_MS = 120_000;
function enrolToken(userId: string, deviceId: string, exp: number, nonce: string): string | null {
  const peppers = loadPeppers(); if (!peppers) return null;
  return crypto.createHmac("sha256", peppers.secrets.get(peppers.current)!).update(`tx-biometric-enrol:${userId}:${deviceId}:${exp}:${nonce}`).digest("base64url");
}
const enrolMessage = (token: string) => Buffer.from(`chiuba-tx-enrol-v1.${token}`, "utf8");

router.post("/biometric/challenge", ...baseGuards, async (req, res) => {
  const userId = req.userId!; const deviceId = await boundDeviceId(userId);
  if (!deviceId) { res.status(403).json({ error: "This phone isn't set up yet.", code: "DEVICE_NOT_BOUND" }); return; }
  const exp = Date.now() + ENROL_TTL_MS, nonce = crypto.randomBytes(16).toString("base64url"), mac = enrolToken(userId, deviceId, exp, nonce);
  if (!mac) { res.status(503).json(UNAVAILABLE); return; }
  res.json({ success: true, challenge: `${exp}.${nonce}.${mac}`, expiresAt: new Date(exp).toISOString() });
});

router.post("/biometric/enable", ...signedGuards, requireRecentPin, async (req, res) => {
  try {
    const userId = req.userId!; const deviceId = await boundDeviceId(userId);
    const { publicKey, platform, challenge, signature, pin } = (req.body ?? {}) as { publicKey?: unknown; platform?: unknown; challenge?: unknown; signature?: unknown; pin?: unknown };
    if (!deviceId) { res.status(403).json({ error: "This phone isn't set up yet.", code: "DEVICE_NOT_BOUND" }); return; }
    if (typeof publicKey !== "string" || !isP256PublicKey(publicKey) || (platform !== "ios" && platform !== "android") || typeof challenge !== "string" || typeof signature !== "string" || !isTransactionPinShape(pin)) {
      res.status(400).json({ error: "We couldn't set that up. Please try again.", code: "BIOMETRIC_REQUEST_INVALID" }); return;
    }
    const [exp, nonce, mac] = challenge.split(".");
    const expected = enrolToken(userId, deviceId, Number(exp), nonce ?? "");
    if (!expected || !mac || mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected)) || !(Number(exp) > Date.now())) { res.status(400).json({ error: "That took too long. Please try again.", code: "BIOMETRIC_CHALLENGE_EXPIRED" }); return; }
    if (!verifyBiometricSignature(publicKey, enrolMessage(challenge), signature)) { res.status(400).json({ error: "We couldn't verify that this phone holds the key. Please try again.", code: "BIOMETRIC_PROOF_INVALID" }); return; }
    const out = await checkTransactionPin(userId, pin);
    if (!answerTxCheck(res, out, userId, req)) return;
    if (!(await registerBiometricKey(userId, deviceId, publicKey, platform))) { res.status(500).json({ error: "We couldn't set that up. Please try again.", code: "BIOMETRIC_NOT_SAVED" }); return; }
    res.json({ success: true });
  } catch (err) { mapError(res, err, "biometric enable"); }
});

router.post("/biometric/disable", ...signedGuards, async (req, res) => {
  const userId = req.userId!; const deviceId = await boundDeviceId(userId);
  await revokeBiometricKeys(userId, { deviceId, reason: "disabled_by_customer" });
  res.json({ success: true });
});

export default router;
