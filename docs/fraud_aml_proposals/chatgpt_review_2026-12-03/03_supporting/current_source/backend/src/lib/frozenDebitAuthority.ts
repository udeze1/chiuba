import { hasExplicitPermission } from "./security";

// A1-A3 (Day 78): authority to authorise a debit from a FROZEN or CLOSED customer wallet (D-MF-35). Decisions (founder, Day 78): a dedicated least-privilege role that holds ONLY this key (never finance_reconciliation, never a
// wildcard); two individually named active holders; requester and approver always different people, no sole-founder exception.
//
// WHAT THIS MODULE DOES: it is the API-side policy. It (1) names the protected key and the role template, (2) refuses to grant or assign the key through the API, exactly like the Operating Funds protected keys
// (assigning named people is a founder-controlled DATABASE operation; nobody is created or assigned by code), (3) checks the key EXPLICITLY (a wildcard role never satisfies it), (4) takes the REQUESTER only from the authenticated session,
// never from a request body, and (5) plans an authorisation: two different holders, at least two holders in total, otherwise it fails closed.
// WHAT IT DOES NOT DO: the routes that use it (W7), the database function that re-verifies both identities (proposed migration 20261126130000_frozen_debit_authority_identity.sql, W8) and the amended ledger guard (20261117160000, W8). Until those exist and
// two real holders are assigned, the feature is unavailable: planAuthorisation answers "unavailable", it never pretends the two-holder requirement is met.

export const FROZEN_DEBIT_KEY = "authorise_frozen_debit";
/** The designation of the role, NOT a person. It carries only the protected key. Nobody is assigned to it by this code. */
export const FROZEN_DEBIT_ROLE_TEMPLATE = { name: "Frozen Debit Authoriser", permissions: { [FROZEN_DEBIT_KEY]: true } as Record<string, boolean> };
export const FROZEN_DEBIT_DBA_ONLY_MESSAGE = "The frozen-debit authorisation permission cannot be granted or assigned through the API, by anyone. A database administrator must make this assignment directly in the database, for two individually named people.";

type RoleLike = { permissions: Record<string, unknown> } | null | undefined;
type Perms = Record<string, unknown> | null | undefined;
// The API check is at least as strict as the database: the JSON string "true" is treated as a grant ATTEMPT here even though the database holder test accepts only the JSON boolean true.
const grants = (v: unknown): boolean => v === true || v === "true";
const hasKey = (permissions: Perms): boolean => !!permissions && typeof permissions === "object" && grants((permissions as Record<string, unknown>)[FROZEN_DEBIT_KEY]);

export const containsFrozenDebitKey = (permissions: Perms): boolean => hasKey(permissions);

/** A role is being CREATED or CHANGED: refuse if that would ADD the key the role does not already carry. null = allowed. Removing the key and editing other permissions stay possible so access can be withdrawn. */
export function refuseFrozenDebitPermissionGrant(next: Perms, current?: Perms): string | null {
  return hasKey(next) && !hasKey(current) ? FROZEN_DEBIT_DBA_ONLY_MESSAGE : null;
}
/** A person is being ASSIGNED to (invited into, granted, moved into) a role that carries the key: refuse. null = allowed. */
export function refuseFrozenDebitRoleAssignment(rolePermissions: Perms): string | null {
  return hasKey(rolePermissions) ? FROZEN_DEBIT_DBA_ONLY_MESSAGE : null;
}

/** Does this administrator's role hold the key EXPLICITLY? A wildcard role ("*" / "all") does not. */
export const holdsFrozenDebitAuthority = (role: RoleLike): boolean => hasExplicitPermission(role as { permissions: Record<string, boolean> } | null | undefined, FROZEN_DEBIT_KEY);

/** The requester is ALWAYS the authenticated administrator. Anything in a request body (requesterId, requester_id, requestedBy ...) is ignored. */
export const requesterFromSession = (req: { userId?: string | null; body?: unknown }): string | null => (typeof req.userId === "string" && req.userId.length > 0 ? req.userId : null);

