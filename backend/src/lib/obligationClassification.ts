import { supabase } from "./supabase";

// Stage 3 / Phase 2 (matrix M-A08, M-A12, M-A18, M-C09, M-F06; findings F-20, F-38, F-46, F-47, F-53).
//
// WHAT: a READ-ONLY derivation of what happened to each contribution obligation, built on the Stage 1 evidence log (group_obligation_events), which stores every
// change to the obligation by database trigger. This module does not write to that log, does not create a second history, and changes no score, rule or decision.
// It is the missing "consumption" step: classes are DERIVED from stored evidence, never trusted from the mutable status label (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §4.2).
//
// DEFINITIONS (a fact about timing, not a score or a weight):
//   early                        payment_at_ledger before due_at
//   on_time                      same Africa/Lagos calendar day as due_at (and not before it)
//   late_within_grace            a later day, payment_at_ledger <= grace_ends_at, no miss recorded before the payment
//   late_after_grace_undetected  payment_at_ledger > grace_ends_at, no miss recorded before the payment
//   missed_unrecovered           a miss was recorded and has no linked recovery (a HARD DEFAULT as of the assessment)
//   recovered                    a miss was recorded and a later payment is linked to it (recovers_seq): the ORIGINAL DEFAULT REMAINS TRUE
//   missed_payment_in_flight     the miss was recorded while a payment claim existed; not a personal default until resolved
//   pending                      no decision yet
//   unknown_timing               the evidence cannot establish timing (no due date: a group that predates the schedule; or no ledger time). Never assumed.
// The grace period is whatever was STORED with the cycle (grace_ends_at on the event): the three-day policy today, any other value tomorrow, and old cycles keep theirs.
// A recovery is additional evidence: originalDefault stays true after recovery. A non-personal cause (provider/platform/administrative) is recorded as an EXEMPTION and
// overlaid here; it never edits or hides the history.

export type ObligationEventRow = {
  seq: number; obligation_id: string; group_id: string; cycle_number: number; member_id: string; user_id: string;
  event_type: string; provenance?: string | null; from_status: string | null; to_status: string | null;
  due_at: string | null; grace_ends_at: string | null; payment_at_ledger: string | null; transaction_id?: string | null;
  recovers_seq?: number | null; occurred_at?: string | null; detail?: { claim_in_flight?: boolean; validation?: string[] } | null;
};
export type ObligationClass = "early" | "on_time" | "late_within_grace" | "late_after_grace_undetected" | "missed_unrecovered" | "recovered" | "missed_payment_in_flight" | "pending" | "unknown_timing";
export type ObligationExemption = { obligation_id: string; cause: string; note: string; recorded_at: string; recorded_by?: string | null };
export type ClassifiedObligation = {
  obligationId: string; groupId: string; cycleNumber: number; memberId: string; userId: string;
  cls: ObligationClass;
  /** True once a miss was ever recorded. Never reset by a recovery. */
  originalDefault: boolean;
  /** originalDefault, unless exempted for a non-personal cause or still in flight. */
  personalDefault: boolean;
  dueAt: string | null; graceEndsAt: string | null; paidAtLedger: string | null; missedEventSeq: number | null; recoveredEventSeq: number | null;
  /** Days from the stored grace deadline to the recovering payment; null when either time is unknown. */
  recoveryDaysAfterGrace: number | null;
  /** False for pending and unknown_timing: such obligations are not counted as evidence either way. */
  assessable: boolean;
  flags: string[];
  exemption?: { cause: string; note: string; recordedAt: string };
  /** Stage 3B C: what the MISS rests on. "dated" = a live (non-baseline) missed event; "baseline" = only an undated installation snapshot (or a snapshot "recovered"); null = no miss. */
  missBasis: "dated" | "baseline" | null;
};

const PAID = new Set(["paid_early", "paid_on_time", "paid_late", "recovered"]);
// Stage 3B Task 8: ONE shared formatter. toLocaleDateString builds a new Intl formatter on every call (measured: ~0.4 ms per obligation, 1.9 s to classify a 200-member group); the output is identical (tests/intelligence/stage3b-lagos-day-equivalence).
const LAGOS_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" });
export const lagosDay = (iso: string) => LAGOS_DAY.format(new Date(iso));
export const lagosDayLegacy = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });   // the previous implementation, kept only so the equivalence test can compare
const DAY_MS = 86_400_000;

