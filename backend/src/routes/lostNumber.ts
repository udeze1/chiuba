import { Router } from "express";
import crypto from "node:crypto";
import { candidateIdentityHashes } from "../lib/identityHash";
import { supabase } from "../lib/supabase";
import { parseNigerianMobile, phoneRejectionMessage, toBareInternational, legacyPhoneForms } from "../lib/phone";
import { isMockOtpEnabled, MOCK_OTP_CODE } from "../lib/otpMode";
import { consumeAllowance } from "../lib/attemptGuard";
import { approvalStillUsable, recordCompetingRequest } from "../lib/recoveryPolicy";
import { parseDeviceProof, verifyDeviceProof } from "../lib/deviceBinding";
import { notifyRecoveryEvent } from "../lib/recoveryNotifications";
import { writeAuditLog } from "../lib/compliance";
import { claimantPhoneId } from "../lib/claimantPhone";
import { otpRequestLimiter, otpVerifyLimiter } from "../middleware/rateLimiter";

// ── Lost-number recovery: the customer's side (/auth/lost-number/*) ───────────────────────────────────────────────────────────────────────────────────────
// For a customer who can no longer receive a code on their old number. NOTHING here signs anyone in, changes a PIN or touches money. The journey:
//   1. request-code : a code is sent to the REPLACEMENT number (proves the requester controls it).
//   2. submit       : old number + BVN or NIN + replacement number + code. The server checks the BVN/NIN against the hash held for that account and, only if it matches, opens a request for
//                     staff. THE ANSWER IS ALWAYS THE SAME, whether or not the account exists, has a BVN/NIN on file, or the numbers matched: nobody can use this to find out who has an account.
//   3. status       : the requester (proved by the same replacement number + a fresh code) can see where the request is.
//   4. complete     : after TWO staff approvals, with a fresh code to the replacement number, the account's phone number is changed (database claim -> Supabase Auth update -> database finish).
//                     The customer then signs in normally with the new number: new-device rules, the existing PIN and the 24-hour restriction all apply as for any new phone.
// Real SMS codes are not wired for this journey (needs the Supabase/Termii prerequisites): outside development mock mode every endpoint answers 503.
const router = Router();

const UNAVAILABLE = { error: "This isn't available right now. Please try again later or contact Chiuba support.", code: "LOST_NUMBER_UNAVAILABLE" };
const BAD_CODE = { error: "That code didn't work or has expired. Please request a new one.", code: "CODE_INVALID" };
export const SUBMIT_ANSWER = { success: true, message: "Thank you. If your details match an account, the Chiuba team will review your request. This can take a little time. You can check how it is going at any time with the same details. Your account and money stay safe in the meantime." };

// Stage 3 (Batch 5): a stored claim may hold the legacy hash (version 1) or a keyed hash of any configured version; the legacy path is permanent.
const eq = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function codeOk(otp: unknown): boolean { return typeof otp === "string" && /^\d{6}$/.test(otp) && isMockOtpEnabled() && otp === MOCK_OTP_CODE; }
function phones(body: Record<string, unknown>, ...keys: string[]) {
  const out: Record<string, string> = {};
  for (const k of keys) { const p = parseNigerianMobile(body[k]); if (!p.ok) return { error: { error: phoneRejectionMessage(p.reason), code: "PHONE_INVALID", field: k, reason: p.reason } as const }; out[k] = p.e164; }
  return { ok: out };
}

// The requesting phone: the same signed device proof the app uses at sign-in, pinned to this request. The id is derived from the phone's PUBLIC KEY (it is not a signed-in device). null = none sent.
function requestingPhone(raw: unknown, replacement: string): string | null | "invalid" {
  const proof = parseDeviceProof(raw);
  if (proof === null) return null;
  if (proof === "invalid") return "invalid";
  const v = verifyDeviceProof(proof, `lostnumber:${replacement}`);
  if (!v.ok) return "invalid";
  return claimantPhoneId(v.fingerprint);          // the derivation now lives in lib/claimantPhone.ts, unchanged
}
const BAD_PHONE_PROOF = { error: "We couldn't verify this phone. Please try again.", code: "DEVICE_PROOF_INVALID" };

