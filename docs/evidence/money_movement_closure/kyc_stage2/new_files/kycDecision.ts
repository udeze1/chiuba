import { supabase } from "./supabase";
import { emitEvent } from "./events";

// Stage 2 (FI-013, FI-026, OW-69): ONE authoritative way to change a customer's KYC tier and status.
// Every route that grants, holds, approves or rejects a KYC tier calls applyKycDecision(). When the database function `apply_kyc_decision` is installed it does the whole decision
// (both tables and the audit row) in ONE transaction, idempotently. When the function is not installed yet (Chiuba-dev today: migration 20261118100000 awaits approval) the same
// result is produced by a CHECKED sequential fallback: every write's error is read, a failure is returned (never swallowed), and a half-applied state is repaired on the retry.
// The fallback is NOT atomic across tables; it exists so the routes never report success over a failed write while the migration is pending. Remove it once the function is installed.

export type KycAction = "verify_cleared" | "sanctions_hold" | "approve" | "reject" | "sync_profile";
export type KycDecisionInput = { userId: string; action: KycAction; tier: number | null; actor: string | null; notes: string | null; key: string };
export type KycDecisionResult =
  | { kind: "ok"; changed: boolean; replayed: boolean; outcome: string; tierAfter: number | null; statusAfter: string | null; via: "function" | "legacy" }
  | { kind: "diverged"; outcome: "diverged_needs_sync"; via: "function" | "legacy" }
  | { kind: "error"; message: string };

const ORG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function functionMissing(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(error.message ?? ""));
}

/** Stage 2 decision D-S2-1 (pending founder confirmation): the non-atomic fallback runs only when APP_ENV is exactly "development" and NODE_ENV is not "production". Fail closed otherwise. */
export function nonAtomicFallbackAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.APP_ENV === "development" && env.NODE_ENV !== "production";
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
        // The checked fallback is NOT atomic across tables, so it is available only where the environment is explicitly development. Anywhere else (production, staging, unset) a missing
        // function is a loud, fail-closed refusal: no identity decision is made without the database transaction.
        if (!nonAtomicFallbackAllowed()) {
          kycAlert("apply_kyc_decision is not installed and the non-atomic fallback is refused outside development; no decision was made", { userId: p.userId, action: p.action });
          return { kind: "error", message: "the atomic KYC decision function is not installed" };
        }
        return legacyDecision(p, orgId);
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