/** Classify ONE obligation from its events. Pure: no database, no clock, input is not modified. */
export function classifyObligation(eventsIn: ObligationEventRow[], exemptions: ObligationExemption[] = []): ClassifiedObligation {
  if (eventsIn.length === 0) throw new Error("classifyObligation needs at least one event");
  const events = [...eventsIn].sort((a, b) => a.seq - b.seq);
  const first = events[0];
  const last = events[events.length - 1];
  const flags: string[] = [];

  // schedule clocks: the latest values stored with any event (copied from the schedule at the time)
  let dueAt: string | null = null, graceEndsAt: string | null = null;
  for (const e of events) { if (e.due_at) dueAt = e.due_at; if (e.grace_ends_at) graceEndsAt = e.grace_ends_at; }

  // a miss anchor: the status BECAME missed (a claim on an already-missed row is not a new miss)
  const missEvents = events.filter(e => e.to_status === "missed" && e.from_status !== "missed");
  const missed = missEvents.length ? missEvents[missEvents.length - 1] : null;
  const recoveredEvents = events.filter(e => e.event_type === "recovered" && (!missed || e.seq > missed.seq));
  const recovered = recoveredEvents.length ? recoveredEvents[recoveredEvents.length - 1] : null;
  const paidEvent = [...events].reverse().find(e => e.event_type === "paid" || (e.event_type === "baseline" && !!e.to_status && PAID.has(e.to_status))) ?? null;

  let cls: ObligationClass;
  let paidAt: string | null = null;
  let recoveryDays: number | null = null;

  // Stage 3B R1 (I-15): a BASELINE snapshot row whose status is already "recovered" proves a miss happened (a status can only become "recovered" from "missed"), even though the snapshot
  // holds no dated miss event. It is therefore a RECOVERED obligation with an ORIGINAL DEFAULT, never an ordinary paid one. Its miss time and recovery time are unknown and are flagged.
  const baselineRecovered = !missed ? events.find(e => e.event_type === "baseline" && e.to_status === "recovered") ?? null : null;

  if (baselineRecovered) {
    cls = "recovered";
    paidAt = baselineRecovered.payment_at_ledger ?? null;
    flags.push("baseline_recovered_miss", "miss_time_unknown", "recovery_time_unknown");
  } else if (missed) {
    const linkedOrLater = recovered ?? (last.to_status && PAID.has(last.to_status) && last.seq > missed.seq ? last : null);
    if (linkedOrLater) {
      cls = "recovered";
      paidAt = linkedOrLater.payment_at_ledger ?? null;
      if (!recovered) flags.push("recovery_not_linked");
      else if (recovered.recovers_seq !== missed.seq) flags.push("recovery_links_other_miss");
      if (paidAt && graceEndsAt) recoveryDays = Math.round(((new Date(paidAt).getTime() - new Date(graceEndsAt).getTime()) / DAY_MS) * 100) / 100;
      else flags.push("recovery_time_unknown");
    } else {
      cls = missed.detail?.claim_in_flight ? "missed_payment_in_flight" : "missed_unrecovered";
      if (cls === "missed_payment_in_flight") flags.push("payment_in_flight_at_miss");
    }
  } else if (paidEvent) {
    paidAt = paidEvent.payment_at_ledger ?? null;
    if (!dueAt) { cls = "unknown_timing"; flags.push("no_due_date"); }
    else if (!paidAt) { cls = "unknown_timing"; flags.push("no_ledger_payment_time"); }
    else {
      const pay = new Date(paidAt).getTime();
      if (pay < new Date(dueAt).getTime()) cls = "early";
      else if (lagosDay(paidAt) === lagosDay(dueAt)) cls = "on_time";
      else if (graceEndsAt && pay <= new Date(graceEndsAt).getTime()) cls = "late_within_grace";
      else if (graceEndsAt) cls = "late_after_grace_undetected";
      else { cls = "unknown_timing"; flags.push("no_grace_deadline"); }
    }
  } else {
    cls = "pending";
  }
  if (first.provenance === "baseline") flags.push("baseline_origin");
  for (const v of (events.flatMap(e => e.detail?.validation ?? []))) if (!flags.includes(v)) flags.push(v);

  const originalDefault = !!missed || !!baselineRecovered;
  const ex = exemptions.filter(x => x.obligation_id === first.obligation_id).sort((a, b) => a.recorded_at.localeCompare(b.recorded_at)).pop();
  const personalDefault = originalDefault && !ex && cls !== "missed_payment_in_flight";
  return {
    obligationId: first.obligation_id, groupId: first.group_id, cycleNumber: first.cycle_number, memberId: first.member_id, userId: first.user_id,
    cls, originalDefault, personalDefault, dueAt, graceEndsAt, paidAtLedger: paidAt,
    missedEventSeq: missed?.seq ?? null, recoveredEventSeq: recovered?.seq ?? null, recoveryDaysAfterGrace: recoveryDays,
    assessable: cls !== "pending" && cls !== "unknown_timing", flags,
    missBasis: missed ? (missed.provenance === "baseline" ? "baseline" : "dated") : baselineRecovered ? "baseline" : null,
    ...(ex ? { exemption: { cause: ex.cause, note: ex.note, recordedAt: ex.recorded_at } } : {}),
  };
}

