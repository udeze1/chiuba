import { supabase } from "./supabase";
import { newAuditKey, auditBestEffort } from "./auditReliable";
import { hasExplicitPermission } from "./security";
import { RULES } from "./signals";
import {
  deriveAttribution, loadFailureAttributions, recordFailureAttribution, emitSignalIfMemberCaused, evidenceProblem,
  FAILURE_CAUSES, type AttributionRow, type DerivedAttribution, type FailureCause, type SubjectType,
} from "./failureAttribution";
import { loadObligationExemptions, recordObligationExemption, type ExemptionCause } from "./obligationExemptions";

// FD-06: the AUTHORITY half of failure attribution (maker-checker). failureAttribution.ts says what a set of rows MEANS; this module says WHO may add which row and what each
// step causes. Technical ability to write a row and authority to confirm responsibility are separate permissions:
//   record_failure_cause            suspect or establish a cause (a member cause recorded this way does nothing by itself)
//   confirm_failure_attribution     confirm a MEMBER-responsibility record made by someone else
//   resolve_attribution_conflict    senior review: decide between conflicting causes
// None is held by any role by default (least privilege); the super-admin wildcard satisfies the permission check but NOT the person rules: nobody can confirm their own record,
// and a resolver to "member" must have taken no part in the member finding (also enforced by the database guard in the unapplied migration).
// Consequences, each append-only and each only after the step above succeeded:
//   - a confirmed NON-member cause on a failed contribution appends an obligation exemption (separate evidence; the obligation and its events are untouched);
//   - a confirmed MEMBER responsibility is the only thing that can emit negative personal behaviour for the failure, against the ORIGINAL event;
//   - every step is written to the admin audit log with actor, reason and evidence references.
// Not verified on a database: the table is not applied anywhere. The routes that call this are admin-only.

export const ATTRIBUTION_PERMISSIONS = { record: "record_failure_cause", confirm: "confirm_failure_attribution", resolve: "resolve_attribution_conflict" } as const;
type Role = { permissions: Record<string, boolean> } | null | undefined;
export type StepResult<T = unknown> = { ok: true; data: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): StepResult<never> => ({ ok: false, status, error });

const EXEMPTION_CAUSE: Partial<Record<FailureCause, ExemptionCause>> = { provider: "provider_failure", platform: "platform_failure", maintenance: "maintenance", admin_action: "admin_action", account_restriction: "other_documented" };
const SUBJECT_EVENT: Record<SubjectType, { eventType: string; rule: string; raw: number; signalCore: "reliability" | "stability"; product: "daily_utilities" }> = {
  transaction: { eventType: "transfer_failed", rule: RULES.TRANSFER_FAILED, raw: -0.2, signalCore: "reliability", product: "daily_utilities" },
  risk_flag: { eventType: "risk_flag_created", rule: RULES.ADMIN_RISK_FLAG_CREATED, raw: -0.15, signalCore: "stability", product: "daily_utilities" },
  account_freeze: { eventType: "account_frozen", rule: RULES.ADMIN_ACCOUNT_FROZEN, raw: -0.3, signalCore: "stability", product: "daily_utilities" },
};