// ── CHECKED fallback (function not installed) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function legacyDecision(p: KycDecisionInput, orgId: string): Promise<KycDecisionResult> {
  const fail = (what: string, e: { message?: string } | null | undefined): KycDecisionResult => { kycAlert(`${what} (fallback path)`, { userId: p.userId, action: p.action, message: e?.message }); return { kind: "error", message: e?.message ?? what }; };
  const [{ data: k, error: kErr }, { data: pr, error: pErr }] = await Promise.all([
    supabase.from("kyc_profiles").select("kyc_tier, kyc_status").eq("user_id", p.userId).maybeSingle(),
    supabase.from("profiles").select("kyc_tier, kyc_status").eq("user_id", p.userId).maybeSingle(),
  ]);
  if (kErr) return fail("could not read kyc_profiles", kErr);
  if (pErr) return fail("could not read profiles", pErr);
  const kTier = (k as { kyc_tier?: number } | null)?.kyc_tier ?? 0; const kStatus = (k as { kyc_status?: string } | null)?.kyc_status ?? "not_started";
  const pTier = (pr as { kyc_tier?: number } | null)?.kyc_tier ?? 0;
  const now = new Date().toISOString();
  const writeBoth = async (tier: number | null, status: string, extra: Record<string, unknown> = {}): Promise<KycDecisionResult | null> => {
    const kRow: Record<string, unknown> = { user_id: p.userId, kyc_status: status, submitted_at: now, ...extra }; const pRow: Record<string, unknown> = { kyc_status: status };
    if (tier !== null) { kRow.kyc_tier = tier; pRow.kyc_tier = tier; }
    const a = await supabase.from("kyc_profiles").upsert(kRow); if (a.error) return fail("kyc_profiles write failed", a.error);
    const b = await supabase.from("profiles").update(pRow).eq("user_id", p.userId); if (b.error) return fail("profiles write failed (kyc_profiles already changed; retry repairs it)", b.error);
    return null;
  };
  if (p.action === "verify_cleared") {
    if (kTier >= 1 && pTier >= 1) return { kind: "ok", changed: false, replayed: false, outcome: "already_verified", tierAfter: kTier, statusAfter: kStatus, via: "legacy" };
    if (kTier >= 1 && pTier < 1) {   // the retry that the old route could never do: repair the copy from the record
      const b = await supabase.from("profiles").update({ kyc_tier: kTier, kyc_status: kStatus }).eq("user_id", p.userId); if (b.error) return fail("profiles repair failed", b.error);
      return { kind: "ok", changed: false, replayed: false, outcome: "profile_repaired", tierAfter: kTier, statusAfter: kStatus, via: "legacy" };
    }
    const err = await writeBoth(1, "tier1_verified", { approved_at: now }); if (err) return err;
    return { kind: "ok", changed: true, replayed: false, outcome: "applied", tierAfter: 1, statusAfter: "tier1_verified", via: "legacy" };
  }
  if (p.action === "sanctions_hold") { const err = await writeBoth(null, "sanctions_review"); if (err) return err; return { kind: "ok", changed: kStatus !== "sanctions_review", replayed: false, outcome: "applied", tierAfter: kTier, statusAfter: "sanctions_review", via: "legacy" }; }
  if (p.action === "approve") {
    if (!p.actor || ![1, 2, 3].includes(p.tier ?? 0)) return { kind: "error", message: "approve needs an actor and a tier of 1, 2 or 3" };
    const err = await writeBoth(p.tier, "approved", { approved_at: now }); if (err) return err;
    const a = await supabase.from("kyc_actions").insert({ kyc_id: p.userId, org_id: orgId, action_type: "approve", actor_id: p.actor, notes: p.notes }); if (a.error) return fail("audit row write failed", a.error);
    return { kind: "ok", changed: true, replayed: false, outcome: "applied", tierAfter: p.tier, statusAfter: "approved", via: "legacy" };
  }
  if (p.action === "reject") {
    if (!p.actor || !p.notes || p.notes.trim().length < 5) return { kind: "error", message: "reject needs an actor and written notes" };
    const err = await writeBoth(null, "rejected", { rejected_at: now, rejection_reason: p.notes }); if (err) return err;
    const a = await supabase.from("kyc_actions").insert({ kyc_id: p.userId, org_id: orgId, action_type: "reject", actor_id: p.actor, notes: p.notes }); if (a.error) return fail("audit row write failed", a.error);
    return { kind: "ok", changed: true, replayed: false, outcome: "applied", tierAfter: kTier, statusAfter: "rejected", via: "legacy" };
  }
  return { kind: "error", message: `action ${p.action} needs the database function` };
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
export async function recordIdentityEvidence(p: { userId: string; type: "BVN" | "NIN"; valueHash: string; matchScore: number | null }): Promise<{ ok: true } | { ok: false; message: string }> {
  const table = p.type === "BVN" ? "bvn_checks" : "nin_checks"; const col = p.type === "BVN" ? "bvn_hash" : "nin_hash";
  const existing = await supabase.from(table).select("user_id").eq("user_id", p.userId).eq(col, p.valueHash).limit(1);
  if (existing.error) return { ok: false, message: existing.error.message };
  if ((existing.data ?? []).length === 0) {
    const ins = await supabase.from(table).insert({ user_id: p.userId, [col]: p.valueHash, match_score: p.matchScore, provider: "vfd", status: "verified" });
    if (ins.error) return { ok: false, message: ins.error.message };
  }
  const upd = await supabase.from("profiles").update({ [col]: p.valueHash }).eq("user_id", p.userId);
  if (upd.error) return { ok: false, message: upd.error.message };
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
