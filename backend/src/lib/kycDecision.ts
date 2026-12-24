import { supabase } from "./supabase";
import { emitEvent } from "./events";

// Stage 2 (FI-013, FI-026, OW-69): ONE authoritative way to change a customer's KYC tier and status.
// Every route that grants, holds, approves or rejects a KYC tier calls applyKycDecision(), which calls the database function `apply_kyc_decision`: both tables and the audit row change in
// ONE transaction, idempotently (installed on Chiuba-dev by migration 20261118100000). A-11 (2026-11-30): the development-only non-atomic fallback that existed while the function was
// pending has been REMOVED. If the function is unavailable the decision fails closed in every environment.

export type KycAction = "verify_cleared" | "sanctions_hold" | "approve" | "reject" | "sync_profile";
export type KycDecisionInput = { userId: string; action: KycAction; tier: number | null; actor: string | null; notes: string | null; key: string };
export type KycDecisionResult =
  | { kind: "ok"; changed: boolean; replayed: boolean; outcome: string; tierAfter: number | null; statusAfter: string | null; via: "function" }
  | { kind: "diverged"; outcome: "diverged_needs_sync"; via: "function" }
  | { kind: "error"; message: string };

const ORG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function functionMissing(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(error.message ?? ""));
}

/** A loud, searchable log line for operators. There is no alert channel yet (KYC-17); this is the line an alert will key on. */
export function kycAlert(what: string, detail: Record<string, unknown>): void {
  console.error(`[KYC_DECISION][ALERT] ${what}`, detail);
}

export async function applyKycDecision(p: KycDecisionInput): Promise<KycDecisionResult> {
  const orgId = process.env.CHIUBA_ORG_ID ?? "";
  if (!ORG_UUID.test(orgId)) {
    kycAlert("CHIUBA_ORG_ID is not a uuid; no KYC decision can be recorded", { userId: p.userId, action: p.action });
    return { kind: "error", message: "organisation id is not a uuid" };
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("apply_kyc_decision", {
      p_user_id: p.userId, p_action: p.action, p_tier: p.tier, p_actor: p.actor, p_org_id: orgId, p_notes: p.notes, p_idempotency_key: p.key,
    });
    if (error) {
      if (functionMissing(error)) {
        // A-11: there is no other way to make a KYC decision. A missing function is a loud, fail-closed refusal in EVERY environment: nothing is written, no event is emitted, no reward starts.
        kycAlert("apply_kyc_decision is not installed; no decision was made (there is no fallback)", { userId: p.userId, action: p.action });
        return { kind: "error", message: "the atomic KYC decision function is not installed" };
      }
      kycAlert("apply_kyc_decision failed; nothing was changed", { userId: p.userId, action: p.action, code: error.code });
      return { kind: "error", message: error.message ?? "apply_kyc_decision failed" };
    }
    const d = (data ?? {}) as { replayed?: boolean; changed?: boolean; outcome?: string; tier_after?: number | null; status_after?: string | null };
    if (d.outcome === "diverged_needs_sync") {
      kycAlert("the verification record and the profile copy disagree; no success was reported", { userId: p.userId, action: p.action });
      return { kind: "diverged", outcome: "diverged_needs_sync", via: "function" };
    }
    return { kind: "ok", changed: d.replayed === true ? false : d.changed === true, replayed: d.replayed === true, outcome: d.outcome ?? (d.replayed ? "replayed" : "applied"), tierAfter: d.tier_after ?? null, statusAfter: d.status_after ?? null, via: "function" };
  } catch (err) {
    kycAlert("apply_kyc_decision threw", { userId: p.userId, action: p.action, message: (err as Error).message });
    return { kind: "error", message: (err as Error).message };
  }
}

// ── Events: at most one per user and type (FI-026). The existing events table is the source of truth; events.ts is unchanged. ───────────────────────────────────────────────
// Returns true when THIS call emitted. A failed lookup emits nothing (a later pass repairs a missing event; a second event is never created by guesswork).
export async function emitEventOnce(userId: string, eventType: string, payload: Record<string, unknown>, initiatedBy: string, source: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("events").select("id").eq("aggregate_id", userId).eq("event_type", eventType).limit(1);
    if (error) { kycAlert("event lookup failed; the event was not emitted", { userId, eventType, message: error.message }); return false; }
    if ((data ?? []).length > 0) return false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await emitEvent({ eventType: eventType as any, aggregateId: userId, aggregateType: "user", payload, initiatedBy, source });
    return true;
  } catch (err) {
    // A database uniqueness rule (proposed migration events_identity_once_per_user) refusing a second identity event means another request already recorded it: that is the intended outcome, not a failure.
    if (/duplicate key|23505|events_identity_once/i.test((err as Error).message ?? "")) return false;
    kycAlert("event emission failed", { userId, eventType, message: (err as Error).message });
    return false;
  }
}

// ── Identity evidence writes (checked, idempotent): the check row and the hash on the profile ───────────────────────────────────────────────────────────────────────────────
// Stage 3 (Batch 5): the profile hash columns are protected by a database trigger, so the evidence row AND the profile hash are written together by ONE database function (record_identity_evidence),
// never by a direct profile update. hashVersion 1 = legacy unkeyed hash; 2+ = keyed (dormant until a production key exists). Fails closed: if the function is not installed nothing is written.
export async function recordIdentityEvidence(p: { userId: string; type: "BVN" | "NIN"; valueHash: string; hashVersion?: number; matchScore: number | null }): Promise<{ ok: true } | { ok: false; message: string }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("record_identity_evidence", { p_user_id: p.userId, p_type: p.type, p_hash: p.valueHash, p_version: p.hashVersion ?? 1, p_match_score: p.matchScore });
  if (error) return { ok: false, message: error.message };
  if ((data as { outcome?: string } | null)?.outcome !== "recorded") return { ok: false, message: "identity evidence was not recorded" };
  return { ok: true };
}

/** complete = the KYC decision AND the identity evidence of an already-verified customer are both in place (nothing left to finish); tier = the recorded tier. null = could not be read. */
export async function kycStepComplete(userId: string): Promise<{ complete: boolean; tier: number } | null> {
  const [k, pr] = await Promise.all([
    supabase.from("kyc_profiles").select("kyc_tier, kyc_status").eq("user_id", userId).maybeSingle(),
    supabase.from("profiles").select("bvn_hash, nin_hash").eq("user_id", userId).maybeSingle(),
  ]);
  if (k.error || pr.error) return null;
  const row = k.data as { kyc_tier?: number; kyc_status?: string } | null; const prof = pr.data as { bvn_hash?: string | null; nin_hash?: string | null } | null;
  const decided = !!row && ((row.kyc_tier ?? 0) >= 1 || ["sanctions_review", "approved", "rejected", "tier1_verified"].includes(row.kyc_status ?? ""));
  return { complete: decided && !!(prof?.bvn_hash || prof?.nin_hash), tier: row?.kyc_tier ?? 0 };
}