/** Step 1: record a suspected or established cause. Needs record_failure_cause. A non-member cause takes effect immediately (and may create an exemption); a member cause waits. */
export async function recordStep(p: { role: Role; actorId: string; subjectId: string; subjectType?: SubjectType; cause: FailureCause; basis: string; evidence?: Record<string, unknown> }): Promise<StepResult<{ id?: number; derived: DerivedAttribution; exemption: string }>> {
  if (!hasExplicitPermission(p.role, ATTRIBUTION_PERMISSIONS.record)) return fail(403, `Missing permission: ${ATTRIBUTION_PERMISSIONS.record} (a wildcard role does not satisfy it; the key must be granted explicitly)`);
  if (!FAILURE_CAUSES.includes(p.cause) || p.cause === "unresolved") return fail(400, "cause must be one of member, provider, platform, maintenance, account_restriction, admin_action");
  const subjectType = p.subjectType ?? "transaction";
  const rec = await recordFailureAttribution({ transactionId: p.subjectId, subjectType, cause: p.cause, basis: p.basis, evidence: p.evidence, recordedBy: p.actorId });
  if (!rec.ok) return fail(rec.error?.includes("needs:") || rec.error?.includes("required") ? 400 : 500, rec.error ?? "could not record");
  await auditBestEffort({ key: newAuditKey(),  actorId: p.actorId, actionType: "failure_attribution_recorded", targetEntityType: subjectType, targetEntityId: p.subjectId, reason: p.basis, metadata: { cause: p.cause, evidence_keys: Object.keys(p.evidence ?? {}), record_id: rec.id ?? null } });
  const derived = deriveAttribution(await loadFailureAttributions(p.subjectId, subjectType));
  const exemption = await applyExemptionIfEffective(derived, p.subjectId, subjectType, p.actorId);
  return { ok: true, data: { id: rec.id, derived, exemption } };
}

/** Step 2 (member findings only): a DIFFERENT authorised person confirms. Needs confirm_failure_attribution, the member evidence, and not being the recorder. */
export async function confirmStep(p: { role: Role; actorId: string; recordId: number; subjectId: string; subjectType?: SubjectType; evidence: Record<string, unknown>; userIdForSignal?: string }): Promise<StepResult<{ derived: DerivedAttribution; signal: string }>> {
  if (!hasExplicitPermission(p.role, ATTRIBUTION_PERMISSIONS.confirm)) return fail(403, `Missing permission: ${ATTRIBUTION_PERMISSIONS.confirm} (a wildcard role does not satisfy it; the key must be granted explicitly)`);
  const subjectType = p.subjectType ?? "transaction";
  const rows = await loadFailureAttributions(p.subjectId, subjectType);
  const target = rows.find(r => r.id === p.recordId && (r.action ?? "record") === "record");
  if (!target) return fail(404, "No such record for this subject");
  if (target.cause !== "member") return fail(409, "Only a member-responsibility record needs confirmation");
  if (target.recorded_by === p.actorId) return fail(403, "You cannot confirm a finding you recorded yourself");
  if (rows.some(r => r.action === "confirm" && r.confirms_id === p.recordId)) return fail(409, "This record has already been confirmed");
  const problem = evidenceProblem("member", p.evidence);
  if (problem) return fail(400, problem);
  const before = deriveAttribution(rows);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).from("failure_attributions").insert({ transaction_id: p.subjectId, subject_type: subjectType, action: "confirm", confirms_id: p.recordId, cause: "member", basis: `confirmed: ${target.basis}`.slice(0, 500), evidence: p.evidence, recorded_by: p.actorId, idempotency_key: `${subjectType}:${p.subjectId}:confirm:${p.recordId}` });
  if (error) return fail((error as { code?: string }).code === "23505" ? 409 : 500, error.message);
  await auditBestEffort({ key: newAuditKey(),  actorId: p.actorId, actionType: "failure_attribution_confirmed", targetEntityType: subjectType, targetEntityId: p.subjectId, reason: target.basis, metadata: { record_id: p.recordId, evidence_keys: Object.keys(p.evidence) } });
  const derived = deriveAttribution(await loadFailureAttributions(p.subjectId, subjectType));
  const signal = !before.chargesMember && derived.chargesMember ? await emitMemberSignal(derived, p.subjectId, subjectType, p.userIdForSignal) : "not emitted: responsibility not newly established";
  return { ok: true, data: { derived, signal } };
}