// A case keeps the FIRST phone that asked. Any other (or an unidentified one) is recorded as competing, which blocks approval. A failed write leaves no phone on the case, which also blocks it.
async function recordRequestingPhone(caseId: string, outcome: string, phoneId: string | null): Promise<void> {
  const { data } = await supabase.from("account_recovery_cases").select("device_id, opened_by_admin").eq("id", caseId).maybeSingle();
  const c = data as { device_id: string | null; opened_by_admin: string | null } | null;
  if (phoneId && !c?.device_id && (outcome === "opened" || c?.opened_by_admin)) {
    const { error } = await supabase.from("account_recovery_cases").update({ device_id: phoneId }).eq("id", caseId).is("device_id", null);
    if (error) console.error("[LOST_NUMBER] requesting phone not recorded:", error.message);
  } else if (outcome === "existing" && !(await recordCompetingRequest(caseId, phoneId))) console.error("[LOST_NUMBER] competing request not recorded", { caseId });
}

async function findUserIdByPhone(e164: string): Promise<string | null> {
  const { data } = await supabase.from("users").select("id").in("phone_number", legacyPhoneForms(e164)).limit(2);
  const rows = (data ?? []) as { id: string }[];
  return rows.length === 1 ? rows[0].id : null;                                    // none or ambiguous -> treated as "no account"
}
async function identityMatches(userId: string, type: unknown, number: unknown): Promise<boolean> {
  if ((type !== "BVN" && type !== "NIN") || typeof number !== "string" || !/^\d{11}$/.test(number)) return false;
  const { data } = await supabase.from("identity_claims").select("identifier_hash").eq("user_id", userId).eq("identifier_type", type).eq("status", "active").maybeSingle();
  const stored = (data as { identifier_hash?: string } | null)?.identifier_hash;
  if (!stored) return false;
  try { return candidateIdentityHashes(type, number).some(h => eq(stored, h)); } catch { return false; }   // a misconfigured key ring never matches (fail closed), it does not fall back to a weaker comparison
}

router.use((_req, res, next) => { if (!isMockOtpEnabled()) { res.status(503).json(UNAVAILABLE); return; } next(); });

router.post("/request-code", ...otpRequestLimiter, async (req, res) => {
  const p = phones((req.body ?? {}) as Record<string, unknown>, "phone");
  if (p.error) { res.status(400).json(p.error); return; }
  const a = await consumeAllowance(`lostnumber-code:${p.ok!.phone}`, 3600_000, 5);
  if (!a.allowed) { res.setHeader("Retry-After", String(a.retryAfterSeconds)); res.status(429).json({ error: "Too many requests. Please try again later.", code: "TOO_MANY_REQUESTS" }); return; }
  res.json({ success: true, message: "We have sent a code to that number.", mockOtp: MOCK_OTP_CODE });
});

