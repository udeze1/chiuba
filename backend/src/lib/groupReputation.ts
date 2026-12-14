import { supabase } from "./supabase";
import { loadGroupObligationEvidence, type GroupObligationEvidence } from "./groupObligationEvidence";

// ── Group Reputation — member × group relationship intelligence ─────────────
//
// Answers "how has this member behaved in THIS specific circle" — strictly
// scoped to (user_id, group_id). Deliberately NOT global Financial Identity,
// NOT global Trust Score, and NOT cross-group Group Behavior Intelligence
// (group_behavior_metrics has no group_id column at all — confirmed during
// the Phase 0 audit — it's a genuinely different, cross-group scope by
// design, untouched here).
//
// Pure read model: computed on demand from group_cycle_contributions,
// group_cycles, and group_emergency_fund_debts — the existing authoritative
// records. No new table, no cached/summary row, nothing here becomes a
// second source of truth. Every number is directly traceable back to the
// rows that produced it (returned in `evidence`).
//
// Same "counts as a completed contribution" status set the duplicate-
// contribution guard already uses (backend/src/routes/groups.ts, the
// PAID_STATUSES check ~line 386) — kept as an independent local copy
// rather than importing a route-local const into a lib file, but must stay
// in sync with that definition if it ever changes.
const COMPLETED_STATUSES = new Set(["paid_early", "paid_on_time", "paid_late", "recovered"]);
const ON_TIME_OR_EARLY_STATUSES = new Set(["paid_early", "paid_on_time"]);

export type ConfidenceTier = "building" | "established" | "proven";

export type GroupReputationResult = {
  groupId: string;
  userId: string;
  memberId: string;

  // ── The seven components, always shown distinctly — never collapsed ──────
  contributionsCompleted: number;
  cyclesCompleted: number;
  missedContributions: number;
  recoveredContributions: number;
  defaults: {
    outstandingCount: number;
    outstandingAmount: number;
    recoveredCount: number;
    recoveredAmount: number;
  };
  participation: number | null; // null = no decided cycles yet (genuinely no evidence, not a 0)
  reliability: number | null;   // 0-100, null = no basis yet
  reputation: number | null;    // 0-100, null = no basis yet
  confidenceTier: ConfidenceTier;

  // ── Evidence backing the two computed scores, so neither is ever opaque ──
  evidence: {
    eligibleCycles: number;
    onTimeRate: number | null;
    completionRate: number | null;
    recoveryQuality: number | null;
    outstandingDefaultPenaltyApplied: boolean;
    consecutiveOnTime: number;
  };

  // Raw per-cycle history — same shape the existing leader-only /history
  // endpoint already returned, kept so that endpoint's one real caller
  // (GroupLeaderDashboardScreen's history modal) can be pointed at this
  // richer response without losing anything it already renders.
  history: { cycle: number; status: string; date: string | null }[];

  // ── Stage 3 / Phase 6 (F-16, F-48): additive fields. Every field above is unchanged, so the existing API consumers keep working. ──
  /** Every miss ever recorded, INCLUDING those later recovered (missedContributions counts only rows that are missed right now). */
  originalDefaults: number;
  /** The payment completion share. Same value as `participation`, named for what it measures (participation beyond payments is not recorded anywhere). */
  paymentCompletionRate: number | null;
  /** The same member and group, derived from the immutable obligation evidence (Stage 1 log) instead of the stored status label; null when unavailable. */
  obligationEvidence: GroupObligationEvidence | null;
};

const OUTSTANDING_DEFAULT_PENALTY = 0.25;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function confidenceTierFor(cyclesCompleted: number): ConfidenceTier {
  // Thresholds are a fixed sample-size floor on individual cycles, not a
  // claim about completing a full rotation — a circle's actual length is
  // the group's member count (N members = N cycles = 1 circle) and varies
  // per group, so "12" cannot represent "one full rotation" in general.
  // Approved reputation formula/thresholds are unchanged by this correction.
  if (cyclesCompleted >= 12) return "proven";
  if (cyclesCompleted >= 3) return "established";
  return "building";
}

