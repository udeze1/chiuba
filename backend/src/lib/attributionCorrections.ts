import { supabase } from "./supabase";
import { newAuditKey, auditBestEffort } from "./auditReliable";
import { hasExplicitPermission } from "./security";
import { deriveAttribution, evidenceProblem, FAILURE_CAUSES, loadFailureAttributions, type AttributionRow, type DerivedAttribution, type FailureCause, type SubjectType } from "./failureAttribution";

// Stage 3B D2 (F-DB-3): append-only WITHDRAWAL / CORRECTION of a member-responsibility finding that was later overturned.
// The migration (20261104100000_failure_attribution_corrections.sql) is NOT applied to Chiuba-dev (pending approval); until it is, loadCorrections() reads as "none" and nothing here has an effect there.
//
// The ORIGINAL finding, its events and any signal it produced are never touched. What this module computes is the EFFECTIVE assessment:
//   original   = deriveAttribution(rows)                      -> exactly what was decided at the time (reproducible audit)
//   effective  = deriveAttribution(rows after corrections)   -> what counts now
// A withdrawn member finding stops counting as member conduct. A corrected finding is replaced by the new (non-member) cause ONLY if that cause has its required evidence; otherwise the
// subject is simply unresolved. A correction can never create a member finding and never creates a positive signal to offset a negative one.
// Permission: correct_failure_attribution, EXPLICIT (a wildcard role does not satisfy it); held by no role until the founder designates one.

export const CORRECTION_PERMISSION = "correct_failure_attribution" as const;
export type CorrectionKind = "withdrawn" | "corrected";
export type CorrectionRow = { id?: number; attribution_id: number; kind: CorrectionKind; new_cause?: FailureCause | null; reason: string; evidence?: Record<string, unknown>; signal_ref?: string | null; supersedes_id?: number | null; recorded_by: string; recorded_at: string; idempotency_key?: string };
export type EffectiveAttribution = { original: DerivedAttribution; effective: DerivedAttribution; overturned: boolean; correction: { kind: CorrectionKind; newCause: FailureCause | null; reason: string; recordedBy: string; recordedAt: string; chain: number } | null; ignored: string[] };

type Tail = CorrectionRow & { chain: number };
/** Pure. The current (tail) correction per finding: a withdrawal, or the end of a supersede chain. Corrections whose chain is broken or ambiguous are ignored and listed. */
function currentCorrections(corrections: CorrectionRow[], ignored: string[]): Map<number, Tail> {
  const out = new Map<number, Tail>();
  const by = new Map<number, CorrectionRow[]>();
  for (const c of corrections) { const a = by.get(c.attribution_id); if (a) a.push(c); else by.set(c.attribution_id, [c]); }
  for (const [aid, list] of by) {
    const sorted = [...list].sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : (a.id ?? 0) - (b.id ?? 0)));
    const wd = sorted.find(c => c.kind === "withdrawn");
    if (wd) { out.set(aid, { ...wd, chain: sorted.length }); if (sorted.length > 1) ignored.push(`finding ${aid}: ${sorted.length - 1} further correction(s) ignored because the finding was withdrawn`); continue; }
    const referenced = new Set(sorted.map(c => c.supersedes_id).filter((x): x is number => x != null));
    const tails = sorted.filter(c => c.id == null || !referenced.has(c.id));
    if (tails.length !== 1) { ignored.push(`finding ${aid}: ambiguous correction chain (${tails.length} tails); none applied`); continue; }
    out.set(aid, { ...tails[0], chain: sorted.length });
  }
  return out;
}

