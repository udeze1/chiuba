import { supabase } from "./supabase";
import { getBoundDevice } from "./deviceBinding";

// ── The founder-approved account recovery policy (3 December 2026), enforced at the application boundary ─────────────────────────────────────────────────
// "No account-recovery case may be approved unless the reviewer can genuinely verify the customer's identity and independently confirm through a separate contact channel
// that the customer initiated the request." Also: the requesting phone is identified, the reviewer sees which phone receives access, competing requests block approval,
// and phone number, SMS code, being first, an assumed photo comparison or a newly added email never qualify.
//
// DATABASE LIMITS (no migration authorised): one open case per customer and kind; evidence and competing requests are kept in the case's `checks` JSON (which is not append-only);
// the database decision function itself does not enforce this policy, so it holds only for decisions and completions that go through this application.

/** Ways of verifying identity the founder has accepted. A physical meeting may support identity verification (D4); it is NOT a contact channel. */
export const APPROVED_IDENTITY_METHODS: string[] = ["in_person_original_id"];
/**
 * Separate contact channels the founder has accepted for confirming that the customer started the request. NONE exists today: SMS, the phone number and push reach the phone in question, generated
 * addresses are not customer contacts, and a verified email channel has not been built or approved. While this list is empty NO recovery case can be approved or completed.
 * Adding a channel is a founder decision.
 */
export const APPROVED_CONTACT_CHANNELS: string[] = [];

export type RecoveryKind = "forgot_pin" | "lost_number" | "forgot_transaction_pin";

/** What a reviewer must attest before an approval is considered. No photo comparison: no usable identity photograph is held. */
export const REQUIRED_APPROVAL_CHECKS: Record<RecoveryKind, string[]> = {
  forgot_pin: ["identity_details_match"],
  forgot_transaction_pin: ["identity_details_match"],
  lost_number: ["identity_details_match", "ownership_proof"],
};

/** Keys in `checks` written only by the server; a reviewer's request can never set them. */
export const RESERVED_CHECK_KEYS = ["policy_evidence", "competing_requests", "identity_number_matches"];

export type CompetingRequest = { device_id: string | null; at: string };
export type PolicyCase = { id: string; user_id: string; kind: RecoveryKind; status: string; device_id: string | null; opened_at: string | null; checks: Record<string, unknown> | null };
export const POLICY_CASE_COLUMNS = "id, user_id, kind, status, device_id, opened_at, checks";

export type PolicyEvidence = { identityMethod: string; identityNotes: string; contactChannel: string; contactNotes: string; contactedAt: string; receivingDeviceId: string };
export type PolicyBlock = { code: "device_unidentified" | "competing_request" | "no_approved_channel" | "identity_evidence_required" | "contact_confirmation_required" | "device_confirmation_required"; message: string };

export function recordedCompetitors(c: Pick<PolicyCase, "checks" | "device_id">): CompetingRequest[] {
  const list = (c.checks as { competing_requests?: unknown } | null)?.competing_requests;
  return Array.isArray(list) ? (list as CompetingRequest[]).filter(r => !c.device_id || r.device_id !== c.device_id) : [];
}

/** Why another phone is competing for this account. Throws on a lookup error, so callers fail closed. */
export async function competitionFor(c: PolicyCase, opts: { includeBoundDevice: boolean }): Promise<string[]> {
  const reasons: string[] = [];
  if (recordedCompetitors(c).length > 0) reasons.push("another phone has also asked to recover this account");
  const { data, error } = await supabase.from("account_recovery_cases").select("id, device_id").eq("user_id", c.user_id).in("status", ["pending", "approved"]);
  if (error) throw new Error(`recovery case lookup failed: ${error.message}`);
  if (((data ?? []) as { id: string; device_id: string | null }[]).some(o => o.id !== c.id && (!o.device_id || o.device_id !== c.device_id))) reasons.push("another open recovery request for this account names a different or unknown phone");
  if (opts.includeBoundDevice && c.device_id) {
    const bound = await getBoundDevice(c.user_id);
    if (bound && bound.device_id !== c.device_id) reasons.push("the account is now signed in on a different phone from the one in this request");
  }
  return reasons;
}

const NOTE_MIN = 20, NOTE_MAX = 500;
/** A free-text note: long enough to say something, and never an identity or phone number. */
const usableNote = (v: unknown): v is string => typeof v === "string" && v.trim().length >= NOTE_MIN && v.trim().length <= NOTE_MAX && !/\d[\d\s-]{5,}\d/.test(v);

