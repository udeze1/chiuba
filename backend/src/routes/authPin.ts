import { Router } from "express";
import { supabase } from "../lib/supabase";
import { authMiddleware } from "../middleware/auth";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
import { emitEvent } from "../lib/events";
import { writeAuditLog } from "../lib/compliance";
import { isLoginPinShape, isAcceptableNewLoginPin, LEGACY_LOGIN_PIN_LENGTH } from "../lib/pinPolicy";
import { invalidateTransactionAuthorisations } from "../lib/transactionAuth";
import { lockedMessage, consumeAllowance } from "../lib/attemptGuard";
import {
  PinLengthMigrationRequiredError, peppersOrNull, sessionIdOf, sessionPinState, getPinRecord, checkAccountPin, createAccountPin, replaceAccountPin, markPinVerified, invalidateOtherSessions,
} from "../lib/pinService";
import { getBoundDevice } from "../lib/deviceBinding";
import { deviceEstablishedBySession, openRecoveryCase, findApprovedCase, completeRecoveryCase, reopenCompletedCase } from "../lib/accountRecovery";
import { pinResetSafeguard } from "../lib/recoveryPolicy";

// Account PIN routes (/auth/pin/*). The PIN is sent over TLS in the request body, checked against the server-side verifier (scrypt + secret pepper), and never stored, logged or
// echoed. Every attempt is counted against the ACCOUNT in the shared database counters. These are authenticated routes: a stranger cannot reach them, so a stranger cannot use
// up a customer's attempts.
const router = Router();

const UNAVAILABLE = { error: "This isn't available right now. Please try again shortly.", code: "PIN_UNAVAILABLE" };
const BAD_FORMAT = { error: "Your PIN must be 4 or 6 digits.", code: "PIN_FORMAT" };
// FG-39 (founder, 3 December 2026): the Login PIN routes NEVER consult the Transaction PIN. Any answer that depended on it (a refusal, a different code, a lock state, a counted attempt) told the
// caller something about it. The rule "the Transaction PIN is not part of the Login PIN" is applied instead where the caller has just PROVED the Transaction PIN (routes/transactionAuth.ts).
// Replacing a Login PIN is also limited per account, whatever the route, so credential changes cannot be repeated without end.
export const LOGIN_PIN_REPLACEMENTS_PER_DAY = 5;
export const LOGIN_PIN_RESET_REQUESTS_PER_HOUR = 20;
async function withinAllowance(res: import("express").Response, key: string, windowMs: number, max: number): Promise<boolean> {
  const a = await consumeAllowance(key, windowMs, max);
  if (a.allowed) return true;
  res.setHeader("Retry-After", String(a.retryAfterSeconds));
  res.status(429).json({ error: "You've changed or reset your PIN too many times. Please try again later.", code: "PIN_CHANGE_LIMIT", retryAfterSeconds: a.retryAfterSeconds });
  return false;
}
const replacementAllowed = (res: import("express").Response, userId: string) => withinAllowance(res, `loginpin-replace:${userId}`, 24 * 3600_000, LOGIN_PIN_REPLACEMENTS_PER_DAY);
const BAD_NEW_FORMAT ={ error: "Your new PIN must be 6 digits and not an easy guess (like 123456 or 111111).", code: "PIN_FORMAT_NEW" };
const MIGRATION_PENDING = { error: "This isn't available right now. Please try again shortly.", code: "PIN_UNAVAILABLE" };