/** Pure. The original and the effective attribution of one subject. Never mutates its inputs. */
export function effectiveAttribution(rows: AttributionRow[], corrections: CorrectionRow[]): EffectiveAttribution {
  const original = deriveAttribution(rows);
  const ignored: string[] = [];
  const cur = currentCorrections(corrections, ignored);
  if (cur.size === 0 || !original.chargesMember) return { original, effective: original, overturned: false, correction: null, ignored };
  const act = (r: AttributionRow) => r.action ?? "record";
  const drop = new Set<number>(); const added: AttributionRow[] = []; let applied: Tail | null = null;
  for (const r of rows) {
    if (act(r) !== "record" || r.cause !== "member" || r.id == null) continue;
    const confirm = rows.find(c => act(c) === "confirm" && c.confirms_id === r.id);
    const c = cur.get(r.id) ?? (confirm?.id != null ? cur.get(confirm.id) : undefined);
    if (!c) continue;
    drop.add(r.id); if (confirm?.id != null) drop.add(confirm.id);
    applied = c;
    if (c.kind === "corrected" && c.new_cause && c.new_cause !== "member") {
      const ev = c.evidence ?? {}; const problem = evidenceProblem(c.new_cause, ev);
      if (problem) ignored.push(`correction ${c.id ?? "?"} to ${c.new_cause} lacks its required evidence (${problem}): the finding is withdrawn but no new cause is established`);
      else added.push({ transaction_id: r.transaction_id, subject_type: r.subject_type, action: "record", cause: c.new_cause, basis: `correction: ${c.reason}`, evidence: ev, recorded_by: c.recorded_by, recorded_at: c.recorded_at, id: -(c.id ?? 1) });
    }
  }
  const kept = rows.filter(r => !(r.id != null && drop.has(r.id)));
  const effective = deriveAttribution([...kept, ...added]);
  return { original, effective, overturned: drop.size > 0, correction: applied ? { kind: applied.kind, newCause: applied.new_cause ?? null, reason: applied.reason, recordedBy: applied.recorded_by, recordedAt: applied.recorded_at, chain: applied.chain } : null, ignored };
}

export async function loadCorrections(attributionIds: number[]): Promise<CorrectionRow[]> {
  if (attributionIds.length === 0) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("failure_attribution_corrections").select("id, attribution_id, kind, new_cause, reason, evidence, signal_ref, supersedes_id, recorded_by, recorded_at, idempotency_key").in("attribution_id", attributionIds).order("id", { ascending: true });
  if (error) { if (/does not exist|schema cache/i.test(error.message ?? "")) return []; throw new Error(`attribution corrections unreadable: ${error.message}`); }
  return (data ?? []) as CorrectionRow[];
}

export async function loadEffectiveAttribution(subjectId: string, subjectType: SubjectType = "transaction"): Promise<EffectiveAttribution> {
  const rows = await loadFailureAttributions(subjectId, subjectType);
  return effectiveAttribution(rows, await loadCorrections(rows.map(r => r.id).filter((x): x is number => x != null)));
}

type Role = { permissions: Record<string, boolean> } | null | undefined;
export type CorrectionResult = { ok: true; data: { id?: number; replay: boolean; effective: EffectiveAttribution } } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): CorrectionResult => ({ ok: false, status, error });

