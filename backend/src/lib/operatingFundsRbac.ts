// Operating-account funding authority (D-MF-29 rule 6). The two approval permissions are PROTECTED: they are never satisfied by the owner wildcard, and they can NOT be granted or assigned through the API by
// anyone, the founder included. Granting one (putting it in a role, or placing a person in a role that carries it) is a database-administrator action performed directly in the database; a database trigger
// (supabase/proposed/20261113120000_operating_account_controls.sql, guard_protected_funding_grants) refuses every API role. The API checks below exist to give a clear answer BEFORE any write is attempted; the
// database is the authority. Reductions are not blocked: deactivating an approver, removing a key from a role and editing a role's other permissions stay possible through the API so access can be withdrawn.
// How the first assignment is done: docs/evidence/money_movement_closure/operating_account_policy_implementation_2026-11-13.md.
export const FUNDING_FOUNDER_KEY = "operating_funds_founder";
export const FUNDING_CONTROLLER_KEY = "operating_funds_controller";
export const FUNDING_MANAGE_KEY = "manage_operating_funds";
export const PROTECTED_FUNDING_KEYS = [FUNDING_FOUNDER_KEY, FUNDING_CONTROLLER_KEY] as const;

/** What the API says when someone tries to grant or assign a protected funding permission. */
export const DBA_ONLY_MESSAGE = "Operating-funds approval permissions cannot be granted or assigned through the API, by anyone. A database administrator must make this assignment directly in the database.";

/** The designation of the independent second approver. A ROLE, not a person: nobody is created or assumed. Until it is assigned (by a database administrator) to a real person the funding route cannot complete. */
export const FINANCE_OPERATIONS_CONTROLLER_ROLE = {
  name: "Finance & Operations Controller",
  permissions: { view_money_integrity: true, view_financial_trace: true, [FUNDING_MANAGE_KEY]: true, [FUNDING_CONTROLLER_KEY]: true } as Record<string, boolean>,
};

type RoleLike = { permissions: Record<string, boolean> } | null | undefined;
type Perms = Record<string, unknown> | null | undefined;

/** Does this role hold the key EXPLICITLY (a wildcard does not count)? */
export const holdsExplicit = (role: RoleLike, key: string): boolean => !!role && role.permissions[key] === true;

// The database reads a permission as granted when `permissions ->> key = 'true'`, which is also true for the JSON STRING "true". The API check must be at least as strict, or a string value would slip past it.
const grants = (v: unknown): boolean => v === true || v === "true";
const hasKey = (permissions: Perms, key: string): boolean => !!permissions && typeof permissions === "object" && grants((permissions as Record<string, unknown>)[key]);

/** Does this permission set grant a protected funding key? */
export const containsProtectedFundingKey = (permissions: Perms): boolean => PROTECTED_FUNDING_KEYS.some((k) => hasKey(permissions, k));

/**
 * A role's permissions are being CREATED or CHANGED. Refuse if that would add a protected key the role does not already carry (an increase of authority). Creating a role with a key is always an increase; keeping
 * a key the role already has, removing one, and editing other permissions are not. null = allowed; otherwise the message to return.
 */
export function refuseProtectedPermissionGrant(next: Perms, current?: Perms): string | null {
  const added = PROTECTED_FUNDING_KEYS.some((k) => hasKey(next, k) && !hasKey(current, k));
  return added ? DBA_ONLY_MESSAGE : null;
}

/** A person is being ASSIGNED to (invited into, granted, or moved into) a role. Refuse if that role carries a protected key. null = allowed. */
export function refuseProtectedRoleAssignment(rolePermissions: Perms): string | null {
  return containsProtectedFundingKey(rolePermissions) ? DBA_ONLY_MESSAGE : null;
}
