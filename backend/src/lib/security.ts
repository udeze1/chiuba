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

/**
 * THE canonical wildcard rule (Day 29). A permission set is a wildcard ONLY when its "*" key (or its "all" alias) holds the JSON Boolean true.
 * "true", "false", 1, 0, null, "", arrays, objects and a missing key all grant nothing. Same rule as the database function
 * public.is_wildcard_permissions(jsonb); the two must never drift apart. A wildcard is ordinary broad permission: it is NOT founder identity,
 * does not occupy a founder seat, and never satisfies an explicit-only permission (see hasExplicitPermission).
 */
export function grantsWildcard(permissions: unknown): boolean {
  if (permissions === null || typeof permissions !== "object" || Array.isArray(permissions)) return false;
  const own = (k: string) => Object.prototype.hasOwnProperty.call(permissions, k) && (permissions as Record<string, unknown>)[k] === true;
  return own("*") || own("all");
}

/**
 * Day 31: the wildcard keys that are PRESENT in a permission object but do not hold a JSON Boolean (the same invariant as the database constraint
 * admin_roles_wildcard_keys_boolean). [] = fine, including when neither key is present. The database is the final enforcement; this lets an API answer with a clear message first.
 */
export function malformedWildcardKeys(permissions: unknown): string[] {
  if (permissions === null || typeof permissions !== "object" || Array.isArray(permissions)) return [];
  return ["*", "all"].filter((k) => Object.prototype.hasOwnProperty.call(permissions, k) && typeof (permissions as Record<string, unknown>)[k] !== "boolean");
}

export function isWildcardRole(role: { permissions: unknown } | null | undefined): boolean {
  return !!role && grantsWildcard(role.permissions);
}

export function hasPermission(
  role: { permissions: Record<string, unknown> } | null | undefined,
  permission: string
): boolean {
  if (!role) return false;
  if (grantsWildcard(role.permissions)) return true;
  return role.permissions[permission] === true;
}
