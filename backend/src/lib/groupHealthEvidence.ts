import { supabase } from "./supabase";
import { classifyAll, loadObligationEvents } from "./obligationClassification";
import { loadObligationExemptions } from "./obligationExemptions";
import { summariseObligations, type GroupObligationEvidence } from "./groupObligationEvidence";

// Stage 3 / Phase 6 (matrix M-G01, M-G02, M-G05, M-G06, M-G07, M-G08; findings F-18, F-54): the COLLECTIVE condition of a savings group from dated obligation evidence,
// kept apart from any individual's Group Behaviour. A READ MODEL (shadow): it does not change groups.group_health_score, the early-payout gate, or any decision.
//   collective      the group's obligations as a whole (same derivation as the individual view; rates carry denominators; unknown below the floor)
//   activeMembers   the same, restricted to members still in the group
//   removedMembers  the same, for members who left or were removed: their history stays in the record but is reported separately instead of silently depressing
//                   (or being erased from) the group's totals
//   membership      retention and churn with denominators
// Health must not be used to judge any one member, and a member's Group Behaviour must not be inferred from the group.

export type CollectiveObligationHealth = {
  groupId: string;
  collective: GroupObligationEvidence;
  activeMembers: GroupObligationEvidence;
  removedMembers: GroupObligationEvidence;
  membership: { everMembers: number; active: number; completed: number; left: number; removed: number; retentionRate: number | null; churnRate: number | null; note?: string };
};

export async function computeCollectiveObligationHealth(groupId: string): Promise<CollectiveObligationHealth> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const events = await loadObligationEvents({ groupId });
  const exemptions = await loadObligationExemptions([...new Set(events.map(e => e.obligation_id))]);
  const classified = classifyAll(events, exemptions);
  const { data: members } = await sb.from("group_members").select("user_id, status").eq("group_id", groupId).neq("status", "invited");
  const list = (members ?? []) as { user_id: string; status: string }[];
  const gone = new Set(list.filter(m => m.status === "removed" || m.status === "left").map(m => m.user_id));
  const { data: g } = await sb.from("groups").select("contribution_amount").eq("id", groupId).maybeSingle();
  const amount: Record<string, number> = g?.contribution_amount != null ? { [groupId]: Number(g.contribution_amount) } : {};

  const ever = list.length;
  const count = (s: string) => list.filter(m => m.status === s).length;
  const left = count("left"), removed = count("removed");
  return {
    groupId,
    collective: summariseObligations(classified, { groupId }, amount),
    activeMembers: summariseObligations(classified.filter(c => !gone.has(c.userId)), { groupId }, amount),
    removedMembers: summariseObligations(classified.filter(c => gone.has(c.userId)), { groupId }, amount),
    membership: {
      everMembers: ever, active: count("active"), completed: count("completed"), left, removed,
      retentionRate: ever >= 3 ? Math.round(((ever - left - removed) / ever) * 10000) / 10000 : null,
      churnRate: ever >= 3 ? Math.round(((left + removed) / ever) * 10000) / 10000 : null,
      ...(ever < 3 ? { note: "fewer than 3 members ever: retention and churn are unknown" } : {}),
    },
  };
}