/** Group a flat event list by obligation and classify each. */
export function classifyAll(rows: ObligationEventRow[], exemptions: ObligationExemption[] = []): ClassifiedObligation[] {
  const by = new Map<string, ObligationEventRow[]>();
  for (const r of rows) { const a = by.get(r.obligation_id); if (a) a.push(r); else by.set(r.obligation_id, [r]); }
  return [...by.values()].map(evs => classifyObligation(evs, exemptions)).sort((a, b) => a.groupId.localeCompare(b.groupId) || a.cycleNumber - b.cycleNumber);
}

/**
 * READ-ONLY drift report: the stored counters (a cache, read-then-write) against what the evidence derives. Counters never decrease by design: made counts every
 * payment including recoveries; missed counts every original default.
 */
export function reconcileCountersWithEvidence(counters: { made: number; missed: number }, classified: ClassifiedObligation[]) {
  const derivedMade = classified.filter(c => ["early", "on_time", "late_within_grace", "late_after_grace_undetected", "recovered"].includes(c.cls)).length;
  const derivedMissedEver = classified.filter(c => c.originalDefault).length;
  const unassessable = classified.filter(c => !c.assessable).length;
  return {
    derivedMade, derivedMissedEver, unassessable,
    madeDifference: counters.made - derivedMade, missedDifference: counters.missed - derivedMissedEver,
    inAgreement: counters.made === derivedMade && counters.missed === derivedMissedEver,
    note: unassessable > 0 ? `${unassessable} obligation(s) cannot be assessed (pending or unknown timing); a difference may be explained by them` : undefined,
  };
}

const PAGE = 1000;
const COLS = "seq, obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, due_at, grace_ends_at, payment_at_ledger, transaction_id, recovers_seq, occurred_at, detail";

/** Reads the Stage 1 evidence log (read-only, paged so no row cap can drop events). Returns [] when the log table does not exist in this environment. */
export async function loadObligationEvents(filter: { userId?: string; groupId?: string; memberId?: string }, opts: { throwIfMissing?: boolean } = {}): Promise<ObligationEventRow[]> {
  const out: ObligationEventRow[] = [];
  for (let from = 0; ; from += PAGE) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q: any = (supabase as any).from("group_obligation_events").select(COLS).order("seq", { ascending: true }).range(from, from + PAGE - 1);
    if (filter.userId) q = q.eq("user_id", filter.userId);
    if (filter.groupId) q = q.eq("group_id", filter.groupId);
    if (filter.memberId) q = q.eq("member_id", filter.memberId);
    const { data, error } = await q;
    if (error) {
      if (/does not exist|relation .* does not exist|schema cache/i.test(error.message ?? "")) { if (opts.throwIfMissing) throw new Error("obligation evidence log is not installed in this environment"); return []; }
      throw new Error(`obligation evidence unreadable: ${error.message}`);
    }
    out.push(...((data ?? []) as ObligationEventRow[]));
    if ((data ?? []).length < PAGE) return out;
  }
}
