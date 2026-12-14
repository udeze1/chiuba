import { supabase } from "./supabase";
import { emitSignal } from "./signals";

// Stage 3 completion / Area C (settled decision 2) and FD-06 (maker-checker): an UNPAID OBLIGATION OR A FAILED PAYMENT IS NOT, BY ITSELF, A PERSONAL DEFAULT.
// Whether a failure is the member's responsibility is a separate question with its own evidence and its own authority. This module holds the PURE rules and the append-only
// record; lib/attributionAuthority.ts holds who may do what (permissions, the routes' workflow, exemptions, member view).
//   classifyFailureCause   pure: what the evidence at a live failure site establishes. It never infers fault from the failure, and it NEVER charges a member on its own:
//                          a member-side indication is only an indication; responsibility needs a recorded, independently confirmed attribution.
//   deriveAttribution      pure: the effective cause of one subject from its append-only rows (record / confirm / resolve). Member responsibility needs a DIFFERENT person's
//                          confirmation with the required evidence; conflicting causes charge nothing until a reviewer resolves them.
//   record / load          the append-only table (supabase/migrations/20261103100000_failure_attributions.sql, WRITTEN, NOT APPLIED). Rows are never edited; a later
//                          attribution is a new row.
// Nothing here moves money or changes a balance, an obligation, an exemption or a score formula.

export const FAILURE_CAUSES = ["member", "provider", "platform", "maintenance", "account_restriction", "admin_action", "unresolved"] as const;
export type FailureCause = (typeof FAILURE_CAUSES)[number];
export type FailureEvidence = {
  source: "confirmed_attribution" | "provider_response" | "provider_webhook" | "ledger_error" | "admin_decision" | "maintenance_gate" | "account_state" | "member_action" | "none";
  detail?: string;                          // a short factual note, never personal or identity data
  providerCode?: string | null;             // the provider's own code when it gave one
  memberCausedProven?: boolean;             // an INDICATION of a member-side cause. It never charges by itself.
  confirmedAttribution?: boolean;           // set ONLY by lib/attributionAuthority.ts after a different authorised person confirmed a member-responsibility finding
};
export type FailureAttribution = { cause: FailureCause; basis: string; confirmed: boolean; chargesMember: boolean };

export function classifyFailureCause(e: FailureEvidence): FailureAttribution {
  switch (e.source) {
    case "maintenance_gate": return { cause: "maintenance", basis: "the platform was in maintenance mode", confirmed: true, chargesMember: false };
    case "admin_decision": return { cause: "admin_action", basis: "an administrator decided the outcome (e.g. a manual-review rejection)", confirmed: true, chargesMember: false };
    case "account_state": return { cause: "account_restriction", basis: "the account was restricted at the time", confirmed: true, chargesMember: false };
    case "ledger_error": return { cause: "platform", basis: "the platform's own ledger operation failed", confirmed: true, chargesMember: false };
    case "confirmed_attribution": return e.confirmedAttribution
      ? { cause: "member", basis: e.detail ?? "member responsibility confirmed by a second authorised person with evidence", confirmed: true, chargesMember: true }
      : { cause: "unresolved", basis: "no confirmed attribution", confirmed: false, chargesMember: false };
    case "member_action": return e.memberCausedProven
      ? { cause: "unresolved", basis: "a member-side indication exists; awaiting a recorded and independently confirmed attribution", confirmed: false, chargesMember: false }
      : { cause: "unresolved", basis: "a member action is involved but no member cause is established", confirmed: false, chargesMember: false };
    case "provider_response":
    case "provider_webhook":
      // A provider declining a payment can be the provider's fault OR the member's (wrong details, insufficient funds at the sending bank). The rejection
      // alone does not say which, so it is NOT assumed either way: unresolved, not charged, until an attribution establishes the cause.
      return e.memberCausedProven
        ? { cause: "unresolved", basis: "the provider declined and a member-side indication exists; awaiting a recorded and independently confirmed attribution", confirmed: false, chargesMember: false }
        : { cause: "unresolved", basis: `the provider reported a failure${e.providerCode ? ` (${e.providerCode})` : ""} without establishing whose cause it was`, confirmed: false, chargesMember: false };
    default: return { cause: "unresolved", basis: "no evidence of the cause", confirmed: false, chargesMember: false };
  }
}

/** The one question the signal sites ask. Unresolved and every system-side cause answer "no"; only a confirmed attribution answers "yes". */
export const chargesMember = (e: FailureEvidence): boolean => classifyFailureCause(e).chargesMember;