router.post("/submit", ...otpVerifyLimiter, async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = phones(body, "oldPhone", "replacementPhone");
    if (p.error) { res.status(400).json(p.error); return; }
    if (body.identityType !== "BVN" && body.identityType !== "NIN") { res.status(400).json({ error: "Please choose BVN or NIN.", code: "IDENTITY_TYPE_INVALID" }); return; }
    if (typeof body.identityNumber !== "string" || !/^\d{11}$/.test(body.identityNumber)) { res.status(400).json({ error: `Your ${body.identityType} must be 11 digits.`, code: "IDENTITY_NUMBER_INVALID" }); return; }
    if (!codeOk(body.otp)) { res.status(400).json(BAD_CODE); return; }
    const { oldPhone, replacementPhone } = p.ok!;
    if (oldPhone === replacementPhone) { res.status(400).json({ error: "Your new number must be different from your old one.", code: "SAME_NUMBER" }); return; }

    const phoneId = requestingPhone(body.deviceProof, replacementPhone);
    if (phoneId === "invalid") { res.status(400).json(BAD_PHONE_PROOF); return; }

    const perOld = await consumeAllowance(`lostnumber-old:${oldPhone}`, 24 * 3600_000, 3);          // bounds how often anyone can raise a request (and an alert) for one account
    const perNew = await consumeAllowance(`lostnumber-new:${replacementPhone}`, 3600_000, 3);
    if (!perOld.allowed || !perNew.allowed) { res.status(429).json({ error: "Too many requests. Please try again later.", code: "TOO_MANY_REQUESTS" }); return; }

    const userId = await findUserIdByPhone(oldPhone);
    if (userId && await identityMatches(userId, body.identityType, body.identityNumber)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("open_lost_number_request", { p_user_id: userId, p_replacement: replacementPhone, p_identity_match: true });
      const outcome = (data as { outcome?: string } | null)?.outcome;
      if (error) console.error("[LOST_NUMBER] request failed:", error.message);
      const caseId = (data as { case_id?: string } | null)?.case_id;
      if (caseId && (outcome === "opened" || outcome === "existing")) await recordRequestingPhone(caseId, outcome, phoneId);
      if (outcome === "opened") {
        await writeAuditLog({ action: "lost_number_request_received", userId, entityId: (data as { case_id?: string }).case_id, entityType: "account_recovery_case", metadata: { ip: req.ip ?? null } }).catch(() => undefined);
        // warn the account's own channels (current number + the phone already bound to it). Never changes the case; failures are recorded, not hidden.
        await notifyRecoveryEvent({ event: "request_received", userId, caseId: String((data as { case_id: string }).case_id) }).catch(e => console.error("[LOST_NUMBER] notify failed:", (e as Error).message));
      }
    }
    // the same short acknowledgement goes to the verified new number in EVERY case, so the message itself reveals nothing about any account
    await notifyRecoveryEvent({ event: "request_ack", userId: null, caseId: null, replacementPhone }).catch(() => undefined);
    res.json({ ...SUBMIT_ANSWER, ...(phoneId ? { phoneReference: phoneId.slice(0, 8) } : {}) });     // derived from the phone alone: reveals nothing about any account
  } catch (err) { console.error("[LOST_NUMBER] submit failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't take your request just now. Please try again.", code: "LOST_NUMBER_ERROR" }); }
});

async function requesterCase(oldPhone: string, replacementPhone: string, kindStatus: string[]) {
  const userId = await findUserIdByPhone(oldPhone);
  if (!userId) return null;
  const { data } = await supabase.from("account_recovery_cases").select("id, user_id, status, replacement_phone, completion_state, approval_valid_until, decided_at, decision_reason")
    .eq("user_id", userId).eq("kind", "lost_number").order("opened_at", { ascending: false }).limit(5);
  const rows = ((data ?? []) as { id: string; user_id: string; status: string; replacement_phone: string | null; completion_state: string | null; approval_valid_until: string | null }[])
    .filter(c => kindStatus.includes(c.status) && c.replacement_phone === replacementPhone);                    // only the number that was verified for THIS request can see it
  return rows[0] ?? null;
}

