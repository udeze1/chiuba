import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ROLE_CATALOG, FOUNDER_ONLY, RETIRED_PERMISSIONS } from "../../src/config/adminRoleCatalog";

// Stage 3 Batch 2: every permission the backend enforces has a defined home; nothing depends solely on a wildcard; no control is claimed that does not exist.
// The enforced set is derived from the SOURCE (hasPermission, requireAdminPermission, requirePermission, need(...), PERMISSION constants), so a new enforced key fails this test until it is placed.
const SRC = path.resolve(__dirname, "../../src");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]).filter(f => f.endsWith(".ts"));
function enforcedKeys(): Set<string> {
  const keys = new Set<string>();
  const re = /hasPermission\([^,)]+,\s*["'`]([a-z_]+)["'`]|requireAdminPermission\(\s*["'`]([a-z_]+)["'`]|requirePermission\(\s*["'`]([a-z_]+)["'`]|\bneed\(\s*["'`]([a-z_]+)["'`]|PERMISSION\s*=\s*["'`]([a-z_]+)["'`]/g;
  for (const f of walk(SRC)) for (const line of fs.readFileSync(f, "utf8").split("\n")) { if (/^\s*(\/\/|\*)/.test(line)) continue; for (const m of line.matchAll(re)) keys.add(m[1] || m[2] || m[3] || m[4] || m[5]); }
  return keys;
}
const homes = new Set<string>([...Object.values(ROLE_CATALOG).flat(), ...FOUNDER_ONLY]);

describe("admin permission coverage (Stage 3 Batch 2)", () => {
  const enforced = enforcedKeys();
  it("the source enforces a substantial, known set of permissions (guards the scanner itself)", () => { expect(enforced.size).toBeGreaterThanOrEqual(40); for (const k of ["review_kyc", "view_sensitive_identity", "review_identity_conflicts", "approve_erasure", "manage_admins"]) expect(enforced.has(k), k).toBe(true); });
  it("every enforced permission has a home in a named role or in FOUNDER_ONLY (none relies on the wildcard alone)", () => { expect([...enforced].filter(k => !homes.has(k)).sort()).toEqual([]); });
  it("no catalog permission is unenforced: nothing is granted that guards no route", () => { expect([...homes].filter(k => !enforced.has(k)).sort()).toEqual([]); });
  it("retired permissions are not granted anywhere", () => { for (const k of RETIRED_PERMISSIONS) { expect(homes.has(k), k).toBe(false); expect(enforced.has(k), k).toBe(false); } });
  it("no named role carries the wildcard", () => { for (const [name, perms] of Object.entries(ROLE_CATALOG)) expect(perms.includes("*"), name).toBe(false); });
  it("founder-only permissions are not also given to a named role", () => { const named = new Set(Object.values(ROLE_CATALOG).flat()); expect(FOUNDER_ONLY.filter(k => named.has(k))).toEqual([]); });
  it("identity-document access needs view_sensitive_identity and only the investigation role holds it", () => { const holders = Object.entries(ROLE_CATALOG).filter(([, p]) => p.includes("view_sensitive_identity")).map(([n]) => n); expect(holders).toEqual(["compliance_investigation"]); });
  it("Tier 2/3 approval and disputed-identity assignment are not permissions: nothing in the catalog can grant them", () => { for (const k of homes) expect(k).not.toMatch(/tier_?[23]|assign_held|assign_identity/i); });
});