export type AttributionAction = "record" | "confirm" | "resolve";
export type SubjectType = "transaction" | "risk_flag" | "account_freeze";
export type AttributionRow = {
  transaction_id: string;                     // the subject id: a transaction id, or a risk-flag id / frozen user id for the other subject types
  subject_type?: SubjectType;
  action?: AttributionAction;                 // default "record"
  confirms_id?: number | null;                // a confirm row points at the record it confirms
  cause: FailureCause; basis: string; reason?: string | null; evidence: Record<string, unknown>;
  recorded_by: string | null; recorded_at: string; supersedes_id?: number | null; id?: number;
};

// Evidence required to establish each cause (non-empty; facts only; no identity numbers or secrets). One of the listed keys satisfies a cause, except "member", which needs all.
export const EVIDENCE_REQUIREMENTS: Record<FailureCause, { anyOf?: string[]; allOf?: string[]; note: string }> = {
  provider: { anyOf: ["provider_incident_ref", "provider_response_code"], note: "a provider incident reference or the provider response/status code with a timestamp" },
  platform: { anyOf: ["internal_error_ref"], note: "an internal error id or log reference for the failing operation" },
  maintenance: { anyOf: ["maintenance_window_id"], note: "the maintenance-window record covering the attempt" },
  account_restriction: { anyOf: ["restriction_record_id"], note: "the restriction record and its effective interval" },
  admin_action: { anyOf: ["admin_action_id"], note: "the admin decision/action id" },
  member: { allOf: ["independent_fact", "fact_source"], note: "a fact established independently of the failure (e.g. verified balance below the amount before the attempt) and where it came from" },
  unresolved: { note: "none (a placeholder)" },
};
const present = (e: Record<string, unknown> | undefined, k: string) => !!e && e[k] != null && String(e[k]).trim() !== "";
export function evidenceProblem(cause: FailureCause, evidence: Record<string, unknown> | undefined): string | null {
  const r = EVIDENCE_REQUIREMENTS[cause];
  if (r.allOf && !r.allOf.every(k => present(evidence, k))) return `${cause} cause needs: ${r.note} (keys: ${r.allOf.join(", ")})`;
  if (r.anyOf && !r.anyOf.some(k => present(evidence, k))) return `${cause} cause needs: ${r.note} (one of: ${r.anyOf.join(", ")})`;
  return null;
}

export type AttributionStatus = "none" | "unresolved" | "awaiting_confirmation" | "confirmed" | "conflict" | "resolved";
export type DerivedAttribution = {
  /** The cause that currently TAKES EFFECT. "unresolved" whenever nothing is established, a member finding awaits its second person, or causes conflict. */
  cause: FailureCause; status: AttributionStatus; basis: string; chargesMember: boolean; conflicting: boolean;
  recordedAt: string | null; recordedBy: string | null; history: number; reasons: string[];
};

/**
 * Pure. The effective attribution of ONE subject from its append-only rows.
 *   - a non-member cause takes effect when recorded with its required evidence by a named actor (the permission is checked at write time by attributionAuthority);
 *   - a MEMBER cause takes effect only when a DIFFERENT person confirmed that specific record with the required evidence (maker-checker);
 *   - two different effective causes are a CONFLICT and charge nothing until a "resolve" row from a reviewer decides;
 *   - a resolution to "member" needs the required evidence, a written reason and a reviewer who took part in no member finding on the subject.
 * No rows reads as unresolved.
 */