export function validateEvidence(c: PolicyCase, raw: unknown, now: number = Date.now()): { ok: true; evidence: PolicyEvidence } | { ok: false; block: PolicyBlock } {
  const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const no = (code: PolicyBlock["code"], message: string) => ({ ok: false as const, block: { code, message } });
  if (typeof e.identityMethod !== "string" || !APPROVED_IDENTITY_METHODS.includes(e.identityMethod) || !usableNote(e.identityNotes))
    return no("identity_evidence_required", "Record how identity was genuinely verified (an accepted method and a note of what was checked, without identity or phone numbers).");
  if (typeof e.contactChannel !== "string" || !APPROVED_CONTACT_CHANNELS.includes(e.contactChannel) || !usableNote(e.contactNotes))
    return no("contact_confirmation_required", "Record the independent confirmation received through an accepted separate contact channel.");
  const at = typeof e.contactedAt === "string" ? new Date(e.contactedAt).getTime() : NaN;
  const opened = c.opened_at ? new Date(c.opened_at).getTime() : NaN;
  if (!Number.isFinite(at) || at > now + 60_000 || !Number.isFinite(opened) || at < opened)
    return no("contact_confirmation_required", "The confirmation time must be after this request was made and not in the future.");
  if (typeof e.receivingDeviceId !== "string" || e.receivingDeviceId !== c.device_id)
    return no("device_confirmation_required", "Confirm the exact phone that will receive access.");
  return { ok: true, evidence: { identityMethod: e.identityMethod, identityNotes: (e.identityNotes as string).trim(), contactChannel: e.contactChannel, contactNotes: (e.contactNotes as string).trim(), contactedAt: new Date(at).toISOString(), receivingDeviceId: c.device_id! } };
}

/** Reasons no approval is possible whatever the reviewer records. Shown on the review screen and enforced on approval. */
export async function standingBlocks(c: PolicyCase): Promise<PolicyBlock[]> {
  const blocks: PolicyBlock[] = [];
  if (!c.device_id) blocks.push({ code: "device_unidentified", message: "This request does not identify the phone that made it, so it cannot be approved." });
  for (const r of await competitionFor(c, { includeBoundDevice: true })) blocks.push({ code: "competing_request", message: `Approval is blocked: ${r}.` });
  if (APPROVED_CONTACT_CHANNELS.length === 0) blocks.push({ code: "no_approved_channel", message: "No separate contact channel has been accepted yet, so independent confirmation cannot be recorded." });
  return blocks;
}

/** Checked again when an approval is about to be used: it must carry the policy evidence, and no other phone may be competing. */
export async function approvalStillUsable(caseId: string): Promise<"usable" | "verification_incomplete" | "error"> {
  try {
    const { data, error } = await supabase.from("account_recovery_cases").select(POLICY_CASE_COLUMNS).eq("id", caseId).maybeSingle();
    if (error) return "error";
    const c = data as PolicyCase | null;
    if (!c || c.status !== "approved") return "usable";                 // the database function decides every other state (not found, not approved, already completed)
    const stored = (c.checks as { policy_evidence?: unknown } | null)?.policy_evidence;
    if (!c.device_id || !validateEvidence(c, stored).ok) return "verification_incomplete";
    return (await competitionFor(c, { includeBoundDevice: false })).length > 0 ? "verification_incomplete" : "usable";
  } catch (err) { console.error("[RECOVERY] approval check failed:", err instanceof Error ? err.message : err); return "error"; }
}

/** Remember that a DIFFERENT phone asked for the same recovery while a case is open. Returns false if it could not be recorded. */
export async function recordCompetingRequest(caseId: string, deviceId: string | null): Promise<boolean> {
  const { data, error } = await supabase.from("account_recovery_cases").select(POLICY_CASE_COLUMNS).eq("id", caseId).maybeSingle();
  const c = data as PolicyCase | null;
  if (error || !c) return false;
  if (deviceId && c.device_id === deviceId) return true;                // the same phone asking again is not competition
  const list = ((c.checks as { competing_requests?: CompetingRequest[] } | null)?.competing_requests ?? []).slice(-19);
  if (list.some(r => r.device_id === deviceId)) return true;
  const next = { ...(c.checks ?? {}), competing_requests: [...list, { device_id: deviceId, at: new Date().toISOString() }] };
  const { data: written, error: writeError } = await supabase.from("account_recovery_cases").update({ checks: next }).eq("id", caseId).in("status", ["pending", "approved"]).select("id");
  return !writeError && !!written && (written as unknown[]).length === 1;
}
