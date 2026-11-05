import { supabase } from "./supabase";
import { classifyAll, loadObligationEvents, type ClassifiedObligation } from "./obligationClassification";
import { loadObligationExemptions } from "./obligationExemptions";
import { MIN_ASSESSABLE_OBLIGATIONS } from "./groupObligationEvidence";
import { ledgerBackingProblem } from "./rotationEvidence";

// Stage 3 follow-up / Post-Payout Obligation Performance.
//
// QUESTION ANSWERED: after receiving their payout, did this member continue honouring the obligations they still had?
// An OBSERVED behavioural measure over dated evidence. It is not proof of creditworthiness and not an eligibility, ranking, lending or Trust rule; it adds no weight,
// score or threshold, and nothing in a decision module reads it (tests/intelligence/decision-consumers guards that).
//
// WHAT ALREADY EXISTED (inspected, not rebuilt): group_behavior_metrics.post_payout_continuation is a BOOLEAN from groupBehavior.ts: (memberships with payout_collected AND
// status "completed" + prior completed circles) / (payouts received) >= 0.50. It measures whether the member's MEMBERSHIP reached "completed", i.e. stayed to the end of the
// rotation - not whether the obligations due after the payout were paid, and it hides the count behind a 50% cut-off. It is kept exactly as it is. The obligation evidence
// (group_obligation_events, classifyObligation) already stores every obligation's due date, payment time, miss and recovery, and the verified payout transaction and its
// ledger entries already carry the real payout time: this module only joins them.
//
// THREE SEPARATE DIMENSIONS (never merged):
//   pre-payout   obligations due at or before the payout instant
//   post-payout  obligations due AFTER the payout instant (the actual payout time, not a cycle number)
//   overall      every dated obligation of that rotation for the member, plus the member's rotation outcome
// UNKNOWN is never zero: with no verified payout time the split is "unknown"; rates below the evidence floor are null while the counts stay visible; "no obligations were due
// after the payout" is reported as such (completedRemaining = null), not as a perfect or a failed record. Obligations whose rows do not exist yet (future cycles) are not
// counted, which is stated in the result.

export const POST_PAYOUT_VERSION = "post-payout-v1";

export type PayoutInstant = { at: string | null; source: "ledger_entry_time" | "membership_field" | "unknown"; transactionId?: string | null };
export type Bucket = {
  due: number;                        // obligations in this bucket with an assessable outcome or still open
  onTimeOrEarly: number; lateWithinGrace: number; lateAfterGraceUndetected: number;
  missed: number;                     // missed and never recovered (a hard default as of now)
  recovered: number;                  // missed, later paid (the original default stays true)
  inFlight: number;                   // missed while a payment claim existed; unresolved
  outstanding: number;                // missed + inFlight: unpaid and past due
  awaitingDecision: number;           // due date passed, no decision recorded yet
  notYetDue: number;                  // due date in the future
  personalDefaults: number;           // original defaults not exempted for a confirmed non-personal cause
  obligationIds: string[];            // the supporting evidence, one id per obligation
};
export type PostPayoutPerformance = {
  version: string;
  payout: PayoutInstant;
  observation: { from: string | null; asOf: string; lastDueAt: string | null };
  split: "known" | "unknown";
  pre: Bucket; post: Bucket;
  undated: { count: number; obligationIds: string[] };      // no due date: cannot be placed before or after the payout
  overall: { obligations: number; fulfilled: number; rotationOutcome: string | null; allFulfilled: boolean | null };
  /** true = every obligation due after the payout was paid (on time, late or recovered); false = at least one is missed/outstanding; null = none was due, or unknown. */
  completedRemaining: boolean | null;
  rates: { postFulfilled: { value: number | null; numerator: number; denominator: number; unknown: boolean }; postOnTimeOrEarly: { value: number | null; numerator: number; denominator: number; unknown: boolean } };
  sufficient: boolean;
  interpretation: string;           // plain-language reading, kept apart from the evidence above
  notes: string[];
};