router.post("/status", ...otpVerifyLimiter, async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = phones(body, "oldPhone", "replacementPhone");
    if (p.error) { res.status(400).json(p.error); return; }
    if (!codeOk(body.otp)) { res.status(400).json(BAD_CODE); return; }
    const c = await requesterCase(p.ok!.oldPhone, p.ok!.replacementPhone, ["pending", "approved", "rejected", "expired", "completed"]);
    const state = !c ? "none" : c.status === "approved" && c.approval_valid_until && new Date(c.approval_valid_until).getTime() < Date.now() ? "expired" : c.status;
    const copy: Record<string, string> = {
      none: "We can't find a request for these details. If you have just sent one, it may not match an account; please contact Chiuba support.",
      pending: "Your request is being reviewed by the Chiuba team. Your account and money are safe. There is nothing you need to do yet.",
      approved: "Your request was approved. Finish now to start using your new number. This approval is valid for 24 hours.",
      rejected: "We couldn't approve your request. Please contact Chiuba support.",
      expired: "Your request has expired. You can send a new one.",
      completed: "Your number has been changed. Sign in with your new number to continue.",
    };
    res.json({ success: true, state, message: copy[state] });
  } catch (err) { console.error("[LOST_NUMBER] status failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "We couldn't check just now. Please try again.", code: "LOST_NUMBER_ERROR" }); }
});

// Only a PIN use closes a request after it was approved and claimed. Throws on a lookup error (fail closed).
async function closedByPinUse(caseId: string): Promise<boolean> {
  const { data, error } = await supabase.from("account_recovery_cases").select("status").eq("id", caseId).maybeSingle();
  if (error) throw new Error(`case lookup failed: ${error.message}`);
  return (data as { status?: string } | null)?.status === "expired";
}

