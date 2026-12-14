import { Router } from "express";
import { supabase } from "../lib/supabase";
import { authMiddleware } from "../middleware/auth";
import { emitEvent } from "../lib/events";
import { writeAuditLog } from "../lib/compliance";
import { isLoginPinShape, isAcceptableNewLoginPin } from "../lib/pinPolicy";
import { lockedMessage, consumeAllowance } from "../lib/attemptGuard";
import { sessionIdOf, sessionPinState, getPinRecord, checkAccountPinScoped, markPinVerified, invalidateOtherSessions, replaceAccountPin, peppersOrNull, PinLengthMigrationRequiredError } from "../lib/pinService";
import { getBoundDevice, parseDeviceProof, verifyDeviceProof, consumeChallengeNonce, bindDeviceOnSessionIssue } from "../lib/deviceBinding";
import { invalidateTransactionAuthorisations } from "../lib/transactionAuth";
import { openRecoveryCase, findApprovedCase, completeRecoveryCase, reopenCompletedCase } from "../lib/accountRecovery";
import { approvalStillUsable, recordClaimant } from "../lib/recoveryPolicy";
import { notifyRecoveryEvent } from "../lib/recoveryNotifications";
import { reportBookkeepingFailure } from "../lib/bookkeeping";
import { claimantPhoneId } from "../lib/claimantPhone";
import { deviceReplacementPolicy } from "../lib/deviceReplacementPolicy";
import { replacementAccountState } from "../lib/deviceReplacement";
import { LOGIN_PIN_REPLACEMENTS_PER_DAY } from "./authPin";

// ── Device replacement and the forgotten-PIN request from a phone that is not bound (/auth/device-replacement/*) ──────────────────────────────────────────────────────────
// G1 Option B and B2, built 9 December 2026 under the founder's approval; BOTH SWITCHES in lib/deviceReplacementPolicy.ts ARE OFF, so every route here answers "unavailable". These routes use the
// session of a phone that holds a fresh phone code but is NOT the bound phone; the shared sign-in check is all they need, because the phone is, by definition, not bound yet. They create no second
// authentication, device or recovery mechanism: they reuse the signed device proof, the single-use proof nonce, the Login PIN check and attempt allowance, the activation function, the recovery
// cases and their policy.
//   POST /replace           the Login PIN proved from the new phone, then the existing activation replaces the bound phone (Option B).
//   POST /recovery-request  a forgotten-PIN request FILED from the new phone, naming it by an id derived from its signed proof (B2, O2). It approves nothing.
//   POST /recovery-complete after a reviewer has approved that case for that exact phone: bind the phone, consume the case, set a new PIN (B2).
// B2 is NOT a recovery service: no separate contact channel is accepted, no second reviewer exists and the review-only safeguard is on, so nothing can be approved today.
const router = Router();

const UNAVAILABLE = { error: "This isn't available right now. Please try again shortly.", code: "DEVICE_REPLACEMENT_UNAVAILABLE" };
const RECOVERY_UNAVAILABLE = { error: "This isn't available right now. Please try again shortly.", code: "RECOVERY_UNAVAILABLE" };
const BAD_PIN = { error: "Your PIN must be 4 or 6 digits.", code: "PIN_FORMAT" };
const BAD_NEW_PIN = { error: "Your new PIN must be 6 digits and not an easy guess (like 123456 or 111111).", code: "PIN_FORMAT_NEW" };
const BAD_PROOF = { error: "We couldn't verify this phone. Please try again.", code: "INVALID_DEVICE_PROOF" };
const NEED_CODE = { error: "For your security, please confirm your phone number with a code first.", code: "FRESH_OTP_REQUIRED" };
const PENDING_COPY = "For your security, a forgotten PIN can't be reset in the app yet. Nothing has changed and your money is safe. Please contact Chiuba support.";

/** The expiry (ISO) of a signed-in token, read from its own claims; null when absent. Used only to record the session row. */
function tokenExpiryIso(authorization: string | undefined): string | null {
  try {
    const token = authorization?.replace("Bearer ", ""); const seg = token?.split(".")[1]; if (!seg) return null;
    const exp = (JSON.parse(Buffer.from(seg, "base64url").toString("utf8")) as { exp?: unknown }).exp;
    return typeof exp === "number" ? new Date(exp * 1000).toISOString() : null;
  } catch { return null; }
}