const emptyBucket = (): Bucket => ({ due: 0, onTimeOrEarly: 0, lateWithinGrace: 0, lateAfterGraceUndetected: 0, missed: 0, recovered: 0, inFlight: 0, outstanding: 0, awaitingDecision: 0, notYetDue: 0, personalDefaults: 0, obligationIds: [] });
const PAID = new Set(["early", "on_time", "late_within_grace", "late_after_grace_undetected", "recovered"]);

function addTo(b: Bucket, o: ClassifiedObligation, now: number) {
  b.due++; b.obligationIds.push(o.obligationId);
  switch (o.cls) {
    case "early": case "on_time": b.onTimeOrEarly++; break;
    case "late_within_grace": b.lateWithinGrace++; break;
    case "late_after_grace_undetected": b.lateAfterGraceUndetected++; break;
    case "missed_unrecovered": b.missed++; b.outstanding++; break;
    case "recovered": b.recovered++; break;
    case "missed_payment_in_flight": b.inFlight++; b.outstanding++; break;
    case "pending": if (o.dueAt && new Date(o.dueAt).getTime() > now) b.notYetDue++; else b.awaitingDecision++; break;
    default: break;
  }
  if (o.personalDefault) b.personalDefaults++;
}
const rate = (num: number, den: number) => ({ value: den >= MIN_ASSESSABLE_OBLIGATIONS ? num / den : null, numerator: num, denominator: den, unknown: den < MIN_ASSESSABLE_OBLIGATIONS });

/** Pure: ONE payout and the member's classified obligations of the SAME rotation in, the three-dimension observation out. Same inputs always give the same output. */
export function computePostPayoutPerformance(p: { payout: PayoutInstant; obligations: ClassifiedObligation[]; rotationOutcome?: string | null; now?: Date }): PostPayoutPerformance {
  const now = p.now ?? new Date(); const nowMs = now.getTime();
  const seen = new Set<string>(); const obligations = p.obligations.filter(o => !seen.has(o.obligationId) && seen.add(o.obligationId));     // duplicate events/rows count once
  const payoutMs = p.payout.at ? new Date(p.payout.at).getTime() : NaN;
  const known = Number.isFinite(payoutMs);
  const pre = emptyBucket(), post = emptyBucket(); const undated: string[] = [];
  let lastDue: number | null = null;
  for (const o of obligations) {
    if (!o.dueAt) { undated.push(o.obligationId); continue; }
    const due = new Date(o.dueAt).getTime();
    lastDue = lastDue == null ? due : Math.max(lastDue, due);
    if (!known) continue;
    addTo(due > payoutMs ? post : pre, o, nowMs);
  }
  const dated = obligations.filter(o => o.dueAt);
  const fulfilled = dated.filter(o => PAID.has(o.cls)).length;
  const decided = dated.filter(o => o.assessable);
  const postDecided = known ? post.onTimeOrEarly + post.lateWithinGrace + post.lateAfterGraceUndetected + post.recovered + post.missed + post.inFlight : 0;
  const postPaid = post.onTimeOrEarly + post.lateWithinGrace + post.lateAfterGraceUndetected + post.recovered;
  const sufficient = known && postDecided >= MIN_ASSESSABLE_OBLIGATIONS;
  const completedRemaining = !known || post.due === 0 ? null : post.outstanding > 0 || post.awaitingDecision > 0 || post.notYetDue > 0 ? (post.outstanding > 0 ? false : null) : true;
  const interpretation = !known ? "The payout time could not be established, so obligations cannot be split into before and after the payout: unknown."
    : post.due === 0 ? "No obligation was due after the payout (yet): there is nothing to observe, which is neither a good nor a bad record."
    : post.outstanding > 0 ? `After the payout, ${post.outstanding} obligation(s) due afterwards remain unpaid (${post.missed} missed, ${post.inFlight} in flight); ${postPaid} were paid.`
    : post.awaitingDecision + post.notYetDue > 0 ? `After the payout, ${postPaid} obligation(s) were paid; ${post.awaitingDecision + post.notYetDue} are not yet decided or not yet due.`
    : `After the payout, all ${postPaid} obligation(s) due afterwards were paid (${post.recovered} of them only after a recorded miss).`;
  return {
    version: POST_PAYOUT_VERSION, payout: p.payout,
    observation: { from: known ? p.payout.at : null, asOf: now.toISOString(), lastDueAt: lastDue == null ? null : new Date(lastDue).toISOString() },
    split: known ? "known" : "unknown", pre, post, undated: { count: undated.length, obligationIds: undated },
    overall: { obligations: dated.length, fulfilled, rotationOutcome: p.rotationOutcome ?? null, allFulfilled: decided.length === 0 || dated.length !== decided.length ? null : fulfilled === dated.length },
    completedRemaining,
    rates: { postFulfilled: rate(postPaid, postDecided), postOnTimeOrEarly: rate(post.onTimeOrEarly, postDecided) },
    sufficient, interpretation,
    notes: [
      "Observed behaviour after a payout; not proof of creditworthiness and not an eligibility, ranking or lending decision.",
      "Split uses the actual payout time against each obligation's stored due date, never a cycle number.",
      "Obligations whose rows do not exist yet (future cycles) are not counted; a recovered obligation keeps its original miss.",
      ...(known ? [] : ["no verified payout time: split unknown"]),
      ...(known && !sufficient ? [`fewer than ${MIN_ASSESSABLE_OBLIGATIONS} decided obligations after the payout: rates are unknown, counts are shown`] : []),
      ...(undated.length ? [`${undated.length} obligation(s) have no due date and are in neither bucket`] : []),
    ],
  };
}

