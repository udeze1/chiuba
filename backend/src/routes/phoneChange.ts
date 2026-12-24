import { Router } from "express";
import crypto from "node:crypto";
import { supabase } from "../lib/supabase";
import { authMiddleware } from "../middleware/auth";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
import { requirePinVerified } from "../middleware/requirePinVerified";
import { emitEvent } from "../lib/events";
import { writeAuditLog } from "../lib/compliance";
import { parseNigerianMobile, phoneRejectionMessage, toBareInternational, legacyPhoneForms } from "../lib/phone";
import { isMockOtpEnabled, MOCK_OTP_CODE } from "../lib/otpMode";
import { sessionIdOf, sessionPinState } from "../lib/pinService";
import { consumeAllowance } from "../lib/attemptGuard";
import { startPhoneChange, confirmPhoneChange } from "../lib/phoneChangeOtp";
import { notificationProviders } from "../lib/notificationProviders";

// ── Changing the phone number (/auth/phone-change/*) ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Every step needs: a signed-in session, the bound device's signature, and the account PIN verified on the server for this session. Then:
//   1. a phone code to the CURRENT number accepted in the last 10 minutes (the normal sign-in code; proves the customer still holds the old number),
//   2. a request for the new number, which sends a code to the NEW number only,
//   3. that code, after which ONE atomic database function changes the number, writes the audit record, re-arms the existing 24-hour new-device outflow restriction and starts
//      a 24-hour cooldown before another change.
// The old number is told about the request and the change. If the old number is not available the change is refused: there is no bypass (identity recovery is a separate process).
// A number that already belongs to someone else gets the SAME answer as a free one (no confirmation that an account exists) but no code is ever sent.
const router = Router();
const guards = [authMiddleware, requireBoundDevice, requireDeviceSignature, requirePinVerified];
const EXPIRY_MS = 10 * 60_000, MAX_ATTEMPTS = 5, COOLDOWN_MS = 24 * 3600_000;
const GENERIC_BAD_CODE = { error: "That code didn't work or has expired. Please request a new one.", code: "PHONE_CODE_INVALID" };

async function alertOldNumber(oldPhone: string, message: string) {
  await notificationProviders.sendSMS({ phoneNumber: oldPhone, message }).catch(e => console.error("[PHONE_CHANGE] old-number alert failed:", (e as Error).message));
}

