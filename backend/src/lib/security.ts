import { supabase } from "./supabase";

// ── Layer 18 — Security Library ────────────────────────────────────────────────
//
// Spec: Layer G — Audit & Observability ("Trust Memory System")
// Rule: "If it affects money or system state → it must be logged"
//
// Uses existing tables (no new schema):
//   admin_actions — immutable audit trail of every admin operation

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// ── Admin action audit trail ───────────────────────────────────────────────────
// Every admin operation (freeze, unfreeze, reversal, KYC override, etc.) must
// be logged with before/after state so it can be reproduced during an audit.
// Writes to admin_actions — immutable, never updated or deleted.

export async function logAdminAction(params: {
  actorId:          string;            // admin user_id performing the action
  actionType:       string;            // e.g. "freeze_account", "reverse_transaction", "kyc_override"
  targetEntityType: string;            // "user" | "transaction" | "group" | "account" | ...
  targetEntityId?:  string;
  beforeState?:     Record<string, unknown> | null;
  afterState?:      Record<string, unknown> | null;
  reason?:          string;
  metadata?:        Record<string, unknown>;
}): Promise<void> {
  const { error } = await supabase.from("admin_actions").insert({
    org_id:             ORG_ID,
    actor_id:           params.actorId,
    action_type:        params.actionType,
    target_entity_type: params.targetEntityType,
    target_entity_id:   params.targetEntityId  ?? null,
    before_state:       params.beforeState      ?? null,
    after_state:        params.afterState       ?? null,
    reason:             params.reason           ?? null,
    metadata:           params.metadata         ?? null,
  });

  if (error) console.error("[SECURITY] logAdminAction failed:", error.message);
}

// ── Admin action query helpers ─────────────────────────────────────────────────

export async function getAdminActions(params: {
  actorId?:         string;
  targetEntityId?:  string;
  actionType?:      string;
  limit?:           number;
}) {
  let query = supabase
    .from("admin_actions")
    .select("*")
    .eq("org_id", ORG_ID)
    .order("created_at", { ascending: false })
    .limit(params.limit ?? 50);

  if (params.actorId)        query = query.eq("actor_id", params.actorId);
  if (params.targetEntityId) query = query.eq("target_entity_id", params.targetEntityId);
  if (params.actionType)     query = query.eq("action_type", params.actionType);

  const { data } = await query;
  return data ?? [];
}

// ── RBAC permission check ──────────────────────────────────────────────────────
// Checks if a loaded adminRole has a specific permission key set to true.
// Use this inside admin route handlers for fine-grained access control.

/**
 * Stage 3B R2 (I-13): an EXPLICIT permission. Unlike hasPermission, a wildcard ("*" / "all") role does NOT satisfy it: the key must be present and exactly true on the role.
 * Used for permissions where "every administrator" must never be enough (confirming a member's responsibility, resolving an attribution conflict). A super-admin who is meant to hold
 * the authority must be granted the key by name.
 */
export function hasExplicitPermission(
  role: { permissions: Record<string, boolean> } | null | undefined,
  permission: string
): boolean {
  return !!role && role.permissions[permission] === true;
}

export function hasPermission(
  role: { permissions: Record<string, boolean> } | null | undefined,
  permission: string
): boolean {
  if (!role) return false;
  // Superadmin: permissions.* or permissions.all = true
  if (role.permissions["*"] || role.permissions["all"]) return true;
  return role.permissions[permission] === true;
}