// Computes Group Reputation for one member in one group. Returns null only
// if the member isn't actually in this group (nothing to compute) — a
// member with zero contribution history still gets a real result object,
// just with null scores and confidenceTier "building".
export async function computeGroupReputation(groupId: string, userId: string): Promise<GroupReputationResult | null> {
  const { data: member } = await supabase
    .from("group_members")
    .select("id, user_id, consecutive_on_time")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!member) return null;

  const [contributionsRes, cyclesRes, debtsRes] = await Promise.all([
    supabase
      .from("group_cycle_contributions")
      .select("cycle_number, status, paid_at")
      .eq("group_id", groupId)
      .eq("member_id", member.id)
      .order("cycle_number", { ascending: true }),
    supabase
      .from("group_cycles")
      .select("cycle_number, status, due_date")
      .eq("group_id", groupId),
    supabase
      .from("group_emergency_fund_debts")
      .select("status, original_amount, repaid_amount, remaining_amount")
      .eq("group_id", groupId)
      .eq("user_id", userId),
  ]);

  const contributions = contributionsRes.data ?? [];
  const cycles = cyclesRes.data ?? [];
  const debts = debtsRes.data ?? [];

  const completedCycleNumbers = new Set(
    cycles.filter(c => c.status === "completed").map(c => c.cycle_number)
  );
  const dueDateByCycle = new Map(cycles.map(c => [c.cycle_number, c.due_date]));

  // ── 1. Contributions completed / recovered / missed ─────────────────────
  // "Decided" rows only (excludes status='pending' — a cycle still
  // collecting, or not yet past its own grace period, isn't a fair
  // judgment either way; matches Phase 1's "eligible cycles" definition
  // exactly, derived from row existence rather than re-deriving membership
  // windows independently — openCycle() only ever creates a row for members
  // who were active at the moment a cycle opened, so a mid-cycle joiner
  // simply has no row for cycles before they joined, with no special-casing
  // needed here).
  const decided = contributions.filter(c => c.status !== "pending");
  const contributionsCompleted = contributions.filter(c => COMPLETED_STATUSES.has(c.status)).length;
  const recoveredContributions = contributions.filter(c => c.status === "recovered").length;
  const missedContributions = contributions.filter(c => c.status === "missed").length;
  const onTimeOrEarlyCount = contributions.filter(c => ON_TIME_OR_EARLY_STATUSES.has(c.status)).length;

  // ── 2. Cycles completed ──────────────────────────────────────────────────
  // Deliberately distinct from "contributions completed": a member can pay
  // early while the group's own cycle is still collecting from others —
  // group_cycles.status only flips to 'completed' once the payout for that
  // cycle actually lands (payoutEngine.ts). "Cycles completed" is the group
  // having formally closed a cycle in which this member's own obligation
  // was met — never the reverse (a member never gets credit for a cycle the
  // group closed while their own row was still an unrecovered miss).
  const cyclesCompleted = contributions.filter(
    c => COMPLETED_STATUSES.has(c.status) && completedCycleNumbers.has(c.cycle_number)
  ).length;

  // ── 3. Defaults / Emergency Fund obligations ─────────────────────────────
  // Only rows that exist at all — reconcileEmergencyFundDebtsForCycle only
  // ever creates one when a miss genuinely required a real EF disbursement,
  // not for every miss. Outstanding and recovered are reported as separate
  // counts/amounts, never merged into one figure.
  const outstandingDebts = debts.filter(d => d.status === "outstanding" || d.status === "partially_repaid");
  const recoveredDebts = debts.filter(d => d.status === "repaid");
  const defaults = {
    outstandingCount: outstandingDebts.length,
    outstandingAmount: outstandingDebts.reduce((sum, d) => sum + (d.remaining_amount ?? 0), 0),
    recoveredCount: recoveredDebts.length,
    recoveredAmount: recoveredDebts.reduce((sum, d) => sum + (d.repaid_amount ?? d.original_amount ?? 0), 0),
  };
  const hasOutstandingDefault = defaults.outstandingCount > 0;

  // ── 4. Participation ─────────────────────────────────────────────────────
  const eligibleCycles = decided.length;
  const participation = eligibleCycles > 0 ? round2(contributionsCompleted / eligibleCycles) : null;

  // ── 5. Reliability (this group only) ─────────────────────────────────────
  // on-time-or-early rate (primary) + current streak relative to this
  // member's own decided history (rewards sustained consistency, not just a
  // raw average) + the same hard, present-day-only penalty pattern
  // groupHealth.ts already uses for its own EF-usage penalty — subtractive
  // only, lifts automatically once the debt is actually repaid.
  const onTimeRate = eligibleCycles > 0 ? round2(onTimeOrEarlyCount / eligibleCycles) : null;
  const streakRatio = eligibleCycles > 0 ? round2(Math.min(1, (member.consecutive_on_time ?? 0) / eligibleCycles)) : null;
  let reliability: number | null = null;
  if (onTimeRate !== null && streakRatio !== null) {
    const reliabilityRaw = (onTimeRate * 0.7) + (streakRatio * 0.3) - (hasOutstandingDefault ? OUTSTANDING_DEFAULT_PENALTY : 0);
    reliability = Math.round(Math.min(100, Math.max(0, reliabilityRaw * 100)));
  }

  // ── 6. Recovery quality ──────────────────────────────────────────────────
  // 1.0 if this member has never missed; otherwise the share of misses they
  // actually recovered from (paid late after being marked missed) — rewards
  // fixing a mistake distinctly from never making one, and distinctly from
  // making one and never fixing it.
  const totalMissedEver = missedContributions + recoveredContributions;
  const recoveryQuality = totalMissedEver === 0 ? 1.0 : round2(recoveredContributions / totalMissedEver);

  // ── 7. Group Reputation (final) ──────────────────────────────────────────
  // raw = (on_time_rate × 0.40) + (completion_rate × 0.35) + (recovery_quality × 0.15) − outstanding_default_penalty
  // completion_rate here is participation (§4) — the approved Phase 5 formula.
  let reputation: number | null = null;
  if (onTimeRate !== null && participation !== null) {
    const raw = (onTimeRate * 0.40) + (participation * 0.35) + (recoveryQuality * 0.15) - (hasOutstandingDefault ? OUTSTANDING_DEFAULT_PENALTY : 0);
    reputation = Math.round(Math.min(100, Math.max(0, raw * 100)));
  }

  const confidenceTier = confidenceTierFor(cyclesCompleted);
  let obligationEvidence: GroupObligationEvidence | null = null;
  try { obligationEvidence = await loadGroupObligationEvidence({ userId, groupId }); } catch (e) { console.error("[GROUP_REPUTATION] obligation evidence unavailable:", (e as Error).message); }

  return {
    groupId,
    userId,
    memberId: member.id,
    contributionsCompleted,
    cyclesCompleted,
    missedContributions,
    recoveredContributions,
    defaults,
    participation,
    reliability,
    reputation,
    confidenceTier,
    evidence: {
      eligibleCycles,
      onTimeRate,
      completionRate: participation,
      recoveryQuality: totalMissedEver === 0 ? null : recoveryQuality, // null when there's nothing to recover from — 1.0 would misleadingly look like an earned result
      outstandingDefaultPenaltyApplied: hasOutstandingDefault,
      consecutiveOnTime: member.consecutive_on_time ?? 0,
    },
    history: contributions.map(c => ({
      cycle: c.cycle_number,
      status: c.status,
      date: c.paid_at ?? dueDateByCycle.get(c.cycle_number) ?? null,
    })),
    originalDefaults: missedContributions + recoveredContributions,
    paymentCompletionRate: participation,
    obligationEvidence,
  };
}