async function respondToCheck(req: import("express").Request, res: import("express").Response, userId: string, pin: string) {
  const out = await checkAccountPin(userId, pin);
  if (out.kind === "unavailable") { res.status(503).json(UNAVAILABLE); return null; }
  if (out.kind === "locked") { res.setHeader("Retry-After", String(out.lock.retryAfterSeconds)); res.status(429).json({ error: lockedMessage(out.lock), code: "PIN_LOCKED", retryAfterSeconds: out.lock.retryAfterSeconds }); return null; }
  if (out.kind === "not_enrolled") { res.status(409).json({ error: "Please set up your PIN first.", code: "PIN_ENROLMENT_REQUIRED" }); return null; }
  if (out.kind === "wrong") {
    if (out.justLocked) {
      emitEvent({ eventType: "pin_locked", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] pin_locked failed:", (e as Error).message));
      writeAuditLog({ action: "pin_locked", userId, entityId: userId, entityType: "user", metadata: { retryAfterSeconds: out.lock.retryAfterSeconds, ip: req.ip ?? null } }).catch(() => undefined);
      res.setHeader("Retry-After", String(out.lock.retryAfterSeconds));
      res.status(429).json({ error: lockedMessage(out.lock), code: "PIN_LOCKED", retryAfterSeconds: out.lock.retryAfterSeconds });
      return null;
    }
    res.status(401).json({ error: "That PIN isn't right.", code: "PIN_INCORRECT" });
    return null;
  }
  return out.record;
}

// POST /auth/pin/verify  { pin }  — proves the PIN for THIS session (needed before any money movement). Session + bound device required.
router.post("/verify", authMiddleware, requireBoundDevice, async (req, res) => {
  try {
    const pin = (req.body as { pin?: unknown })?.pin;
    if (!isLoginPinShape(pin)) { res.status(400).json(BAD_FORMAT); return; }
    const rec = await respondToCheck(req, res, req.userId!, pin); if (!rec) return;
    await markPinVerified(sessionIdOf(req.headers.authorization), req.userId!, rec.pin_version, pin);
    // pinLength / upgradeRequired: an account still on a legacy 4-digit Login PIN is asked to upgrade to 6 digits (never forced to lose access: the 4-digit PIN keeps working until then)
    res.json({ success: true, pinVersion: rec.pin_version, pinLength: rec.pin_length, upgradeRequired: rec.pin_length === LEGACY_LOGIN_PIN_LENGTH });
  } catch (err) { console.error("[PIN] verify failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't check your PIN just now. Please try again.", code: "PIN_ERROR" }); }
});

// POST /auth/pin/enroll  { pin }  — LEGACY MIGRATION, ONLY THROUGH AN AUTHORISED RECOVERY (FG-34, 2026-12-03). An account marked as having a PIN but holding no server-side record cannot prove its
// previous PIN to the server, and "this phone already held the PIN" is only the app's word. A phone code, a bound device and a signature are therefore NOT enough: the request opens a recovery case,
// and the PIN is created only after that case is approved, on the same device, once. It never replaces an existing server PIN. Founder instruction (7 Nov 2026): never silently accept an unverified PIN.
router.post("/enroll", authMiddleware, requireBoundDevice, requireDeviceSignature, async (req, res) => {
  try {
    const pin = (req.body as { pin?: unknown })?.pin;
    if (!isLoginPinShape(pin)) { res.status(400).json(BAD_FORMAT); return; }
    if (!peppersOrNull()) { res.status(503).json(UNAVAILABLE); return; }
    const userId = req.userId!;
    if (await getPinRecord(userId)) { res.status(409).json({ error: "Your PIN is already set up. Please enter it to continue.", code: "PIN_ALREADY_ENROLLED" }); return; }
    const { data: prof } = await supabase.from("profiles").select("pin_set").eq("user_id", userId).maybeSingle();
    if (!prof || prof.pin_set !== true) { res.status(409).json({ error: "Please finish setting up your account first.", code: "ONBOARDING_INCOMPLETE" }); return; }
    const sid = sessionIdOf(req.headers.authorization);
    const bound = await getBoundDevice(userId);
    if (!bound) { res.status(403).json({ error: "This phone isn't set up yet.", code: "DEVICE_NOT_VERIFIED" }); return; }
    const approved = await findApprovedCase(userId, "forgot_pin");
    if (!approved) {
      const opened = await openRecoveryCase({ userId, kind: "forgot_pin", sessionId: sid, deviceId: bound.device_id, established: true });
      writeAuditLog({ action: "pin_enrolment_refused_pending_recovery", userId, entityId: userId, entityType: "user", metadata: { outcome: opened.outcome, ip: req.ip ?? null } }).catch(() => undefined);
      if (opened.outcome === "recently_rejected") { res.status(403).json({ error: "We couldn't approve your recovery request. Please contact Chiuba support.", code: "RECOVERY_REJECTED" }); return; }
      if (opened.outcome === "error") { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "RECOVERY_UNAVAILABLE" }); return; }
      // 403, never a 2xx: an older app must not read this as success.
      res.status(403).json({ code: "RECOVERY_PENDING", status: opened.status, caseId: opened.caseId,
        error: "For your security, setting up your PIN again needs a quick review by the Chiuba team. Your money is safe. Please try again later or contact support." });
      return;
    }
    const consumed = await completeRecoveryCase(approved.id, userId, bound.device_id);
    if (consumed !== "completed" && consumed !== "already_completed") {
      res.status(403).json({ error: "This recovery approval can't be used. Please start again or contact Chiuba support.", code: "RECOVERY_NOT_USABLE", reason: consumed }); return;
    }
    let version: number | null;
    try { version = await createAccountPin(userId, pin); }
    catch (e) { await reopenCompletedCase(approved.id); throw e; }
    if (version === null) { res.status(409).json({ error: "Your PIN is already set up. Please enter it to continue.", code: "PIN_ALREADY_ENROLLED" }); return; }
    await markPinVerified(sid, userId, version, pin);
    writeAuditLog({ action: "pin_enrolled_after_recovery", userId, entityId: userId, entityType: "user", metadata: { recoveryCaseId: approved.id, ip: req.ip ?? null } }).catch(() => undefined);
    res.json({ success: true, pinVersion: version, pinLength: pin.length, upgradeRequired: pin.length === LEGACY_LOGIN_PIN_LENGTH });      // a legacy 4-digit PIN enrolled here is offered the 6-digit upgrade too
  } catch (err) { console.error("[PIN] enrol failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't set up your PIN just now. Please try again.", code: "PIN_ERROR" }); }
});