router.post("/request", ...guards, async (req, res) => {
  try {
    const userId = req.userId!, sid = sessionIdOf(req.headers.authorization);
    const parsed = parseNigerianMobile((req.body as { newPhone?: unknown })?.newPhone);
    if (!parsed.ok) { res.status(400).json({ error: phoneRejectionMessage(parsed.reason), code: "PHONE_INVALID", reason: parsed.reason }); return; }
    const newPhone = parsed.e164;

    const state = await sessionPinState(userId, sid);
    if (!state.otpFresh) { res.status(403).json({ error: "Please confirm your current number with a code first.", code: "FRESH_OTP_REQUIRED" }); return; }

    const { data: me } = await supabase.from("users").select("phone_number").eq("id", userId).maybeSingle();
    const oldPhone = (me as { phone_number?: string } | null)?.phone_number;
    if (!oldPhone) { res.status(409).json({ error: "We couldn't find your account details.", code: "ACCOUNT_NOT_READY" }); return; }
    if (oldPhone === newPhone) { res.status(400).json({ error: "That is already your number.", code: "PHONE_UNCHANGED" }); return; }

    const { data: recent } = await supabase.from("phone_change_requests").select("completed_at").eq("user_id", userId).eq("status", "completed").order("completed_at", { ascending: false }).limit(1).maybeSingle();
    const doneAt = (recent as { completed_at?: string } | null)?.completed_at;
    if (doneAt && Date.now() - new Date(doneAt).getTime() < COOLDOWN_MS) {
      const retry = Math.ceil((new Date(doneAt).getTime() + COOLDOWN_MS - Date.now()) / 1000);
      res.setHeader("Retry-After", String(retry));
      res.status(429).json({ error: "You changed your number recently. For your security, you can change it again after 24 hours.", code: "PHONE_CHANGE_COOLDOWN", retryAfterSeconds: retry }); return;
    }

    const perUser = await consumeAllowance(`phonechange-req-user:${userId}`, 3600_000, 3);
    const perNumber = await consumeAllowance(`phonechange-req-num:${newPhone}`, 3600_000, 3);
    if (!perUser.allowed || !perNumber.allowed) {
      const retry = Math.max(perUser.retryAfterSeconds, perNumber.retryAfterSeconds); res.setHeader("Retry-After", String(retry));
      res.status(429).json({ error: "Too many requests. Please try again later.", code: "PHONE_CHANGE_LIMIT", retryAfterSeconds: retry }); return;
    }

    const expiresAt = new Date(Date.now() + EXPIRY_MS).toISOString();
    const neutral = () => res.json({ success: true, requestId: crypto.randomUUID(), expiresAt, ...(isMockOtpEnabled() ? { mockOtp: MOCK_OTP_CODE } : {}) });          // same answer whether or not the number is free; nothing was sent

    const { data: holder } = await supabase.from("users").select("id").in("phone_number", legacyPhoneForms(newPhone)).neq("id", userId).limit(1).maybeSingle();
    if (holder) { neutral(); return; }

    const mock = isMockOtpEnabled();
    if (!mock && process.env.PHONE_CHANGE_NATIVE_VERIFIED !== "true") {
      res.status(503).json({ error: "Changing your number isn't available right now.", code: "PHONE_CHANGE_UNAVAILABLE" }); return;
    }

    await supabase.from("phone_change_requests").update({ status: "cancelled" }).eq("user_id", userId).in("status", ["pending", "confirmed"]);
    const { data: row, error: insErr } = await supabase.from("phone_change_requests")
      .insert({ user_id: userId, old_phone: oldPhone, new_phone: newPhone, via: mock ? "mock" : "supabase", session_id: sid, expires_at: expiresAt }).select("id").single();
    if (insErr || !row) {
      if ((insErr as { code?: string } | null)?.code === "23505") { neutral(); return; }          // someone else is mid-change to this number: same neutral answer
      throw new Error(insErr?.message ?? "could not record the request");
    }
    const requestId = (row as { id: string }).id;

    if (!mock) {
      const token = req.headers.authorization!.replace("Bearer ", "");
      const sent = await startPhoneChange(token, toBareInternational(newPhone));
      if (!sent) { await supabase.from("phone_change_requests").update({ status: "cancelled" }).eq("id", requestId); res.status(502).json({ error: "We couldn't send the code. Please try again.", code: "PHONE_CODE_NOT_SENT" }); return; }
    }

    await writeAuditLog({ action: "phone_change_requested", userId, entityId: requestId, entityType: "phone_change_request", metadata: { via: mock ? "mock" : "supabase", ip: req.ip ?? null } });
    alertOldNumber(oldPhone, "Chiuba: a request was made to change the phone number on your account. If this wasn't you, contact Chiuba support immediately.").catch(() => undefined);
    res.json({ success: true, requestId, expiresAt, ...(mock ? { mockOtp: MOCK_OTP_CODE } : {}) });
  } catch (err) {
    console.error("[PHONE_CHANGE] request failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "We couldn't start the change just now. Please try again.", code: "PHONE_CHANGE_ERROR" });
  }
});

router.post("/verify", ...guards, async (req, res) => {
  try {
    const userId = req.userId!;
    const { requestId, otp } = (req.body ?? {}) as { requestId?: unknown; otp?: unknown };
    if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId) || typeof otp !== "string" || !/^\d{6}$/.test(otp)) { res.status(400).json(GENERIC_BAD_CODE); return; }

    const { data: reqRow } = await supabase.from("phone_change_requests").select("id, new_phone, old_phone, status, via, attempts, expires_at").eq("id", requestId).eq("user_id", userId).maybeSingle();
    const r = reqRow as { id: string; new_phone: string; old_phone: string; status: string; via: "mock" | "supabase"; attempts: number; expires_at: string } | null;
    if (!r) { res.status(400).json(GENERIC_BAD_CODE); return; }
    if (r.status === "completed") { res.json({ success: true, phone: r.new_phone }); return; }                      // a repeat of a finished change is harmless
    if (r.status !== "pending" && r.status !== "confirmed") { res.status(400).json(GENERIC_BAD_CODE); return; }
    if (new Date(r.expires_at).getTime() < Date.now()) { await supabase.from("phone_change_requests").update({ status: "expired" }).eq("id", r.id); res.status(400).json(GENERIC_BAD_CODE); return; }

    if (r.status === "pending") {
      const attempts = r.attempts + 1;
      await supabase.from("phone_change_requests").update(attempts >= MAX_ATTEMPTS ? { attempts, status: "cancelled" } : { attempts }).eq("id", r.id);
      if (attempts > MAX_ATTEMPTS) { res.status(400).json(GENERIC_BAD_CODE); return; }
      const ok = r.via === "mock"
        ? (isMockOtpEnabled() && otp === MOCK_OTP_CODE)
        : (process.env.PHONE_CHANGE_NATIVE_VERIFIED === "true" && await confirmPhoneChange(req.headers.authorization!.replace("Bearer ", ""), toBareInternational(r.new_phone), otp));
      if (!ok) { res.status(400).json(GENERIC_BAD_CODE); return; }
      await supabase.from("phone_change_requests").update({ status: "confirmed", confirmed_at: new Date().toISOString() }).eq("id", r.id);
    }

    // the code was right: finish in ONE database step (idempotent, so a retry after any failure completes the change)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: rpc, error } = await (supabase as any).rpc("complete_phone_change", { p_request_id: r.id, p_user_id: userId });
    if (error) throw new Error(error.message);
    const outcome = (rpc as { outcome: string; retry_after?: string }).outcome;
    if (outcome === "cooldown") { res.status(429).json({ error: "You changed your number recently. For your security, you can change it again after 24 hours.", code: "PHONE_CHANGE_COOLDOWN" }); return; }
    if (outcome === "unavailable") { res.status(409).json({ error: "That number can't be used. Please try a different one.", code: "PHONE_UNAVAILABLE" }); return; }
    if (outcome !== "completed" && outcome !== "already_completed") { res.status(400).json(GENERIC_BAD_CODE); return; }

    if (r.via === "mock") {
      // development only: Supabase did not run the code check, so align the auth record. Phone and the synthetic sign-in email move TOGETHER (probed on Chiuba-dev), otherwise the old
      // synthetic email would stay behind and block whoever receives the old number next. A real (non-synthetic) email is never touched.
      const bare = toBareInternational(r.new_phone);
      const { data: cur } = await supabase.auth.admin.getUserById(userId);
      await supabase.auth.admin.updateUserById(userId, { phone: bare, phone_confirm: true, ...(cur?.user?.email?.endsWith("@chiuba.local") ? { email: `${bare}@chiuba.local`, email_confirm: true } : {}) });
    }
    if (outcome === "completed") {
      emitEvent({ eventType: "phone_changed", aggregateId: userId, aggregateType: "user", payload: {}, initiatedBy: userId, source: "auth" }).catch(e => console.error("[EVENTS] phone_changed failed:", (e as Error).message));
      alertOldNumber(r.old_phone, "Chiuba: the phone number on your account was just changed. If this wasn't you, contact Chiuba support immediately.").catch(() => undefined);
    }
    res.json({ success: true, phone: r.new_phone });
  } catch (err) {
    console.error("[PHONE_CHANGE] verify failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "We couldn't finish the change just now. Please try again.", code: "PHONE_CHANGE_ERROR" });
  }
});

export default router;
