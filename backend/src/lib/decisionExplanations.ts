import { supabase } from "./supabase";
import { hasPermission } from "./security";
import { loadSnapshot, compareWithPrevious, explainRanking } from "./decisionSnapshots";

// Restricted access to decision explanations (register D-S2-07, APPROVED IN PRINCIPLE: a `view_decisions` permission, super-admin only at first, every access
// audit-logged, members never see other members' decision records). The privacy/legal review (D-S2-06) is still open, so this is OFF by its own switch:
// ENABLE_DECISION_EXPLANATIONS (default off). While off the route answers 404 as if it did not exist: no data is read and nothing is exposed.
//
// Rules enforced here:
//  - permission: hasPermission(role, "view_decisions"). Only a role holding that key, or the all-permissions super-admin role, passes; no role is granted the key today.
//  - audit: an admin_actions row is written BEFORE any decision data is returned, and if that write fails NOTHING is returned (fail closed). logAdminAction swallows
//    errors, so this module writes the row itself and checks the result.
//  - no member-facing path exists: the only caller is the admin router, behind the admin guard chain.

export const decisionExplanationsEnabled = () => process.env.ENABLE_DECISION_EXPLANATIONS === "true";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ExplanationResult = { status: number; body: Record<string, unknown> };

export async function viewDecisionExplanation(p: { actorId: string; role: { name: string; permissions: Record<string, boolean> } | null | undefined; snapshotId: string }): Promise<ExplanationResult> {
  if (!decisionExplanationsEnabled()) return { status: 404, body: { error: "Not found" } };
  if (!hasPermission(p.role, "view_decisions")) return { status: 403, body: { error: "Missing permission: view_decisions" } };
  if (!UUID.test(p.snapshotId)) return { status: 400, body: { error: "Invalid decision id" } };
  const loaded = await loadSnapshot(p.snapshotId);
  if (!loaded) return { status: 404, body: { error: "Decision not found" } };

  // Audit FIRST. No audit row, no data.
  const audit = await supabase.from("admin_actions").insert({
    org_id: process.env.CHIUBA_ORG_ID ?? "chiuba-main", actor_id: p.actorId, action_type: "view_decision_explanation", target_entity_type: "decision_snapshot", target_entity_id: p.snapshotId,
    before_state: null, after_state: null, reason: null,
    metadata: { decision_type: loaded.snapshot.decision_type, category: loaded.snapshot.category, subject_user_id: loaded.snapshot.subject_user_id, group_id: loaded.snapshot.group_id },
  });
  if (audit.error) {
    console.error("[decision-explanations] audit write failed; nothing returned:", audit.error.message);
    return { status: 503, body: { error: "The access could not be audit-logged, so nothing was returned. Please try again." } };
  }
  const previous = await compareWithPrevious(p.snapshotId);
  const s = loaded.snapshot;
  return {
    status: 200,
    body: {
      decision: { id: s.id, category: s.category, decision_type: s.decision_type, subject_user_id: s.subject_user_id, group_id: s.group_id, decided_at: s.decided_at, outcome: s.outcome,
        outcome_detail: s.outcome_detail, inputs: s.inputs, engine_version: s.engine_version, policy_versions: s.policy_versions, thresholds: s.thresholds, reason_codes: s.reason_codes,
        explanation: s.explanation, missing_evidence: s.missing_evidence, source_timestamps: s.source_timestamps, responsible_process: s.responsible_process },
      candidates: loaded.candidates,
      links: loaded.links,
      ranking_explanations: s.category === "ranking" ? Object.fromEntries(loaded.candidates.map(c => [c.subject_user_id, explainRanking(loaded.candidates, c.subject_user_id)])) : undefined,
      previous,
    },
  };
}
