import { supabase } from "./supabase";
import { getBoundDevice } from "./deviceBinding";
import { getProof } from "./pinService";
import { approvalStillUsable, recordCompetingRequest } from "./recoveryPolicy";

// ── Controlled account recovery ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Founder-approved rule: a phone code alone must never reset the PIN of an account whose device was established by THAT SAME phone code (a SIM-swapper's new phone looks exactly like that).
// Such a request becomes a recovery case which a different, authorised person must approve (see migration 20261108130000 and routes/admin.ts). No approval means no PIN reset.
// A device bound BEFORE this sign-in (the customer's own, established phone) keeps the normal OTP-confirmed reset.
export const DEVICE_ESTABLISHED_TOLERANCE_MS = 2 * 60_000;       // binding happens in the same request as the code, a moment before its proof row is written

/** Was the currently bound device created/replaced by the phone code of THIS session? Pure so it can be tested exhaustively. */
export function wasDeviceEstablishedInSession(deviceActivatedAt: string | null | undefined, proofCreatedAt: string | null | undefined): boolean {
  if (!deviceActivatedAt) return true;                      // unknown -> treat as new (fail closed)
  if (!proofCreatedAt) return true;                         // no record of when the sign-in began -> fail closed
  const device = new Date(deviceActivatedAt).getTime(), proof = new Date(proofCreatedAt).getTime();
  if (!Number.isFinite(device) || !Number.isFinite(proof)) return true;
  return device >= proof - DEVICE_ESTABLISHED_TOLERANCE_MS;
}

export async function deviceEstablishedBySession(userId: string, sessionId: string | null): Promise<{ established: boolean; deviceId: string | null }> {
  const bound = await getBoundDevice(userId);
  if (!bound) return { established: true, deviceId: null };
  const proof = sessionId ? await getProof(sessionId) : null;
  const created = proof && proof.user_id === userId ? proof.created_at : null;
  if (wasDeviceEstablishedInSession(bound.activated_at, created)) return { established: true, deviceId: bound.device_id };
  // FG-36 (2026-12-03): age is not trust. A SIM-swapper who signed in once could sign in AGAIN with a second code, and the same new phone then looked "established".
  // A device keeps the code-confirmed reset only if the customer's Login PIN has been proven on it; otherwise it is still treated as newly established (recovery review).
  return { established: !(await loginPinProvenOnDevice(userId, bound.device_id)), deviceId: bound.device_id };
}

/** True only if some session of this customer has a server-side Login PIN proof tied to this exact device. Any lookup error answers false (fail closed). */
export async function loginPinProvenOnDevice(userId: string, deviceId: string): Promise<boolean> {
  const { data, error } = await supabase.from("auth_session_proofs").select("pin_verified_at").eq("user_id", userId).eq("device_id", deviceId);
  if (error) return false;
  return ((data ?? []) as { pin_verified_at: string | null }[]).some(r => !!r.pin_verified_at);
}

export type RecoveryOpenOutcome = { outcome: "opened" | "existing"; caseId: string; status: string } | { outcome: "recently_rejected" } | { outcome: "error" };

export async function openRecoveryCase(p: { userId: string; kind: "forgot_pin" | "lost_number" | "forgot_transaction_pin"; sessionId: string | null; deviceId: string | null; established: boolean; adminUserId?: string | null }): Promise<RecoveryOpenOutcome> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("open_account_recovery_case", { p_user_id: p.userId, p_kind: p.kind, p_session_id: p.sessionId, p_device_id: p.deviceId, p_established: p.established, p_admin: p.adminUserId ?? null });
  if (error || !data) return { outcome: "error" };
  const d = data as { outcome: string; case_id?: string; status?: string };
  // The database keeps ONE open case per customer and kind. A second phone asking is recorded on that case, which blocks its approval: asking first never decides who gets access.
  if (d.outcome === "existing" && !p.adminUserId && !(await recordCompetingRequest(String(d.case_id), p.deviceId))) return { outcome: "error" };
  if (d.outcome === "opened" || d.outcome === "existing") return { outcome: d.outcome, caseId: String(d.case_id), status: String(d.status) };
  if (d.outcome === "recently_rejected") return { outcome: "recently_rejected" };
  return { outcome: "error" };
}

/** The customer's open APPROVED case that can still be used (the database re-checks everything when it is consumed). */
export async function findApprovedCase(userId: string, kind: "forgot_pin" | "lost_number" | "forgot_transaction_pin" = "forgot_pin"): Promise<{ id: string; deviceId: string | null } | null> {
  const { data } = await supabase.from("account_recovery_cases").select("id, device_id, approval_valid_until").eq("user_id", userId).eq("kind", kind).eq("status", "approved").maybeSingle();
  const row = data as { id: string; device_id: string | null; approval_valid_until: string | null } | null;
  if (!row || !row.approval_valid_until || new Date(row.approval_valid_until).getTime() < Date.now()) return null;
  return { id: row.id, deviceId: row.device_id };
}

export type RecoveryCompleteOutcome = "completed" | "already_completed" | "not_found" | "not_approved" | "expired" | "wrong_device" | "verification_incomplete" | "error";
export async function completeRecoveryCase(caseId: string, userId: string, deviceId: string | null): Promise<RecoveryCompleteOutcome> {
  const usable = await approvalStillUsable(caseId);                       // recovery policy: evidence recorded and no competing phone, re-checked at the moment of use
  if (usable !== "usable") return usable;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("complete_account_recovery_case", { p_case_id: caseId, p_user_id: userId, p_device_id: deviceId });
  if (error || !data) return "error";
  return (data as { outcome: RecoveryCompleteOutcome }).outcome;
}

/** The PIN could not be replaced after the case was consumed: give the customer their approval back (it is still bound by its 24-hour validity). */
export async function reopenCompletedCase(caseId: string): Promise<void> {
  await supabase.from("account_recovery_cases").update({ status: "approved", completed_at: null }).eq("id", caseId).eq("status", "completed");
}