/** The common front of all three routes: switch, session phone-code freshness, a well-formed signed proof for THIS purpose. Returns what the route needs, or has already answered. */
async function front(req: import("express").Request, res: import("express").Response, opts: { enabled: boolean; unavailable: object; context: (userId: string) => string }) {
  if (!opts.enabled) { res.status(503).json(opts.unavailable); return null; }
  const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const proof = parseDeviceProof(body.device);
  if (proof === null || proof === "invalid") { res.status(400).json(BAD_PROOF); return null; }
  if (!(await sessionPinState(userId, sid)).otpFresh) { res.status(403).json(NEED_CODE); return null; }
  const verified = verifyDeviceProof(proof, opts.context(userId));            // the signature only: no nonce is used yet, so a refusal below wastes nothing and changes nothing
  if (!verified.ok) { res.status(400).json(BAD_PROOF); return null; }
  return { userId, sid, body, proof, fingerprint: verified.fingerprint, claimant: claimantPhoneId(verified.fingerprint) };
}

// ── POST /replace  { pin, device } ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
router.post("/replace", authMiddleware, async (req, res) => {
  try {
    const f = await front(req, res, { enabled: deviceReplacementPolicy.requirePinForReplacement, unavailable: UNAVAILABLE, context: u => `replace:${u}` }); if (!f) return;
    const { userId, sid, body, claimant } = f;
    const pin = body.pin; if (!isLoginPinShape(pin)) { res.status(400).json(BAD_PIN); return; }
    if (!peppersOrNull()) { res.status(503).json(UNAVAILABLE); return; }

    const state = await replacementAccountState(userId);                          // throws on a read error: refused below as unavailable
    if (state !== "pin") {
      res.status(403).json(state === "legacy_pin_flag"
        ? { error: "For your security, this phone needs a review before it can be used. Nothing has changed and your money is safe. Please contact Chiuba support.", code: "RECOVERY_REQUIRED" }
        : { error: "This phone can't be set up for this account right now. Nothing has changed. Please contact Chiuba support.", code: "REPLACEMENT_NOT_AVAILABLE" });
      return;
    }

    // The attempts are charged to this phone's key and to the account's replacement ceiling: never to the account's normal PIN lock, so these guesses cannot lock the owner out.
    const out = await checkAccountPinScoped(userId, pin, [`devrepl-phone:${userId}:${claimant}`, `devrepl-acct:${userId}`]);
    if (out.kind === "unavailable") { res.status(503).json(UNAVAILABLE); return; }
    if (out.kind === "not_enrolled") { res.status(403).json({ error: "Please contact Chiuba support.", code: "RECOVERY_REQUIRED" }); return; }
    if (out.kind === "locked") { res.setHeader("Retry-After", String(out.lock.retryAfterSeconds)); res.status(429).json({ error: lockedMessage(out.lock), code: "PIN_LOCKED", retryAfterSeconds: out.lock.retryAfterSeconds }); return; }
    if (out.kind === "wrong") {
      if (out.justLocked) {
        emitEvent({ eventType: "pin_locked", aggregateId: userId, aggregateType: "user", payload: { scope: "device_replacement" }, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] pin_locked failed:", (e as Error).message));
        writeAuditLog({ action: "device_replacement_pin_locked", userId, entityId: userId, entityType: "user", metadata: { retryAfterSeconds: out.lock.retryAfterSeconds, ip: req.ip ?? null } }).catch(() => undefined);
        res.setHeader("Retry-After", String(out.lock.retryAfterSeconds));
        res.status(429).json({ error: lockedMessage(out.lock), code: "PIN_LOCKED", retryAfterSeconds: out.lock.retryAfterSeconds }); return;
      }
      res.status(401).json({ error: "That PIN isn't right.", code: "PIN_INCORRECT" }); return;
    }

    // The CURRENT PIN is what counts: if it changed while this request was running, the PIN just proved is no longer the PIN. (A change in the instant after this read is covered below: the PIN proof is recorded
    // for the version that was checked, so a stale proof opens no money route.)
    const current = await getPinRecord(userId);
    if (!current || current.pin_version !== out.record.pin_version) { res.status(409).json({ error: "Your PIN was changed. Please enter your new PIN.", code: "PIN_CHANGED" }); return; }

    const binding = await bindDeviceOnSessionIssue({ userId, rawProof: body.device, context: `replace:${userId}`, allowReplacement: true, accessToken: req.headers.authorization?.replace("Bearer ", "") ?? null, ip: req.ip ?? null, sessionExpiresAt: tokenExpiryIso(req.headers.authorization), skipIfNoUserRow: false });
    if (!binding.ok) { res.status(binding.status).json({ error: binding.error, code: binding.code }); return; }
    await markPinVerified(sid, userId, out.record.pin_version, pin);
    writeAuditLog({ action: "device_replaced_with_pin", userId, entityId: userId, entityType: "user", metadata: { claimant, outcome: binding.activation ?? null, ip: req.ip ?? null } }).catch(() => undefined);
    res.json({ success: true, outcome: binding.activation ?? "unchanged", pinVersion: out.record.pin_version, newDeviceRestrictedUntil: binding.restrictedUntil ?? null });
  } catch (err) {
    console.error("[DEVICE_REPLACEMENT] replace failed (nothing was changed by this step):", err instanceof Error ? err.message : err);
    res.status(503).json(UNAVAILABLE);
  }
});

// ── POST /recovery-request  { device } ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
router.post("/recovery-request", authMiddleware, async (req, res) => {
  try {
    const f = await front(req, res, { enabled: deviceReplacementPolicy.allowUnboundRecoveryRequests, unavailable: RECOVERY_UNAVAILABLE, context: u => `recovery:${u}` }); if (!f) return;
    const { userId, sid, proof, claimant } = f;
    if (await consumeChallengeNonce(proof.challenge, userId, "recovery") === "replayed") { res.status(400).json(BAD_PROOF); return; }
    const bound = await getBoundDevice(userId);
    if (!bound) { res.status(409).json({ error: "This isn't needed right now.", code: "NO_BOUND_PHONE" }); return; }
    const a = await consumeAllowance(`devrecovery-request:${userId}`, 24 * 3600_000, 3);          // the same allowance the lost-number request uses
    if (!a.allowed) { res.setHeader("Retry-After", String(a.retryAfterSeconds)); res.status(429).json({ error: "Too many requests. Please try again later.", code: "TOO_MANY_REQUESTS" }); return; }

    const opened = await openRecoveryCase({ userId, kind: "forgot_pin", sessionId: sid, deviceId: claimant, established: true });
    if (opened.outcome === "recently_rejected") { res.status(403).json({ error: "We couldn't approve your recovery request. Please contact Chiuba support.", code: "RECOVERY_REJECTED" }); return; }
    if (opened.outcome === "error") { res.status(503).json(RECOVERY_UNAVAILABLE); return; }
    if (opened.outcome === "opened") {
      // D2: the first claimant, and the phone that was bound when this was filed, are written as an INSERT-ONLY row of their own FIRST (the policy reads these rows together with the case's checks, so a lost update
      // in the checks cannot hide them). If that row cannot be written the request is refused: the case then has no bound-phone record and the policy blocks any approval (fail closed).
      const recorded = await recordClaimant(opened.caseId, userId, { claimant, role: "first", bound_device_at_open: bound.device_id, device_type: proof.deviceType ?? null, os_version: proof.osVersion ?? null });
      if (!recorded) { res.status(503).json(RECOVERY_UNAVAILABLE); return; }
      // The same facts on the case itself (server-written reserved keys: a reviewer can never set them), for the staff screen. Best effort and merged from a FRESH read; correctness does not depend on it.
      const { data: row } = await supabase.from("account_recovery_cases").select("checks").eq("id", opened.caseId).maybeSingle();
      const checks = { ...((row as { checks?: Record<string, unknown> } | null)?.checks ?? {}), bound_device_at_open: bound.device_id, claimant_phone: { deviceType: proof.deviceType ?? null, osVersion: proof.osVersion ?? null } };
      const { error } = await supabase.from("account_recovery_cases").update({ checks }).eq("id", opened.caseId).eq("status", "pending");
      if (error) console.error("[DEVICE_REPLACEMENT] could not copy the claimant facts onto the case (the claimant row holds them):", error.message);
    }
    // The ACCOUNT'S OWNER is told (the account's own number and the bound phone, never the claimant). One row per case, event and audience makes it idempotent; "sent" means the provider accepted it, not that a phone
    // received it; a failure is recorded and retried and never changes the case or the answer.
    const told = await notifyRecoveryEvent({ event: "request_received", caseId: opened.caseId, userId, kind: "forgot_pin" });
    writeAuditLog({ action: "recovery_requested_from_unbound_phone", userId, entityId: opened.caseId, entityType: "account_recovery_case", metadata: { outcome: opened.outcome, ip: req.ip ?? null, owner_notice: told.map(t => `${t.audience}:${t.outcome}`) } }).catch(() => undefined);
    res.status(202).json({ success: false, code: "RECOVERY_PENDING", status: opened.status, caseId: opened.caseId, message: PENDING_COPY });
  } catch (err) {
    console.error("[DEVICE_REPLACEMENT] recovery request failed:", err instanceof Error ? err.message : err);
    res.status(503).json(RECOVERY_UNAVAILABLE);
  }
});

/**
 * Has the account's Login PIN been PROVEN unchanged since `before` (a version, or null for "no record")? A read error answers false: when the state cannot be proved the approval is NOT given back. This is
 * the only test that lets a consumed approval be reopened, so a lost answer from a PIN change that actually committed can never make the approval reusable.
 */
async function pinProvenUnchanged(userId: string, before: number | null): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("account_pins").select("pin_version").eq("user_id", userId).maybeSingle();
    if (error) return false;
    const now = (data as { pin_version?: number } | null)?.pin_version ?? null;
    return now === before;
  } catch { return false; }
}

