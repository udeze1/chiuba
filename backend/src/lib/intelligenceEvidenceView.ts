import { supabase } from "./supabase";
import { loadUserCycleCounts, loadGroupCycleCounts } from "./completedCycles";
import { loadPostPayoutPerformance } from "./postPayoutPerformance";
import { observeCapital } from "./capitalDwell";
import { computeFinancialExposure } from "./financialExposure";
import { buildFinancialIdentityRecord } from "./financialIdentityRecord";
import { compareIdentityDualRun } from "./identityDualRun";
import { computeCollectiveObligationHealth } from "./groupHealthEvidence";
import { getGroupComposition } from "./groupHealth";
import { classifyAll, loadObligationEvents } from "./obligationClassification";
import { loadObligationExemptions } from "./obligationExemptions";
import { compareDecisions, equivalenceSummary } from "./legacyCounterComparison";
import { loadRankingEvidence } from "./rankingEvidence";
import { STAGE3_CALCULATION_VERSIONS } from "./intelligenceVersions";
import { describePayoutPositions, describeEarlyPayouts, describeLeadership, attributeDefaults } from "./groupDescriptiveEvidence";

// Stage 3 integration: the READ-ONLY exposure of the Stage 3 intelligence outputs that previously had no consumer. It computes nothing new and writes nothing: each block
// calls the module that owns the measure and reports it with its evidence. A block that cannot be read is reported as UNAVAILABLE with the reason, never as an empty or
// zero result (unknown is not zero). The stored Group Behaviour evidence is returned as stored (with its calculation version and as-of time) next to a live recomputation so
// a stale or missing stored row is visible. No identity numbers, hashes or provider references are returned (financialIdentityRecord already excludes them).
// Consumers: the admin operations routes (routes/adminOps.ts), which sit behind the admin guard. Decision Snapshot integration is a recorded dependency, not done here.

export type Block<T> = { available: true; data: T } | { available: false; reason: string };
async function block<T>(f: () => Promise<T>): Promise<Block<T>> {
  try { return { available: true, data: await f() }; } catch (e) { return { available: false, reason: (e as Error).message }; }
}

/** Stage 3B R4: the explainable four-part Financial Identity record as a block that says "unavailable" with a reason instead of failing the page. Read-only. */
export async function identityRecordBlock(userId: string) { return block(() => buildFinancialIdentityRecord(userId)); }

export async function buildUserIntelligenceView(userId: string, now: Date = new Date()) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const [completedCycles, postPayoutLive, storedBehaviour, capital, capitalRetention, exposure, identityRecord, legacyDecisions] = await Promise.all([
    block(() => loadUserCycleCounts(userId)),
    block(() => loadPostPayoutPerformance(userId, now)),
    block(async () => {
      const { data, error } = await sb.from("group_behavior_metrics").select("computed_at, inputs_snapshot").eq("user_id", userId).eq("window_type", "lifetime").maybeSingle();
      if (error) throw new Error(error.message);
      return data ? { computedAt: data.computed_at as string | null, postPayoutPerformance: (data.inputs_snapshot?.post_payout_performance ?? null) as unknown } : null;
    }),
    block(() => observeCapital(userId, now)),
    // the nightly capital_retention_metrics rows (one per window): calculated by the scheduler job and previously read by nothing
    block(async () => { const { data, error } = await sb.from("capital_retention_metrics").select("*").eq("user_id", userId); if (error) throw new Error(error.message); return (data ?? []) as Record<string, unknown>[]; }),
    block(() => computeFinancialExposure(userId)),
    block(() => buildFinancialIdentityRecord(userId)),
    // FD-01: what the legacy counters would decide (removal, promotion, early-payout clean history) beside what the obligation evidence says, per group. Report only.
    block(async () => {
      const { data, error } = await sb.from("group_members").select("group_id, total_contributions_made, total_contributions_missed, consecutive_missed_cycles").eq("user_id", userId);
      if (error) throw new Error(error.message);
      const events = await loadObligationEvents({ userId });
      const classified = classifyAll(events, await loadObligationExemptions([...new Set(events.map(e => e.obligation_id))]));
      const perGroup = ((data ?? []) as { group_id: string; total_contributions_made: number | null; total_contributions_missed: number | null; consecutive_missed_cycles: number | null }[]).map(m => ({
        groupId: m.group_id, comparison: compareDecisions({ made: m.total_contributions_made ?? 0, missed: m.total_contributions_missed ?? 0, consecutiveMissed: m.consecutive_missed_cycles ?? 0 }, classified.filter(o => o.groupId === m.group_id)),
      }));
      return { perGroup, summary: equivalenceSummary(perGroup.map(g => g.comparison)), note: "Report only: no decision consumer reads this. Counters remain the compatibility data the decisions use." };
    }),
  ]);
  return {
    userId, asOf: now.toISOString(), calculationVersions: STAGE3_CALCULATION_VERSIONS,
    notes: ["Read-only view of calculated evidence. Nothing here is a score input unless the owning module says so; none of it is a lending, eligibility or ranking decision.", "An unavailable block means the evidence could not be read; it does not mean zero."],
    completedCycles, postPayout: { live: postPayoutLive, stored: storedBehaviour }, capitalDwell: capital, capitalRetention, legacyCounterDecisions: legacyDecisions, exposure, financialIdentityRecord: identityRecord,
    // Stage 3B D8: the dual-run - the four-part record is authoritative; the legacy composite is compared beside it, with each difference and its cause. Computed on read; not stored; not a decision input.
    financialIdentityDualRun: identityRecord.available ? { available: true as const, data: compareIdentityDualRun(identityRecord.data) } : { available: false as const, reason: identityRecord.reason },
  };
}