// A5 (Day 83, delegated decision): WHAT an authorised frozen debit may be used for. DECISION: nothing, for now. Consumption stays DISABLED. The permitted-use set below is EMPTY and is a reviewed CODE constant, not configuration: enabling a transaction type needs
// BOTH a code change adding it here (reviewed and tested) AND the deployment setting FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES, so no configuration mistake can enable a debit of a restricted customer's wallet. Why none is safe today: the Day 8 founder policy allows an
// authorised debit only for clawbacks and court orders with verified legal authority, evidence, single use and expiry, but (1) the system has no defined destination for clawed-back money (a single-sided debit of a customer wallet would leave the books unbalanced), (2) no
// verification of legal authority exists beyond free-text evidence, and (3) the only transaction types that exist for a one-sided debit are outward payments (withdrawal, airtime, data, bill), where authorising the debit of a FROZEN customer's own payment is exactly what a freeze forbids.
// To enable a type later: define its counter-leg (destination account and double entry), the legal-authority verification, and the evidence the destination requires; add the type here; set the deployment variable; test on the disposable database first.
export const FROZEN_DEBIT_PERMITTED_USE: readonly string[] = [];
let permittedUse: readonly string[] = FROZEN_DEBIT_PERMITTED_USE;
/** TEST ONLY: replaces the permitted-use set. Refuses to run unless NODE_ENV is "test", so it cannot be used to enable consumption anywhere else. */
export function __setPermittedUseForTests(types: readonly string[]): void {
  if (process.env.NODE_ENV !== "test") throw new Error("the permitted-use set can only be changed by a reviewed code change");
  permittedUse = types;
}
/** Consumption is allowed for a transaction type ONLY if the reviewed code constant AND the deployment setting both name it. */
export const consumptionPermittedFor = (type: string, enabledByDeployment: readonly string[]): boolean => permittedUse.includes(type) && enabledByDeployment.includes(type);

export type AuthorisationPlan =
  | { ok: true; requesterId: string; approverId: string }
  | { ok: false; code: "unavailable_fewer_than_two_holders" | "requester_not_authenticated" | "requester_not_a_holder" | "approver_not_a_holder" | "same_person"; message: string };

/**
 * Pure decision for one authorisation. `holders` = the user ids of ACTIVE administrators whose role holds the key explicitly (read by the caller from the authoritative administrator records).
 * `approverId` must come from an approval recorded by a DIFFERENT authenticated administrator, never from the requester's request body.
 */
export function planAuthorisation(p: { sessionRequesterId: string | null; approverId: string | null; holders: readonly string[] }): AuthorisationPlan {
  const distinct = new Set(p.holders);
  if (distinct.size < 2) return { ok: false, code: "unavailable_fewer_than_two_holders", message: "Frozen-debit authorisation is unavailable: fewer than two active holders of the authority exist." };
  if (!p.sessionRequesterId) return { ok: false, code: "requester_not_authenticated", message: "The requester must be an authenticated administrator." };
  if (!distinct.has(p.sessionRequesterId)) return { ok: false, code: "requester_not_a_holder", message: "The requester does not hold the frozen-debit authority." };
  if (!p.approverId || !distinct.has(p.approverId)) return { ok: false, code: "approver_not_a_holder", message: "The approver is not an active holder of the frozen-debit authority." };
  if (p.approverId === p.sessionRequesterId) return { ok: false, code: "same_person", message: "The requester and the approver must be two different people." };
  return { ok: true, requesterId: p.sessionRequesterId, approverId: p.approverId };
}

/** Read-only view of where a request really stands (Day 89): GET routes never write, so a stored status that lags behind reality is corrected HERE for display only. Never used to authorise, consume or debit. */
export function effectiveRequestStatus(req: { status: string; request_expires_at?: string | null }, override: { consumed_at?: string | null; expires_at?: string | null } | null | undefined, now: Date = new Date()): string {
  if (req.status === "requested" && req.request_expires_at && new Date(req.request_expires_at).getTime() <= now.getTime()) return "expired";
  if (req.status === "authorised" && override) {
    if (override.consumed_at) return "consumed";
    if (override.expires_at && new Date(override.expires_at).getTime() <= now.getTime()) return "expired";
  }
  return req.status;
}