// POST /auth/pin/change  { currentPin, newPin }  — current PIN checked first (same lockout). The new PIN becomes authoritative on every device: all other sessions must verify again.
router.post("/change", authMiddleware, requireBoundDevice, requireDeviceSignature, async (req, res) => {
  try {
    const { currentPin, newPin } = (req.body ?? {}) as { currentPin?: unknown; newPin?: unknown };
    if (!isLoginPinShape(currentPin)) { res.status(400).json(BAD_FORMAT); return; }
    if (!isAcceptableNewLoginPin(newPin)) { res.status(400).json(BAD_NEW_FORMAT); return; }
    if (currentPin === newPin) { res.status(400).json({ error: "Choose a different PIN from your current one.", code: "PIN_UNCHANGED" }); return; }
    const userId = req.userId!;
    const rec = await respondToCheck(req, res, userId, currentPin); if (!rec) return;
    if (!(await replacementAllowed(res, userId))) return;
    const version = await replaceAccountPin(userId, newPin, rec.pin_version);
    const sid = sessionIdOf(req.headers.authorization);
    await invalidateOtherSessions(userId, sid);
    await markPinVerified(sid, userId, version, newPin);
    await invalidateTransactionAuthorisations(userId);              // nothing authorised before a credential change may be used afterwards (the Transaction PIN itself is NOT touched)
    writeAuditLog({ action: "pin_changed", userId, entityId: userId, entityType: "user", metadata: { pinVersion: version, ip: req.ip ?? null, credential: "login" } }).catch(() => undefined);
    emitEvent({ eventType: "pin_changed", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] pin_changed failed:", (e as Error).message));
    res.json({ success: true, pinVersion: version });
  } catch (err) { if (err instanceof PinLengthMigrationRequiredError) { res.status(503).json(MIGRATION_PENDING); return; } console.error("[PIN] change failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't change your PIN just now. Please try again.", code: "PIN_ERROR" }); }
});

// POST /auth/pin/upgrade  { currentPin, newPin }  — a customer on a legacy 4-digit Login PIN chooses a 6-digit one. The current PIN is verified first (same lockout), nothing is reinterpreted or
// derived, the 4-digit PIN simply stops working once the 6-digit one is saved, and every other session must verify again. The Transaction PIN is not touched.
router.post("/upgrade", authMiddleware, requireBoundDevice, requireDeviceSignature, async (req, res) => {
  try {
    const { currentPin, newPin } = (req.body ?? {}) as { currentPin?: unknown; newPin?: unknown };
    if (!isLoginPinShape(currentPin)) { res.status(400).json(BAD_FORMAT); return; }
    if (!isAcceptableNewLoginPin(newPin)) { res.status(400).json(BAD_NEW_FORMAT); return; }
    const userId = req.userId!;
    const existing = await getPinRecord(userId);
    if (existing && existing.pin_length !== LEGACY_LOGIN_PIN_LENGTH) { res.status(409).json({ error: "Your PIN is already 6 digits.", code: "PIN_ALREADY_SIX_DIGITS" }); return; }
    const rec = await respondToCheck(req, res, userId, currentPin); if (!rec) return;
    if (!(await replacementAllowed(res, userId))) return;
    const version = await replaceAccountPin(userId, newPin, rec.pin_version);
    const sid = sessionIdOf(req.headers.authorization);
    await invalidateOtherSessions(userId, sid);
    await markPinVerified(sid, userId, version, newPin);
    await invalidateTransactionAuthorisations(userId);
    writeAuditLog({ action: "login_pin_upgraded", userId, entityId: userId, entityType: "user", metadata: { pinVersion: version, from: 4, to: 6, ip: req.ip ?? null } }).catch(() => undefined);
    emitEvent({ eventType: "pin_changed", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] pin_changed failed:", (e as Error).message));
    res.json({ success: true, pinVersion: version, pinLength: 6 });
  } catch (err) {
    if (err instanceof PinLengthMigrationRequiredError) { res.status(503).json(MIGRATION_PENDING); return; }
    console.error("[PIN] upgrade failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't upgrade your PIN just now. Please try again.", code: "PIN_ERROR" });
  }
});