export async function buildGroupIntelligenceView(groupId: string, now: Date = new Date()) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const [completedCycles, collective, composition, rankingEvidence, descriptive] = await Promise.all([
    // FD-03: explicit measured / insufficient / missing per ranking input, beside the live order and an unknown-aware shadow order. Report only.

    block(() => loadGroupCycleCounts(groupId)),
    block(() => computeCollectiveObligationHealth(groupId)),
    block(() => getGroupComposition(groupId)),
    block(() => loadRankingEvidence(groupId)),
    block(async () => {
      const [{ data: g, error: ge }, { data: members, error: me }, { data: payoutEvents, error: pe }] = await Promise.all([
        sb.from("groups").select("created_by, max_members").eq("id", groupId).maybeSingle(),
        sb.from("group_members").select("user_id, role, status, payout_position").eq("group_id", groupId).neq("status", "invited"),
        sb.from("events").select("transaction_id, destination_id, payload").eq("event_type", "payout_requested").eq("aggregate_id", groupId),
      ]);
      if (ge || me || pe) throw new Error((ge ?? me ?? pe).message);
      const events = await loadObligationEvents({ groupId });
      const exemptions = await loadObligationExemptions([...new Set(events.map(e => e.obligation_id))]);
      const obligations = classifyAll(events, exemptions);
      const list = (members ?? []) as { user_id: string; role: string; status: string; payout_position: number | null }[];
      const leader = list.find(m => m.role === "leader" && m.status !== "removed" && m.status !== "left")?.user_id ?? null;
      return {
        payoutPositions: describePayoutPositions(list, g?.max_members ?? null),
        earlyAndReassignedPayouts: describeEarlyPayouts((payoutEvents ?? []).map((e: { transaction_id: string | null; destination_id: string | null; payload: Record<string, unknown> | null }) => ({
          recipientUserId: String(e.destination_id ?? (e.payload?.recipientUserId ?? "")), originalScheduledUserId: (e.payload?.originalScheduledUserId as string | undefined) ?? null,
          recipientReassignedReason: (e.payload?.recipientReassignedReason as string | undefined) ?? null, transactionId: e.transaction_id,
        }))),
        leadership: describeLeadership({ createdBy: g?.created_by ?? null, currentLeaderId: leader, obligations }),
        defaultAttribution: attributeDefaults(obligations),
      };
    }),
  ]);
  return {
    groupId, asOf: now.toISOString(), calculationVersions: STAGE3_CALCULATION_VERSIONS,
    notes: ["Read-only descriptive evidence. None of it changes Group Health, payout order, eligibility or leadership; unknown is reported as unavailable or null, never as zero."],
    completedCycles, collectiveObligationHealth: collective, composition, rankingEvidence, descriptive,
  };
}