// ── Loading (read-only) ───────────────────────────────────────────────────────
type PayoutTx = { id: string; created_at: string | null; metadata: Record<string, unknown> | null };
type Led = { transaction_id: string; account_id: string; entry_type: string; amount: number | string; created_at: string | null };
type RotRow = { rotation_number: number; start_cycle: number; planned_cycles: number | null; status: string; started_at: string | null; completed_at: string | null };

/** Which cycle range does this payout belong to? Uses the rotation records; the open/first rotation (no row yet) is the implicit one. null = cannot be resolved. */
export function resolveRotationRange(payoutAt: string, rows: RotRow[], totalCyclesPlanned: number | null): { startCycle: number; endCycle: number; rotationNumber: number } | null {
  const t = new Date(payoutAt).getTime();
  const sorted = [...rows].sort((a, b) => a.rotation_number - b.rotation_number);
  for (const r of sorted) {
    const from = r.started_at ? new Date(r.started_at).getTime() : -Infinity; const to = r.completed_at ? new Date(r.completed_at).getTime() : Infinity;
    const planned = r.planned_cycles ?? totalCyclesPlanned;
    if (t >= from && t <= to && planned != null) return { rotationNumber: r.rotation_number, startCycle: r.start_cycle, endCycle: r.start_cycle - 1 + planned };
  }
  const last = sorted[sorted.length - 1];
  if (!last) return totalCyclesPlanned != null ? { rotationNumber: 1, startCycle: 1, endCycle: totalCyclesPlanned } : null;
  if (last.status === "completed" && last.planned_cycles != null && totalCyclesPlanned != null && (last.completed_at ? t > new Date(last.completed_at).getTime() : false)) {
    return { rotationNumber: last.rotation_number + 1, startCycle: last.start_cycle + last.planned_cycles, endCycle: last.start_cycle - 1 + last.planned_cycles + totalCyclesPlanned };
  }
  return null;
}