/** Step 3: a senior reviewer resolves a CONFLICT. Needs resolve_attribution_conflict, a written reason and the evidence for the chosen cause. */
export async function resolveStep(p: { role: Role; actorId: string; subjectId: string; subjectType?: SubjectType; cause: FailureCause; reason: string; evidence: Record<string, unknown>; userIdForSignal?: string; basisId?: number }): Promise<StepResult<{ derived: DerivedAttribution; exemption: string; signal: string }>> {
  if (!hasExplicitPermission(p.role, ATTRIBUTION_PERMISSIONS.resolve)) return fail(403, `Missing permission: ${ATTRIBUTION_PERMISSIONS.resolve} (a wildcard role does not satisfy it; the key must be granted explicitly)`);
  const subjectType = p.subjectType ?? "transaction";
  if (!p.reason?.trim()) return fail(400, "A written reason is required");
  const problem = p.cause === "unresolved" ? "a resolution must choose a cause" : evidenceProblem(p.cause, p.evidence);
  if (problem) return fail(400, problem);
  const rows = await loadFailureAttributions(p.subjectId, subjectType);
  const before = deriveAttribution(rows);
  if (before.status !== "conflict") return fail(409, `Nothing to resolve: the attribution is "${before.status}"`);
  if (p.cause === "member" && rows.some(r => r.cause === "member" && (r.action ?? "record") !== "resolve" && r.recorded_by === p.actorId)) return fail(403, "A reviewer who took part in the member finding cannot resolve it to member");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  // Stage 3B Task 1: COMPARE-AND-SET. The resolution names the latest row of this subject the reviewer had seen (the one they loaded, or the id they sent). The database refuses it unless that is still the latest
  // row (40001) and lets only one of two simultaneous resolutions against the same state commit (23505): a later reviewer can never silently override an earlier one. Where the migration is not applied yet
  // (the column does not exist) the insert falls back to the earlier behaviour, which is exactly the unprotected state the defect report describes.
  const seen = p.basisId ?? Math.max(0, ...rows.map(r => r.id ?? 0));
  const resolveRow = { transaction_id: p.subjectId, subject_type: subjectType, action: "resolve", cause: p.cause, basis: p.reason.trim().slice(0, 500), reason: p.reason.trim(), evidence: p.evidence, recorded_by: p.actorId, idempotency_key: `${subjectType}:${p.subjectId}:resolve:${p.cause}:${p.reason.trim().slice(0, 80)}` };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let { error } = await (supabase as any).from("failure_attributions").insert({ ...resolveRow, conflict_basis_id: seen });
  if (error && /conflict_basis_id/.test(error.message ?? "") && /does not exist|schema cache|column/i.test(error.message ?? "")) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ({ error } = await (supabase as any).from("failure_attributions").insert(resolveRow));
  }
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === "40001" || code === "23505") {
      // the losing reviewer: an explicit conflict result, and the attempt is kept in the admin audit trail (the rejected row itself cannot be stored)
      await auditBestEffort({ key: newAuditKey(),  actorId: p.actorId, actionType: "failure_attribution_resolution_lost_race", targetEntityType: subjectType, targetEntityId: p.subjectId, reason: p.reason, metadata: { attempted_cause: p.cause, basis_id: seen, evidence_keys: Object.keys(p.evidence), db_code: code } });
      return fail(409, "Another reviewer changed or resolved this attribution while you were deciding. Nothing was saved. Reload it and decide again.");
    }
    return fail(500, error.message);
  }
  await auditBestEffort({ key: newAuditKey(),  actorId: p.actorId, actionType: "failure_attribution_conflict_resolved", targetEntityType: subjectType, targetEntityId: p.subjectId, reason: p.reason, metadata: { cause: p.cause, evidence_keys: Object.keys(p.evidence) } });
  const derived = deriveAttribution(await loadFailureAttributions(p.subjectId, subjectType));
  const exemption = await applyExemptionIfEffective(derived, p.subjectId, subjectType, p.actorId);
  const signal = !before.chargesMember && derived.chargesMember ? await emitMemberSignal(derived, p.subjectId, subjectType, p.userIdForSignal) : "not emitted";
  return { ok: true, data: { derived, exemption, signal } };
}