/** Withdraw or correct an overturned, CONFIRMED member finding. Explicit permission; a reason is required; the key is deterministic so a repeated or double-clicked request is a replay, not a second record. */
export async function correctStep(p: { role: Role; actorId: string; subjectId: string; subjectType?: SubjectType; attributionId: number; kind: CorrectionKind; newCause?: FailureCause; reason: string; evidence?: Record<string, unknown>; signalRef?: string; supersedesId?: number }): Promise<CorrectionResult> {
  if (!hasExplicitPermission(p.role, CORRECTION_PERMISSION)) return fail(403, `Missing permission: ${CORRECTION_PERMISSION} (a wildcard role does not satisfy it; the key must be granted explicitly)`);
  if (!p.reason?.trim()) return fail(400, "A written reason is required");
  if (p.kind === "corrected") { if (!p.newCause || p.newCause === "member" || !FAILURE_CAUSES.includes(p.newCause)) return fail(400, "A correction needs a new non-member cause"); } else if (p.newCause) return fail(400, "A withdrawal has no new cause");
  const subjectType = p.subjectType ?? "transaction";
  const rows = await loadFailureAttributions(p.subjectId, subjectType);
  const target = rows.find(r => r.id === p.attributionId);
  if (!target || target.cause !== "member" || (target.action ?? "record") === "resolve") return fail(404, "No such member finding for this subject");
  // Independent review: a person who took part in the member finding (recorded or confirmed it) cannot overturn it - the same person rule that stops self-confirmation and conflicted resolution.
  if (rows.some(r => r.cause === "member" && ((r.action ?? "record") === "record" || r.action === "confirm") && r.recorded_by === p.actorId)) return fail(403, "You took part in this member finding (recorded or confirmed it), so you cannot withdraw or correct it; an independent reviewer must");
  if (!deriveAttribution(rows).chargesMember) return fail(409, "This member finding never took effect (it was not confirmed), so there is nothing to withdraw");
  const key = `corr:${p.attributionId}:${p.kind}:${p.supersedesId ?? 0}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("failure_attribution_corrections").insert({ attribution_id: p.attributionId, kind: p.kind, new_cause: p.newCause ?? null, reason: p.reason.trim(), evidence: p.evidence ?? {}, signal_ref: p.signalRef ?? null, supersedes_id: p.supersedesId ?? null, recorded_by: p.actorId, idempotency_key: key }).select("id").maybeSingle();
  if (error) {
    if ((error as { code?: string }).code === "23505") return { ok: true, data: { replay: true, effective: await loadEffectiveAttribution(p.subjectId, subjectType) } };   // duplicate or concurrent request: the database already holds it
    return fail(/never confirmed|does not exist|only a member|supersede|supersedes_id/i.test(error.message) ? 409 : 500, error.message);
  }
  await auditBestEffort({ key: newAuditKey(),  actorId: p.actorId, actionType: "failure_attribution_corrected", targetEntityType: subjectType, targetEntityId: p.subjectId, reason: p.reason, metadata: { attribution_id: p.attributionId, kind: p.kind, new_cause: p.newCause ?? null, evidence_keys: Object.keys(p.evidence ?? {}) } });
  return { ok: true, data: { id: data?.id, replay: false, effective: await loadEffectiveAttribution(p.subjectId, subjectType) } };
}

/** Stage 3B F: of these transaction ids, those whose CONFIRMED member finding has been overturned (withdrawn, or replaced by a non-member cause). Used by the behavioural metrics to stop counting the
 *  finding's signal as current member conduct. Reads only; a failed read returns an empty set (the signal then counts exactly as it did before corrections existed - never silently more favourable). */
export async function loadOverturnedTransactionIds(transactionIds: string[]): Promise<Set<string>> {
  return loadOverturnedSubjects(transactionIds);
}

/** Stage 3B Task 6: subject TOKENS are a plain transaction id, or "<subjectType>|<subjectId>" for a risk-flag / account-freeze finding. Returns the overturned tokens. */
export async function loadOverturnedSubjects(tokens: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const ids = [...new Set(tokens)];
  try {
    for (let i = 0; i < ids.length; i += 100) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chunk = ids.slice(i, i + 100); const parsed = chunk.map(t => { const k = t.indexOf("|"); return k > 0 ? { token: t, type: t.slice(0, k), id: t.slice(k + 1) } : { token: t, type: "transaction", id: t }; });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).from("failure_attributions").select("id, transaction_id, subject_type, action, confirms_id, cause, basis, reason, evidence, recorded_by, recorded_at").in("transaction_id", [...new Set(parsed.map(p => p.id))]);
      if (error) { if (/does not exist|schema cache/i.test(error.message ?? "")) return out; throw new Error(error.message); }
      const rows = (data ?? []) as AttributionRow[];
      const corrections = await loadCorrections(rows.map(r => r.id).filter((x): x is number => x != null));
      if (corrections.length === 0) continue;
      const bySubject = new Map<string, AttributionRow[]>();
      for (const r of rows) { const tok = (r.subject_type ?? "transaction") === "transaction" ? r.transaction_id : `${r.subject_type}|${r.transaction_id}`; const a = bySubject.get(tok); if (a) a.push(r); else bySubject.set(tok, [r]); }
      for (const [tx, list] of bySubject) { const e = effectiveAttribution(list, corrections); if (e.original.chargesMember && !e.effective.chargesMember) out.add(tx); }
    }
  } catch (e) { console.error("[ATTRIBUTION] overturned-finding read failed; signals count as before:", (e as Error).message); return new Set(); }
  return out;
}
