import type { ClassifiedObligation } from "./obligationClassification";
import { MIN_ASSESSABLE_OBLIGATIONS } from "./groupObligationEvidence";

// Stage 3 completion / Area D (matrix M-F09…F14, M-G04, M-G08): DESCRIPTIVE group evidence that was still missing, as pure functions over data the caller supplies.
// OBSERVER-ONLY: nothing here changes a score, a gate, a ranking, a payout rule or leadership eligibility, and no decision module imports it
// (tests/intelligence/decision-consumers guards that). A descriptive metric is not turned into a rule: no function here has a threshold that decides anything.

// ── 1. Payout position (peer standing in the rotation order) ─────────────────
// The one-third boundary is the one Group Behaviour already uses for its early-position rate; it labels a position, it does not decide anything.
export type PositionBand = "early" | "middle" | "late" | "unknown";
export function describePayoutPositions(members: { user_id: string; payout_position: number | null; status?: string }[], maxMembers: number | null) {
  const known = maxMembers != null && maxMembers > 0;
  const rows = members.map(m => {
    const p = m.payout_position;
    const band: PositionBand = !known || p == null || p < 1 ? "unknown" : p / maxMembers! <= 0.33 ? "early" : p / maxMembers! <= 0.66 ? "middle" : "late";
    return { userId: m.user_id, position: p ?? null, band };
  });
  const count = (b: PositionBand) => rows.filter(r => r.band === b).length;
  return {
    members: rows, early: count("early"), middle: count("middle"), late: count("late"), unknown: count("unknown"),
    notes: ["A position is where a member sits in the rotation order. Unknown (no position or no group size) is reported as unknown, never as late.", "Position describes the order the group agreed or was drawn; it is not a judgement of the member."],
  };
}

// ── 2. Early / reassigned payouts ───────────────────────────────────────────
// A payout that went to someone other than the cycle's scheduled recipient carries recipientReassignedReason on its payout_requested event (payoutEngine).
export type PayoutEventRow = { recipientUserId: string; originalScheduledUserId?: string | null; recipientReassignedReason?: string | null; transactionId?: string | null };
export function describeEarlyPayouts(payouts: PayoutEventRow[]) {
  const seen = new Set<string>(); const unique = payouts.filter(p => { const k = p.transactionId ?? `${p.recipientUserId}:${p.originalScheduledUserId}:${p.recipientReassignedReason}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const reassigned = unique.filter(p => !!p.recipientReassignedReason);
  const by = (reason: string) => reassigned.filter(p => p.recipientReassignedReason === reason).length;
  const known = ["missed_contribution", "paid_early_access"];
  return {
    totalPayouts: unique.length, scheduled: unique.length - reassigned.length, reassigned: reassigned.length,
    byReason: { missedContributionPromotion: by("missed_contribution"), paidEarlyAccess: by("paid_early_access"), otherOrUnrecognised: reassigned.filter(p => !known.includes(p.recipientReassignedReason as string)).length },
    receivedEarly: [...new Set(reassigned.map(p => p.recipientUserId))],
    displaced: [...new Set(reassigned.map(p => p.originalScheduledUserId).filter((x): x is string => !!x))],
    notes: ["A reassigned payout is recorded as what happened. It is not, by itself, evidence of better standing for the recipient or of fault by the displaced member.", "Paid early access is a purchased position and is kept apart from a promotion that followed a missed contribution."],
  };
}

// ── 3. Creator and leadership terms ─────────────────────────────────────────
// Who created the group, who leads it now, and the leader's OWN obligation record, kept apart from the group's.
export function describeLeadership(p: { createdBy: string | null; currentLeaderId: string | null; obligations: ClassifiedObligation[] }) {
  const own = p.currentLeaderId ? p.obligations.filter(o => o.userId === p.currentLeaderId && o.assessable) : [];
  const originalDefaults = own.filter(o => o.originalDefault).length;
  const sufficient = own.length >= MIN_ASSESSABLE_OBLIGATIONS;
  return {
    creatorIsCurrentLeader: p.createdBy != null && p.currentLeaderId != null ? p.createdBy === p.currentLeaderId : null,
    leaderOwnObligations: { assessable: own.length, originalDefaults, fulfilled: own.length - originalDefaults, sufficient, defaultRate: sufficient ? originalDefaults / own.length : null },
    notes: ["The leader's own record is the leader's, not the group's, and the group's record is not the leader's.", "Below the evidence floor the leader's rate is unknown, not good.", "This describes; leadership eligibility is unchanged and is decided elsewhere."],
  };
}

// ── 4. Individual versus collective attribution ─────────────────────────────
// Each member's share of the group's original defaults, with the denominator. No concentration threshold: the shares are reported, nothing is concluded from them.
export function attributeDefaults(obligations: ClassifiedObligation[]) {
  const assessable = obligations.filter(o => o.assessable);
  const sufficient = assessable.length >= MIN_ASSESSABLE_OBLIGATIONS;
  const defaults = assessable.filter(o => o.originalDefault);
  const perUser = new Map<string, { obligations: number; originalDefaults: number; personalDefaults: number }>();
  for (const o of assessable) {
    const r = perUser.get(o.userId) ?? { obligations: 0, originalDefaults: 0, personalDefaults: 0 };
    r.obligations++; if (o.originalDefault) r.originalDefaults++; if (o.personalDefault) r.personalDefaults++;
    perUser.set(o.userId, r);
  }
  return {
    sufficient, assessableObligations: assessable.length, groupOriginalDefaults: defaults.length,
    members: [...perUser.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([userId, r]) => ({ userId, ...r, shareOfGroupDefaults: sufficient && defaults.length > 0 ? r.originalDefaults / defaults.length : null })),
    notes: ["A share of the group's defaults is a fact about where misses occurred; it does not say whether the miss was the member's fault (see failure attribution).", "A group with no defaults has no shares: 'no defaults' is not a share of zero for anyone.", ...(sufficient ? [] : ["insufficient evidence: shares are unknown"])],
  };
}

// ── 5. Composition: unknown members ─────────────────────────────────────────
// Members whose risk could not be assessed are counted as unknown, separately from low/medium/high; they are never merged into a risk class here.
export function describeComposition(riskClasses: (string | null | undefined)[]) {
  const c = { low: 0, medium: 0, high: 0, unknown: 0 };
  for (const r of riskClasses) { if (r === "low" || r === "medium" || r === "high") c[r]++; else c.unknown++; }
  const total = riskClasses.length;
  return { total, ...c, assessedShare: total > 0 ? (total - c.unknown) / total : null, notes: ["Unknown members are not low risk and not high risk; the Health score's own treatment of them is unchanged and unmodified by this description."] };
}