export function deriveAttribution(rows: AttributionRow[]): DerivedAttribution {
  const none: DerivedAttribution = { cause: "unresolved", status: "none", basis: "no attribution recorded", chargesMember: false, conflicting: false, recordedAt: null, recordedBy: null, history: 0, reasons: [] };
  if (rows.length === 0) return none;
  const sorted = [...rows].sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : (a.id ?? 0) - (b.id ?? 0)));
  const act = (r: AttributionRow): AttributionAction => r.action ?? "record";
  const records = sorted.filter(r => act(r) === "record"), confirms = sorted.filter(r => act(r) === "confirm"), resolves = sorted.filter(r => act(r) === "resolve");
  const reasons: string[] = [];
  const effective: AttributionRow[] = [];
  let awaiting = false;
  for (const r of records) {
    if (r.cause === "unresolved") continue;
    const p = evidenceProblem(r.cause, r.evidence);
    if (p) { reasons.push(`record ${r.id ?? "?"} ignored: ${p}`); continue; }
    if (!r.recorded_by) { reasons.push(`record ${r.id ?? "?"} ignored: no responsible actor`); continue; }
    if (r.cause !== "member") { effective.push(r); continue; }
    const ok = confirms.find(c => c.confirms_id === r.id && c.cause === "member" && !!c.recorded_by && c.recorded_by !== r.recorded_by && !evidenceProblem("member", c.evidence));
    if (ok) effective.push(r); else { awaiting = true; reasons.push(`member finding ${r.id ?? "?"} awaits an independent confirmation`); }
  }
  const lastOf = (a: AttributionRow[]) => a[a.length - 1];
  const finish = (cause: FailureCause, status: AttributionStatus, basis: string, charges: boolean, conflicting: boolean, at: AttributionRow | undefined): DerivedAttribution =>
    ({ cause, status, basis, chargesMember: charges, conflicting, recordedAt: at?.recorded_at ?? null, recordedBy: at?.recorded_by ?? null, history: rows.length, reasons });

  const res = lastOf(resolves);
  if (res) {
    if (evidenceProblem(res.cause, res.evidence) || !res.recorded_by || !res.reason?.trim()) reasons.push("resolution ignored: it needs a reviewer, a written reason and the evidence required for its cause");
    else if (res.cause === "member" && sorted.some(r => (act(r) === "record" || act(r) === "confirm") && r.cause === "member" && r.recorded_by === res.recorded_by)) reasons.push("resolution to member ignored: the reviewer took part in the member finding");
    else return finish(res.cause, "resolved", res.basis, res.cause === "member", false, res);
  }
  const causes = new Set(effective.map(e => e.cause));
  if (causes.size > 1) return finish("unresolved", "conflict", "different causes are recorded; a senior reviewer must resolve them", false, true, lastOf(effective));
  if (causes.size === 1) { const e = lastOf(effective); return finish(e.cause, "confirmed", e.basis, e.cause === "member", false, e); }
  if (awaiting) return finish("unresolved", "awaiting_confirmation", "a member-responsibility finding awaits an independent confirmation", false, false, lastOf(records));
  return { ...none, status: "unresolved", basis: lastOf(records)?.basis ?? none.basis, history: rows.length, reasons };
}

/** Kept for existing callers: the derived attribution under its earlier name. */
export const currentAttribution = deriveAttribution;

/**
 * Writes a "record" row (a suspected or established cause). TECHNICAL ability only: the caller (an admin route) must already have checked the permission
 * (lib/attributionAuthority.ts). A member cause recorded here does nothing until a different person confirms it.
 */
export async function recordFailureAttribution(i: { transactionId: string; subjectType?: SubjectType; cause: FailureCause; basis: string; evidence?: Record<string, unknown>; recordedBy: string | null }): Promise<{ ok: boolean; duplicate?: boolean; error?: string; id?: number }> {
  if (!FAILURE_CAUSES.includes(i.cause)) return { ok: false, error: `unknown cause "${i.cause}"` };
  if (!i.basis || !i.basis.trim()) return { ok: false, error: "the basis for the attribution is required" };
  if (i.cause !== "unresolved" && !i.recordedBy) return { ok: false, error: "a responsible actor is required to establish a cause" };
  const problem = i.cause === "unresolved" ? null : evidenceProblem(i.cause, i.evidence);
  if (problem) return { ok: false, error: problem };
  const idempotencyKey = `${i.subjectType ?? "transaction"}:${i.transactionId}:record:${i.cause}:${i.basis.trim().slice(0, 120)}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("failure_attributions").insert({ transaction_id: i.transactionId, subject_type: i.subjectType ?? "transaction", action: "record", cause: i.cause, basis: i.basis.trim(), evidence: i.evidence ?? {}, recorded_by: i.recordedBy, idempotency_key: idempotencyKey }).select("id").maybeSingle();
  if (!error) return { ok: true, id: (data as { id?: number } | null)?.id };
  if ((error as { code?: string }).code === "23505") return { ok: true, duplicate: true };   // the same attribution recorded twice is one attribution
  return { ok: false, error: error.message };
}

export async function loadFailureAttributions(transactionId: string, subjectType: SubjectType = "transaction"): Promise<AttributionRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("failure_attributions").select("id, transaction_id, subject_type, action, confirms_id, cause, basis, reason, evidence, recorded_by, recorded_at, supersedes_id").eq("transaction_id", transactionId).eq("subject_type", subjectType).order("id", { ascending: true });
  if (error) { if (/does not exist|schema cache/i.test(error.message ?? "")) return []; throw new Error(`failure attributions unreadable: ${error.message}`); }
  return (data ?? []) as AttributionRow[];
}

/** Emits the negative behavioural signal for a failure ONLY when responsibility is a CONFIRMED, independently reviewed member finding; otherwise nothing is charged. */
export async function emitSignalIfMemberCaused(evidence: FailureEvidence, args: Parameters<typeof emitSignal>[0]): Promise<void> {
  if (!chargesMember(evidence)) return;
  await emitSignal(args);
}