// POST /auth/pin/reset  { newPin }  — FORGOTTEN PIN. Only valid within 10 minutes of a phone code accepted on THIS session (so it cannot start from a stored session alone, nor after an
// app restart long afterwards), on the bound device. Replaces the PIN, ends the verification of every other session, and alerts the owner. Wrong-PIN counters start fresh.
router.post("/reset", authMiddleware, requireBoundDevice, requireDeviceSignature, async (req, res) => {
  try {
    const newPin = (req.body as { newPin?: unknown })?.newPin;
    if (!isAcceptableNewLoginPin(newPin)) { res.status(400).json(BAD_NEW_FORMAT); return; }
    if (!peppersOrNull()) { res.status(503).json(UNAVAILABLE); return; }
    const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
    const state = await sessionPinState(userId, sid);
    if (!state.otpFresh) { res.status(403).json({ error: "For your security, please confirm your phone number with a code first.", code: "FRESH_OTP_REQUIRED" }); return; }
    const { data: prof } = await supabase.from("profiles").select("pin_set").eq("user_id", userId).maybeSingle();
    if (!prof || prof.pin_set !== true) { res.status(409).json({ error: "Please finish setting up your account first.", code: "ONBOARDING_INCOMPLETE" }); return; }
    if (!(await withinAllowance(res, `loginpin-reset-try:${userId}`, 3600_000, LOGIN_PIN_RESET_REQUESTS_PER_HOUR))) return;
    const rec = await getPinRecord(userId);

    // OTP ALONE IS NOT ENOUGH when the bound device was created by THIS sign-in's phone code (that is exactly what a SIM-swapper's new phone looks like). That request becomes a recovery
    // case that an authorised, different person must approve; without approval there is no PIN reset, and there is no OTP-only fallback. A device bound before this sign-in keeps the
    // normal reset above.
    const dev = await deviceEstablishedBySession(userId, sid);
    let recoveryCaseId: string | null = null;
    if (pinResetSafeguard.reviewOnly || dev.established) {
      const approved = await findApprovedCase(userId, "forgot_pin");
      if (!approved) {
        const opened = await openRecoveryCase({ userId, kind: "forgot_pin", sessionId: sid, deviceId: dev.deviceId, established: dev.established });
        if (opened.outcome === "recently_rejected") { res.status(403).json({ error: "We couldn't approve your recovery request. Please contact Chiuba support.", code: "RECOVERY_REJECTED" }); return; }
        if (opened.outcome === "error") { res.status(503).json({ error: "This isn't available right now. Please try again shortly.", code: "RECOVERY_UNAVAILABLE" }); return; }
        res.status(202).json({ success: false, code: "RECOVERY_PENDING", status: opened.status, caseId: opened.caseId,
          message: "For your security, a forgotten PIN can't be reset in the app yet. Nothing has changed and your money is safe. Please contact Chiuba support." });
        return;
      }
      if (!(await replacementAllowed(res, userId))) return;                    // before the approval is consumed
      const consumed = await completeRecoveryCase(approved.id, userId, dev.deviceId);
      if (consumed !== "completed" && consumed !== "already_completed") {
        res.status(403).json({ error: "This recovery approval can't be used. Please start again or contact Chiuba support.", code: "RECOVERY_NOT_USABLE", reason: consumed }); return;
      }
      recoveryCaseId = approved.id;
    } else if (!(await replacementAllowed(res, userId))) return;

    let version: number;
    try { version = await replaceAccountPin(userId, newPin, rec ? rec.pin_version : null); }
    catch (e) { if (recoveryCaseId) await reopenCompletedCase(recoveryCaseId); throw e; }
    await invalidateOtherSessions(userId, sid);
    await markPinVerified(sid, userId, version, newPin);
    await invalidateTransactionAuthorisations(userId);              // the Transaction PIN is NOT reset by a Login PIN reset; only unused authorisations are voided
    writeAuditLog({ action: "pin_reset", userId, entityId: userId, entityType: "user", metadata: { pinVersion: version, ip: req.ip ?? null, recoveryCaseId, credential: "login" } }).catch(() => undefined);
    emitEvent({ eventType: "pin_changed", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] pin_changed failed:", (e as Error).message));
    res.json({ success: true, pinVersion: version });
  } catch (err) { if (err instanceof PinLengthMigrationRequiredError) { res.status(503).json(MIGRATION_PENDING); return; } console.error("[PIN] reset failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't reset your PIN just now. Please try again.", code: "PIN_ERROR" }); }
});

export default router;