/** All of a user's payouts with the post-payout observation for each. Payouts not backed by the ledger are listed, not used. Throws if evidence cannot be read. */
export async function loadPostPayoutPerformance(userId: string, now: Date = new Date()): Promise<{ payouts: (PostPayoutPerformance & { groupId: string; rotationNumber: number | null })[]; unverifiedPayouts: { transactionId: string; reason: string }[]; unresolved: { transactionId: string; reason: string }[] }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const { data: txs, error } = await sb.from("transactions").select("id, created_at, metadata").eq("transaction_type", "payout").eq("status", "success").contains("metadata", { recipient_user_id: userId });
  if (error) throw new Error(`payouts unreadable: ${error.message}`);
  const payouts = (txs ?? []) as PayoutTx[];
  if (payouts.length === 0) return { payouts: [], unverifiedPayouts: [], unresolved: [] };
  const { data: led, error: le } = await sb.from("ledger_entries").select("transaction_id, account_id, entry_type, amount, created_at").in("transaction_id", payouts.map(t => t.id));
  if (le) throw new Error(`ledger unreadable: ${le.message}`);
  const events = await loadObligationEvents({ userId });
  const exemptions = await loadObligationExemptions([...new Set(events.map(e => e.obligation_id))]);
  const classified = classifyAll(events, exemptions);
  const out: Awaited<ReturnType<typeof loadPostPayoutPerformance>> = { payouts: [], unverifiedPayouts: [], unresolved: [] };
  const rotCache = new Map<string, { rows: RotRow[]; planned: number | null }>();
  for (const t of payouts.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
    const meta = t.metadata ?? {}; const groupId = String(meta.group_id ?? "");
    const entries = ((led ?? []) as Led[]).filter(e => e.transaction_id === t.id);
    const problem = ledgerBackingProblem(typeof meta.pool_account_id === "string" ? meta.pool_account_id : undefined, entries);
    if (problem) { out.unverifiedPayouts.push({ transactionId: t.id, reason: problem }); continue; }
    const times = entries.map(e => e.created_at).filter((x): x is string => !!x).sort();
    const at = times[0] ?? null;
    if (!groupId || !at) { out.unresolved.push({ transactionId: t.id, reason: !groupId ? "payout has no group" : "no ledger entry time" }); continue; }
    if (!rotCache.has(groupId)) {
      const { data: rr } = await sb.from("group_rotations").select("rotation_number, start_cycle, planned_cycles, status, started_at, completed_at").eq("group_id", groupId);
      const { data: g } = await sb.from("groups").select("total_cycles_planned, current_member_count").eq("id", groupId).maybeSingle();
      rotCache.set(groupId, { rows: (rr ?? []) as RotRow[], planned: g?.total_cycles_planned ?? g?.current_member_count ?? null });
    }
    const c = rotCache.get(groupId)!; const range = resolveRotationRange(at, c.rows, c.planned);
    if (!range) { out.unresolved.push({ transactionId: t.id, reason: "the rotation containing this payout could not be resolved" }); continue; }
    const mine = classified.filter(o => o.groupId === groupId && o.userId === userId && o.cycleNumber >= range.startCycle && o.cycleNumber <= range.endCycle);
    const rot = c.rows.find(r => r.rotation_number === range.rotationNumber);
    out.payouts.push({ ...computePostPayoutPerformance({ payout: { at, source: "ledger_entry_time", transactionId: t.id }, obligations: mine, rotationOutcome: rot?.status === "completed" ? "rotation_completed" : "rotation_open", now }), groupId, rotationNumber: range.rotationNumber });
  }
  return out;
}

/** Compact, reproducible summary stored beside the other inputs of the Group Behaviour row (evidence only; no score reads it). */
export function summariseForSnapshot(r: Awaited<ReturnType<typeof loadPostPayoutPerformance>>) {
  const sum = (f: (p: PostPayoutPerformance) => number) => r.payouts.reduce((t, p) => t + f(p), 0);
  return {
    version: POST_PAYOUT_VERSION, note: "observed evidence; not an input to any score or decision",
    payouts_observed: r.payouts.length, payouts_unverified: r.unverifiedPayouts.length, payouts_unresolved: r.unresolved.length,
    post: { due: sum(p => p.post.due), on_time_or_early: sum(p => p.post.onTimeOrEarly), late: sum(p => p.post.lateWithinGrace + p.post.lateAfterGraceUndetected), missed: sum(p => p.post.missed), recovered: sum(p => p.post.recovered), outstanding: sum(p => p.post.outstanding), in_flight: sum(p => p.post.inFlight), awaiting_or_not_due: sum(p => p.post.awaitingDecision + p.post.notYetDue) },
    pre: { due: sum(p => p.pre.due) },
    per_payout: r.payouts.map(p => ({ group_id: p.groupId, rotation: p.rotationNumber, payout_at: p.payout.at, transaction_id: p.payout.transactionId, completed_remaining: p.completedRemaining, sufficient: p.sufficient, post_due: p.post.due, post_outstanding: p.post.outstanding })),
  };
}