// ── POST /recovery-complete  { newPin, device } ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
router.post("/recovery-complete", authMiddleware, async (req, res) => {
  let caseId: string | null = null; let pinChanged = false; let pinBefore: number | null = null; let pinBeforeKnown = false; let userIdForCleanup: string | null = null;
  try {
    const f = await front(req, res, { enabled: deviceReplacementPolicy.allowUnboundRecoveryRequests, unavailable: RECOVERY_UNAVAILABLE, context: u => `recovery-complete:${u}` }); if (!f) return;
    const { userId, sid, body, claimant } = f; userIdForCleanup = userId;
    const newPin = body.newPin; if (!isAcceptableNewLoginPin(newPin)) { res.status(400).json(BAD_NEW_PIN); return; }
    if (!peppersOrNull()) { res.status(503).json(RECOVERY_UNAVAILABLE); return; }

    // Only a case a reviewer approved for THIS phone (the id derived from THIS proof) can be used, and the policy is re-checked at the moment of use.
    const approved = await findApprovedCase(userId, "forgot_pin");
    if (!approved || approved.deviceId !== claimant) { res.status(403).json({ error: "This approval can't be used. Please start again or contact Chiuba support.", code: "RECOVERY_NOT_USABLE" }); return; }
    if (await approvalStillUsable(approved.id) !== "usable") { res.status(403).json({ error: "This approval can't be used. Please start again or contact Chiuba support.", code: "RECOVERY_NOT_USABLE", reason: "verification_incomplete" }); return; }
    const a = await consumeAllowance(`loginpin-replace:${userId}`, 24 * 3600_000, LOGIN_PIN_REPLACEMENTS_PER_DAY);        // before the approval is consumed, and the same budget as every Login PIN replacement
    if (!a.allowed) { res.setHeader("Retry-After", String(a.retryAfterSeconds)); res.status(429).json({ error: "You've changed or reset your PIN too many times. Please try again later.", code: "PIN_CHANGE_LIMIT", retryAfterSeconds: a.retryAfterSeconds }); return; }

    // The PIN as it is BEFORE anything is consumed: the only evidence that lets an approval be given back later.
    const before = await supabase.from("account_pins").select("pin_version").eq("user_id", userId).maybeSingle();
    if (before.error) { res.status(503).json(RECOVERY_UNAVAILABLE); return; }
    pinBefore = (before.data as { pin_version?: number } | null)?.pin_version ?? null; pinBeforeKnown = true;

    // Order: consume the approval (atomic, once) -> bind this phone -> set the new PIN -> clean up. ONLY a fresh consumption proceeds ("already completed" is a second use of the same approval and is refused, so two
    // simultaneous completions can never both reset the PIN). Until the PIN has changed, a failure gives the approval back (it still expires with its own 24 hours) so a retry works; once the PIN has changed, or
    // cannot be PROVED unchanged, the approval stays consumed for good.
    const consumed = await completeRecoveryCase(approved.id, userId, claimant);
    if (consumed !== "completed") { res.status(403).json({ error: "This approval can't be used. Please start again or contact Chiuba support.", code: "RECOVERY_NOT_USABLE", reason: consumed }); return; }
    caseId = approved.id;
    const binding = await bindDeviceOnSessionIssue({ userId, rawProof: body.device, context: `recovery-complete:${userId}`, allowReplacement: true, accessToken: req.headers.authorization?.replace("Bearer ", "") ?? null, ip: req.ip ?? null, sessionExpiresAt: tokenExpiryIso(req.headers.authorization), skipIfNoUserRow: false });
    if (!binding.ok) {
      if (await pinProvenUnchanged(userId, pinBefore)) await reopenCompletedCase(approved.id);
      caseId = null; res.status(binding.status).json({ error: binding.error, code: binding.code }); return;
    }
    let version: number;
    try { version = await replaceAccountPin(userId, newPin, pinBefore); }
    catch (e) {
      if (await pinProvenUnchanged(userId, pinBefore)) await reopenCompletedCase(approved.id).catch(() => undefined);
      caseId = null;                                        // handled here: the outer handler must not decide again
      if (e instanceof PinLengthMigrationRequiredError) { res.status(503).json(RECOVERY_UNAVAILABLE); return; }
      console.error("[DEVICE_REPLACEMENT] the PIN change failed:", e instanceof Error ? e.message : e);
      res.status(503).json(RECOVERY_UNAVAILABLE); return;
    }
    pinChanged = true; caseId = null;                       // from here the approval is consumed for good: nothing below can reopen it

    // Cleanup after the change. Each step is attempted on its own; a failure is reported to operations and never undoes, repeats or reopens anything. (Other sessions' old PIN proofs are already invalid because
    // the PIN version changed; the customer is told the reset worked and, if the proof for this session was not recorded, simply enters the new PIN once.)
    const incomplete: string[] = [];
    const attempt = async (name: string, step: () => Promise<unknown>) => { try { await step(); } catch (e) { incomplete.push(name); console.error(`[DEVICE_REPLACEMENT] cleanup step "${name}" failed after the PIN changed:`, e instanceof Error ? e.message : e); } };
    await attempt("other_session_proofs", () => invalidateOtherSessions(userId, sid));
    await attempt("session_pin_proof", () => markPinVerified(sid, userId, version, newPin));
    await attempt("unused_approvals", () => invalidateTransactionAuthorisations(userId));
    if (incomplete.length) reportBookkeepingFailure({ operation: "recovery_complete.cleanup", moneyMoved: false, next: "needs_reconciliation", entityType: "user", entityId: userId, detail: `the PIN was reset and the phone bound, but these steps did not finish: ${incomplete.join(", ")}` });
    writeAuditLog({ action: "pin_reset", userId, entityId: userId, entityType: "user", metadata: { pinVersion: version, ip: req.ip ?? null, recoveryCaseId: approved.id, credential: "login", device: "replaced_by_recovery", cleanup_incomplete: incomplete } }).catch(() => undefined);
    emitEvent({ eventType: "pin_changed", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] pin_changed failed:", (e as Error).message));
    await notifyRecoveryEvent({ event: "completed", caseId: approved.id, userId, kind: "forgot_pin" });          // only now, after a real completion; never after a failed or given-back one
    res.json({ success: true, pinVersion: version, newDeviceRestrictedUntil: binding.restrictedUntil ?? null, ...(incomplete.length ? { cleanupIncomplete: true } : {}) });
  } catch (err) {
    // An unexpected throw. The approval is given back ONLY if it was consumed here, the PIN has not changed here, and the PIN is PROVEN unchanged.
    if (caseId && !pinChanged && pinBeforeKnown && userIdForCleanup && await pinProvenUnchanged(userIdForCleanup, pinBefore)) await reopenCompletedCase(caseId).catch(() => undefined);
    console.error("[DEVICE_REPLACEMENT] recovery completion failed:", err instanceof Error ? err.message : err);
    res.status(503).json(RECOVERY_UNAVAILABLE);
  }
});

export default router;