/** A confirmed non-member cause on a failed CONTRIBUTION appends an exemption for that obligation (idempotent). Everything else: nothing. The obligation itself is never edited. */
export async function applyExemptionIfEffective(d: DerivedAttribution, subjectId: string, subjectType: SubjectType, actorId: string): Promise<string> {
  const cause = EXEMPTION_CAUSE[d.cause];
  if (!cause || (d.status !== "confirmed" && d.status !== "resolved")) return "none: no confirmed non-member cause";
  if (subjectType !== "transaction") return "none: exemptions apply to obligations (failed contributions) only";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("group_cycle_contributions").select("id").eq("transaction_id", subjectId);
  if (error) return `not created: ${error.message}`;
  const ids = ((data ?? []) as { id: string }[]).map(r => r.id);
  if (ids.length === 0) return "none: the transaction is not a group contribution";
  const existing = new Set((await loadObligationExemptions(ids)).map(e => e.obligation_id));
  let made = 0;
  for (const id of ids) {
    if (existing.has(id)) continue;
    const r = await recordObligationExemption({ obligationId: id, cause, note: `confirmed ${d.cause}: ${d.basis}`.slice(0, 500), recordedBy: actorId, evidence: { source: "failure_attribution", subject_id: subjectId } });
    if (!r.ok) return `not created: ${r.error}`;
    made++;
  }
  return made > 0 ? `created ${made} exemption(s)` : "none: exemption already recorded";
}

/** Negative personal behaviour for a CONFIRMED member finding only, attached to the ORIGINAL event of the subject (never a new event). Returns what happened. */
export async function emitMemberSignal(d: DerivedAttribution, subjectId: string, subjectType: SubjectType, userId?: string): Promise<string> {
  if (!d.chargesMember) return "not emitted: not a confirmed member finding";
  if (!userId) return "not emitted: the member could not be identified";
  const s = SUBJECT_EVENT[subjectType];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = (supabase as any).from("events").select("id").eq("event_type", s.eventType);
  const { data } = await (subjectType === "transaction" ? q.eq("transaction_id", subjectId) : q.eq("aggregate_id", subjectType === "account_freeze" ? subjectId : subjectId)).order("created_at", { ascending: true }).limit(1);
  const eventId = (data as { id: string }[] | null)?.[0]?.id;
  if (!eventId) return "not emitted: the original event could not be found";
  await emitSignalIfMemberCaused({ source: "confirmed_attribution", confirmedAttribution: true }, {
    userId, eventId, eventType: s.eventType, ruleId: s.rule, signalCore: s.signalCore, rawSignal: s.raw, signalDirection: "negative", intentClass: "neutral", productType: s.product,
    ...(subjectType === "transaction" ? { transactionId: subjectId } : { idempotencyScope: `${subjectType}|${subjectId}` }),   // Stage 3B Task 6: links a risk-flag/freeze finding's signal to its finding
  });
  return "emitted";
}

/** What a member may see about attribution outcomes on their own transactions. No admin identities, no internal evidence values, no other member's data. */
export function memberAttributionView(rows: AttributionRow[]) {
  const d = deriveAttribution(rows);
  const text: Record<string, string> = {
    none: "No review has been recorded for this failure.",
    unresolved: "The cause of this failure has not been established. It is not counted against you.",
    awaiting_confirmation: "A review is in progress. Nothing is counted against you until it is complete.",
    conflict: "Reviewers recorded different causes and a senior review is pending. Nothing is counted against you meanwhile.",
    confirmed: d.cause === "member" ? "A review found the failure was caused on your side." : "A review found the failure was not caused by you. It is not counted against you.",
    resolved: d.cause === "member" ? "After a senior review the failure was found to be caused on your side." : "After a senior review the failure was found not to be caused by you.",
  };
  return {
    status: d.status, cause: d.cause === "member" ? "member" : d.cause === "unresolved" ? "unresolved" : "not_member", explanation: text[d.status],
    decidedAt: d.recordedAt, canChallenge: d.chargesMember, challenge: d.chargesMember ? "Open a support ticket (topic \"Transactions & Payments\", issue \"Dispute a failure review\") linked to this transaction and explain why you disagree." : null,
  };
}
