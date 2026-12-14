import { describe, it, expect, vi } from "vitest";

// ISOLATED (no network, no database). Day 29, Step 2: the ONE canonical wildcard rule, TypeScript side.
// "*" (or its alias "all") grants wildcard authority ONLY when its JSON value is Boolean true. Everything else grants nothing.
// The SQL side (public.is_wildcard_permissions / active_owner_count) is proven separately on disposable V (tests/audit/sql/wildcard_strict_boolean.sql).
vi.mock("../../src/lib/supabase", () => ({ supabase: {} }));

import { grantsWildcard, isWildcardRole, hasPermission, hasExplicitPermission } from "../../src/lib/security";
import { holdsExplicit } from "../../src/lib/operatingFundsRbac";

// value, whether it grants wildcard
const CASES: Array<[string, unknown, boolean]> = [
  ["Boolean true", true, true],
  ["Boolean false", false, false],
  ['String "true"', "true", false],
  ['String "false"', "false", false],
  ["Number 1", 1, false],
  ["Number 0", 0, false],
  ["null", null, false],
  ["empty string", "", false],
  ["array", [true], false],
  ["object", { v: true }, false],
];

describe.each(["*", "all"])("canonical wildcard rule for the key %s", (key) => {
  it.each(CASES)("%s", (_label, value, grants) => {
    const perms = { [key]: value };
    expect(grantsWildcard(perms)).toBe(grants);
    expect(isWildcardRole({ permissions: perms })).toBe(grants);
    expect(hasPermission({ permissions: perms }, "some_ordinary_permission")).toBe(grants);
  });
  it("missing key", () => {
    expect(grantsWildcard({ other: true })).toBe(false);
    expect(hasPermission({ permissions: { other: true } }, "some_ordinary_permission")).toBe(false);
  });
});

describe("shapes that are not a permission object", () => {
  it.each([[null], [undefined], ["*"], [true], [1], [[]], [["*"]]])("%j grants nothing", (v) => {
    expect(grantsWildcard(v)).toBe(false);
    expect(isWildcardRole({ permissions: v })).toBe(false);
  });
  it("no role at all grants nothing", () => {
    expect(isWildcardRole(null)).toBe(false);
    expect(isWildcardRole(undefined)).toBe(false);
    expect(hasPermission(null, "x")).toBe(false);
  });
  it("an inherited (prototype) key is not a grant", () => {
    const proto = Object.create({ "*": true });
    expect(grantsWildcard(proto)).toBe(false);
  });
});

describe("explicit permissions keep their meaning", () => {
  it("an explicit permission set to Boolean true passes only that permission", () => {
    const role = { permissions: { view_audit_health: true } };
    expect(hasPermission(role, "view_audit_health")).toBe(true);
    expect(hasPermission(role, "manage_admins")).toBe(false);
  });
  it("an explicit permission set to false (or a string) does not pass", () => {
    expect(hasPermission({ permissions: { view_audit_health: false } }, "view_audit_health")).toBe(false);
    expect(hasPermission({ permissions: { view_audit_health: "true" } }, "view_audit_health")).toBe(false);
    expect(hasPermission({ permissions: { view_audit_health: 1 } }, "view_audit_health")).toBe(false);
  });
  it("a malformed wildcard does not disturb a valid explicit permission on the same role", () => {
    expect(hasPermission({ permissions: { "*": "false", manage_support: true } }, "manage_support")).toBe(true);
    expect(hasPermission({ permissions: { "*": "false", manage_support: true } }, "manage_admins")).toBe(false);
  });
});

describe("a valid wildcard keeps its ordinary permissions, and still cannot bypass explicit-only permissions", () => {
  const owner = { permissions: { "*": true } };
  it("passes any ordinary permission", () => {
    for (const k of ["manage_admins", "manage_system", "log_actions", "view_decisions"]) expect(hasPermission(owner, k)).toBe(true);
  });
  it("hasExplicitPermission is never satisfied by a wildcard", () => {
    expect(hasExplicitPermission(owner, "confirm_failure_attribution")).toBe(false);
    expect(hasExplicitPermission({ permissions: { all: true } }, "confirm_failure_attribution")).toBe(false);
    expect(hasExplicitPermission({ permissions: { confirm_failure_attribution: true } }, "confirm_failure_attribution")).toBe(true);
  });
  it("the protected operating-funds permissions are not satisfied by a wildcard", () => {
    for (const k of ["operating_funds_founder", "operating_funds_controller"]) {
      expect(holdsExplicit(owner, k)).toBe(false);
      expect(holdsExplicit({ permissions: { all: true } }, k)).toBe(false);
      expect(holdsExplicit({ permissions: { [k]: true } }, k)).toBe(true);
    }
  });
});

describe("a wildcard is not founder identity", () => {
  it("the helpers expose no founder notion and a wildcard role object carries no seat", () => {
    const role = { permissions: { "*": true } };
    expect(Object.keys(role)).toEqual(["permissions"]);
    expect(isWildcardRole(role)).toBe(true);
    // the only founder-related authority in the permission model is an explicit key a wildcard cannot satisfy
    expect(holdsExplicit(role, "operating_funds_founder")).toBe(false);
  });
});
