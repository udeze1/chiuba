import crypto from "node:crypto";
import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { reportBookkeepingFailure } from "./bookkeeping";

// Founder (8 December 2026): a PREVIOUSLY verified email may serve as the separate confirmation channel if it is at least seven days old, reachable without the primary phone and independently verified.
// Counsel's confirmation is still required before this is production policy (lib/pinResetSafeguard.ts). Software can prove the age and that Auth holds it as confirmed; whether the customer can open it
// without the primary phone is asked and checked by the reviewer in person.
export const EMAIL_MIN_AGE_DAYS = 7;
export const EMAIL_CHANNEL = "verified_email";

export type EmailEligibility = { eligible: true; email: string; verifiedAt: string } | { eligible: false; reason: string };

/** The age comes from the durable "email_changed" event written only by the verified change flow. No record = not eligible. Throws on a lookup error (fail closed). */
export async function recoveryEmailEligibility(userId: string, requestOpenedAt: string): Promise<EmailEligibility> {
  const { data: auth, error } = await supabase.auth.admin.getUserById(userId);
  if (error || !auth?.user) throw new Error(`account lookup failed: ${error?.message ?? "no user"}`);
  const email = (auth.user.email ?? "").toLowerCase();
  if (!email || email.endsWith("@chiuba.local") || !auth.user.email_confirmed_at) return { eligible: false, reason: "There is no confirmed email on this account." };
  const events = await supabase.from("events").select("created_at, payload").eq("aggregate_id", userId).eq("event_type", "email_changed").order("created_at", { ascending: false }).limit(1);
  if (events.error) throw new Error(`email history lookup failed: ${events.error.message}`);
  const latest = ((events.data ?? []) as { created_at: string; payload: { verified?: boolean } | null }[])[0];
  if (!latest || latest.payload?.verified !== true) return { eligible: false, reason: "There is no record of when this email was verified by the customer." };
  const age = new Date(requestOpenedAt).getTime() - new Date(latest.created_at).getTime();
  if (!(age >= EMAIL_MIN_AGE_DAYS * 86_400_000)) return { eligible: false, reason: `This email was verified less than ${EMAIL_MIN_AGE_DAYS} days before the request.` };
  return { eligible: true, email, verifiedAt: latest.created_at };
}

// FG-38 (founder-approved batch E1, 9 December 2026). The verified-change event is the ONLY evidence recoveryEmailEligibility() accepts. emitEvent() does NOT throw when its insert fails: it logs, raises a general
// bookkeeping alert and returns an event with no id. A caller that only catches exceptions therefore lost the event without noticing, and the email could never become eligible. This records the event and CHECKS the answer.
// A failed insert may nevertheless have committed (a lost answer), so before the one retry the history is READ: if the event is already there nothing is written again (no duplicate history); if the read itself fails the
// retry is NOT made (it could duplicate) and the failure is reported. Nothing is written except for a change the caller has just proved (it runs only after the code and the address were verified); there is no back-fill,
// and the provider's confirmed-email flag is never consulted. The eligibility rule and its seven days are untouched.
export type VerifiedEmailEventOutcome = "recorded" | "already_recorded" | "unrecorded";
export async function recordVerifiedEmailChange(userId: string, opts: { sinceIso: string; attempts?: number }): Promise<VerifiedEmailEventOutcome> {
  const attempts = Math.max(1, opts.attempts ?? 2);
  let detail = "";
  for (let i = 1; i <= attempts; i++) {
    try {
      const ev = await emitEvent({ eventType: "email_changed", aggregateId: userId, aggregateType: "user", payload: { verified: true }, initiatedBy: userId, source: "auth" });
      if (ev && (ev as { id?: unknown }).id) return "recorded";
      detail = "the insert reported a failure";
    } catch (err) { detail = `the write threw: ${err instanceof Error ? err.message : String(err)}`; }
    // look before trying again: a failed answer may hide a committed insert
    try {
      const seen = await supabase.from("events").select("id").eq("aggregate_id", userId).eq("event_type", "email_changed").gte("created_at", opts.sinceIso).limit(1);
      if (seen.error) { detail += `; the history could not be read (${seen.error.message}), so it was not retried`; break; }
      if ((seen.data ?? []).length > 0) return "already_recorded";
    } catch (err) { detail += `; the history could not be read (${err instanceof Error ? err.message : String(err)}), so it was not retried`; break; }
  }
  reportBookkeepingFailure({
    operation: "email_changed.verified_event", moneyMoved: false, next: "needs_reconciliation", entityType: "user", entityId: userId,
    detail: `the verified email change was applied but its verification event is NOT recorded, so this email is not eligible for recovery until it is: ${detail}`,
  });
  return "unrecorded";
}

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const newContactCode = (): string => Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");
/** Bound to the case AND the requesting phone, so a code cannot be reused for another request or phone. */
export const contactCodeHash = (caseId: string, deviceId: string, code: string): string => crypto.createHash("sha256").update(`${caseId}:${deviceId}:${code.trim().toUpperCase()}`).digest("hex");
export const CONTACT_CODE_VALID_HOURS = 48;
export function contactCodeMatches(stored: unknown, caseId: string, deviceId: string, code: unknown, now: number = Date.now()): boolean {
  const issued = new Date(String((stored as { issuedAt?: unknown } | null)?.issuedAt ?? "")).getTime();
  if (!(now - issued <= CONTACT_CODE_VALID_HOURS * 3_600_000)) return false;
  const hash = (stored as { hash?: unknown } | null)?.hash;
  if (typeof hash !== "string" || typeof code !== "string") return false;
  const a = Buffer.from(hash), b = Buffer.from(contactCodeHash(caseId, deviceId, code));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