router.post("/complete", ...otpVerifyLimiter, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const p = phones(body, "oldPhone", "replacementPhone");
  if (p.error) { res.status(400).json(p.error); return; }
  if (!codeOk(body.otp)) { res.status(400).json(BAD_CODE); return; }
  const { oldPhone, replacementPhone } = p.ok!;
  const NOT_READY = { error: "Your request isn't ready yet. Please check its status or contact Chiuba support.", code: "NOT_READY" };
  let claimed: { caseId: string; userId: string } | null = null;
  let authMoved: { userId: string; back: { phone: string; phone_confirm: boolean; email?: string; email_confirm?: boolean } } | null = null;
  try {
    const userId = await findUserIdByPhone(oldPhone);
    if (!userId) { res.status(409).json(NOT_READY); return; }
    const { data: rows } = await supabase.from("account_recovery_cases").select("id, replacement_phone, status, device_id").eq("user_id", userId).eq("kind", "lost_number").in("status", ["approved", "completed"]).order("opened_at", { ascending: false }).limit(1);
    const c = ((rows ?? []) as { id: string; replacement_phone: string | null; status: string; device_id: string | null }[])[0];
    if (!c || (c.replacement_phone && c.replacement_phone !== replacementPhone)) { res.status(409).json(NOT_READY); return; }

    // only the phone that asked (and was checked in person) can finish
    if (c.status === "approved" && requestingPhone(body.deviceProof, replacementPhone) !== c.device_id) { res.status(409).json(NOT_READY); return; }
    if (c.status === "approved" && (await approvalStillUsable(c.id)) !== "usable") { res.status(409).json(NOT_READY); return; }       // recovery policy, re-checked at the moment of use

    // 1. claim the case (database): refuses replay, concurrent claim, stale case, expired approval, a number that now belongs to someone else
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: begin, error: beginErr } = await (supabase as any).rpc("begin_lost_number_completion", { p_case_id: c.id, p_user_id: userId, p_replacement: replacementPhone });
    if (beginErr) throw new Error(beginErr.message);
    const b = (begin as { outcome: string }).outcome;
    if (b === "already_completed") { res.json({ success: true, completed: true, message: "Your number has already been changed. Sign in with your new number." }); return; }
    if (b !== "ready") { res.status(b === "in_progress" ? 409 : 403).json({ error: b === "replacement_in_use" ? "That number can't be used. Please contact Chiuba support." : "This request can't be completed. Please check its status or contact Chiuba support.", code: "NOT_READY", reason: b === "replacement_in_use" ? undefined : b }); return; }
    claimed = { caseId: c.id, userId };

    // 2. Supabase Auth: phone, email and both identities move together (verified on Chiuba-dev). Idempotent, so a retry after any failure is safe.
    const bare = toBareInternational(replacementPhone);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: strayId } = await (supabase as any).rpc("find_auth_user_by_phone", { p_phone: replacementPhone });
    if (strayId && strayId !== userId) {
      const { data: owner } = await supabase.from("users").select("id").eq("id", String(strayId)).maybeSingle();
      if (owner) throw new Error("replacement number belongs to another account");                         // never take over; the database already refuses this, this is the Auth-side double check
      await supabase.auth.admin.deleteUser(String(strayId));                                                 // an empty identity from an abandoned sign-up with the new number: no account data to lose
    }
    const { data: current } = await supabase.auth.admin.getUserById(userId);
    const update: { phone: string; phone_confirm: boolean; email?: string; email_confirm?: boolean } = { phone: bare, phone_confirm: true };
    if (current?.user?.email?.endsWith("@chiuba.local")) { update.email = `${bare}@chiuba.local`; update.email_confirm = true; }
    // a PIN may have been used since the claim: look again before moving the sign-in number
    if (await closedByPinUse(c.id)) { claimed = null; res.status(409).json(NOT_READY); return; }
    const { error: authErr } = await supabase.auth.admin.updateUserById(userId, update);
    if (authErr) throw new Error(`auth update failed: ${authErr.message}`);
    authMoved = { userId, back: { phone: toBareInternational(oldPhone), phone_confirm: true, ...(update.email ? { email: current!.user!.email!, email_confirm: true } : {}) } };

    // 3. finish (database, one transaction)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let { data: fin, error: finErr } = await (supabase as any).rpc("finish_lost_number_completion", { p_case_id: c.id, p_user_id: userId });
    if (finErr) { ({ data: fin, error: finErr } = await (supabase as any).rpc("finish_lost_number_completion", { p_case_id: c.id, p_user_id: userId })); }   // one immediate retry
    if (finErr || (fin as { outcome?: string })?.outcome !== "completed") throw new Error(`finish failed: ${finErr?.message ?? (fin as { outcome?: string })?.outcome}`);
    claimed = null;

    // 4. end every other session (best effort; the database step already forced a fresh code and PIN for them)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc("revoke_user_sessions", { p_user_id: userId }).then(() => undefined, () => undefined);
    await notifyRecoveryEvent({ event: "completed", userId, caseId: c.id, replacementPhone, holderPhone: oldPhone }).catch(e => console.error("[LOST_NUMBER] notify failed:", (e as Error).message));
    res.json({ success: true, completed: true, message: "Your number has been changed. Sign in with your new number and your existing PIN." });
  } catch (err) {
    console.error("[LOST_NUMBER] completion failed:", err instanceof Error ? err.message : err);
    // closed by a PIN use while finishing: the account keeps its old number, so the sign-in number is put back
    if (authMoved && await closedByPinUse(String(claimed?.caseId)).catch(() => false)) {
      const { error: backErr } = await supabase.auth.admin.updateUserById(authMoved.userId, authMoved.back);
      if (backErr) {
        console.error("[LOST_NUMBER] SIGN-IN NUMBER NOT RESTORED, needs staff action:", backErr.message);
        await writeAuditLog({ action: "lost_number_auth_restore_failed", userId: authMoved.userId, entityId: claimed!.caseId, entityType: "account_recovery_case", metadata: {} }).catch(() => undefined);
      }
      res.status(409).json(NOT_READY); return;
    }
    // release the claim so the same approval can be retried; if the account number already moved, finish is retried by the next attempt
    if (claimed) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase as any).rpc("abort_lost_number_completion", { p_case_id: claimed.caseId, p_user_id: claimed.userId }).then(() => undefined, () => undefined);
    }
    res.status(502).json({ error: "We couldn't finish just now. Nothing has been lost. Please try again in a few minutes.", code: "LOST_NUMBER_RETRY" });
  }
});

export default router;
