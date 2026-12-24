import { supabase } from "./supabase";
import { newAuditKey, auditBestEffort } from "./auditReliable";

// Maker-checker for the admin actions that move the most money.
//
// A reversal or a suspense refund at or above the threshold cannot be done by
// one admin alone. The first admin asks (an `approval_requested` row), a
// DIFFERENT admin who holds the same permission approves (`approval_granted`),
// and the first admin then repeats the action, which consumes the approval
// (`approval_consumed`). Each step is an immutable row in admin_actions, so the
// whole decision is in the audit trail and no new table is needed.
//
// The threshold comes from ADMIN_APPROVAL_THRESHOLD_NGN. Unset means ₦100,000 in
// production and OFF elsewhere; 0 turns it off explicitly. Approvals expire
// after 24 hours.

export type ApprovableAction = "reverse_transaction" | "suspense_refund";
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PRODUCTION_THRESHOLD_NGN = 100_000;

export function approvalThreshold(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.ADMIN_APPROVAL_THRESHOLD_NGN;
  if (raw !== undefined && raw !== "") {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : DEFAULT_PRODUCTION_THRESHOLD_NGN;
  }
  return env.NODE_ENV === "production" ? DEFAULT_PRODUCTION_THRESHOLD_NGN : 0;
}

export const needsApproval = (amount: number, threshold: number): boolean => threshold > 0 && amount >= threshold;

type Row = { id: string; actor_id: string; action_type: string; created_at: string; metadata: Record<string, unknown> | null };

export type ApprovalState =
  | { state: "none" }
  | { state: "pending"; requestId: string; requestedAt: string }
  | { state: "granted"; requestId: string; approvedBy: string }
  | { state: "expired" };

// Decides where an action stands, from the approval rows recorded for it.
// Rows must all be for the same action and target. Pure.
export function evaluateApproval(rows: Row[], requesterId: string, now: number): ApprovalState {
  const live = (r: Row) => now - new Date(r.created_at).getTime() <= APPROVAL_TTL_MS;
  const requests = rows.filter((r) => r.action_type === "approval_requested" && r.actor_id === requesterId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (requests.length === 0) return { state: "none" };

  let sawExpired = false;
  for (const req of requests) {
    if (!live(req)) { sawExpired = true; continue; }
    const consumed = rows.some((r) => (r.action_type === "approval_consumed" || r.action_type === "approval_rejected") && r.metadata?.requestId === req.id);
    if (consumed) continue;
    // Only a different admin can approve, and only after the request.
    const grant = rows.find((r) => r.action_type === "approval_granted" && r.metadata?.requestId === req.id && r.actor_id !== requesterId && r.created_at >= req.created_at);
    if (grant) return { state: "granted", requestId: req.id, approvedBy: grant.actor_id };
    return { state: "pending", requestId: req.id, requestedAt: req.created_at };
  }
  return sawExpired ? { state: "expired" } : { state: "none" };
}

async function loadRows(action: ApprovableAction, targetId: string): Promise<Row[]> {
  const { data, error } = await supabase
    .from("admin_actions")
    .select("id, actor_id, action_type, created_at, metadata")
    .in("action_type", ["approval_requested", "approval_granted", "approval_consumed", "approval_rejected"])
    .eq("target_entity_id", targetId)
    .contains("metadata", { action })
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Could not read approvals: ${error.message}`);
  return (data ?? []) as Row[];
}

export type ApprovalGate =
  | { blocked: false; requestId: string | null }
  | { blocked: true; status: 409; body: { error: string; approvalRequired: true; approvalStatus: "requested" | "pending" | "expired_requested" } };

// Call before moving money. If the amount is below the threshold, passes. If an
// approval exists for this admin, passes and returns its request id so the
// caller can consume it after success. Otherwise records a request (once) and
// blocks.
export async function checkApproval(params: {
  action: ApprovableAction; targetType: string; targetId: string; amount: number; requesterId: string; reason: string;
}): Promise<ApprovalGate> {
  const threshold = approvalThreshold();
  if (!needsApproval(params.amount, threshold)) return { blocked: false, requestId: null };

  const st = evaluateApproval(await loadRows(params.action, params.targetId), params.requesterId, Date.now());
  if (st.state === "granted") return { blocked: false, requestId: st.requestId };

  const note = `Needs a second admin's approval (amount ₦${Math.round(params.amount).toLocaleString("en-NG")} is at or above ₦${threshold.toLocaleString("en-NG")}).`;
  if (st.state === "pending") {
    return { blocked: true, status: 409, body: { error: `${note} A request is already waiting for another admin to approve it in Money, Approvals.`, approvalRequired: true, approvalStatus: "pending" } };
  }
  await auditBestEffort({ key: newAuditKey(), 
    actorId: params.requesterId, actionType: "approval_requested", targetEntityType: params.targetType, targetEntityId: params.targetId,
    reason: params.reason, metadata: { action: params.action, amount: params.amount },
  });
  return { blocked: true, status: 409, body: { error: `${note} A request has been recorded; ask another admin to approve it in Money, Approvals, then repeat this action.`, approvalRequired: true, approvalStatus: st.state === "expired" ? "expired_requested" : "requested" } };
}

export async function consumeApproval(gate: { requestId: string | null }, params: { action: ApprovableAction; targetType: string; targetId: string; actorId: string }): Promise<void> {
  if (!gate.requestId) return;
  await auditBestEffort({ key: newAuditKey(), 
    actorId: params.actorId, actionType: "approval_consumed", targetEntityType: params.targetType, targetEntityId: params.targetId,
    metadata: { action: params.action, requestId: gate.requestId },
  });
}

export interface PendingApproval { requestId: string; action: ApprovableAction; targetType: string; targetId: string; requestedBy: string; requestedAt: string; amount: number | null; reason: string | null }

// Requests still waiting for a decision, newest first (for the Approvals page).
export async function listPendingApprovals(): Promise<PendingApproval[]> {
  const since = new Date(Date.now() - APPROVAL_TTL_MS).toISOString();
  const { data: reqs, error } = await supabase
    .from("admin_actions")
    .select("id, actor_id, target_entity_type, target_entity_id, reason, created_at, metadata")
    .eq("action_type", "approval_requested").gte("created_at", since).order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  if (!reqs || reqs.length === 0) return [];
  const { data: decided } = await supabase
    .from("admin_actions").select("metadata").in("action_type", ["approval_granted", "approval_consumed", "approval_rejected"]).gte("created_at", since).limit(1000);
  const done = new Set((decided ?? []).map((d) => (d.metadata as Record<string, unknown> | null)?.requestId as string));
  return reqs.filter((r) => !done.has(r.id as string)).map((r) => ({
    requestId: r.id as string, action: (r.metadata as any)?.action, targetType: r.target_entity_type as string, targetId: r.target_entity_id as string,
    requestedBy: r.actor_id as string, requestedAt: r.created_at as string, amount: ((r.metadata as any)?.amount as number) ?? null, reason: r.reason as string | null,
  }));
}
