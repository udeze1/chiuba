import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// R-01 (Day 107, review package): the release candidate must NOT contain the workstreams the founder excluded. This is an unconditional guard on the candidate itself,
// independent of any other test's conditional assertion: if one of these files appears in the candidate, this test fails.
const ROOT = path.resolve(__dirname, "../../..");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));

describe("R-01 release candidate: excluded workstreams are absent", () => {
  it("the A5 frozen-debit role-seed proposal is not in the candidate (A5 stays disabled; no roles, holders or permissions are seeded by this release)", () => {
    expect(exists("supabase/proposed/20261126130000_frozen_debit_role_seed.sql")).toBe(false);
    expect(exists("supabase/migrations/20261126130000_frozen_debit_role_seed.sql")).toBe(false);
  });

  it("no migration in the candidate seeds a frozen-debit holder or grants the authorise_frozen_debit key to any role", () => {
    const dir = path.join(ROOT, "supabase", "migrations");
    for (const f of fs.readdirSync(dir).filter(n => /\.sql$/.test(n))) {
      const sql = fs.readFileSync(path.join(dir, f), "utf8").replace(/--.*$/gm, "");
      // a migration may DEFINE or REFUSE the key; it must not INSERT it into a role
      expect(/insert\s+into\s+(public\.)?admin_roles[\s\S]{0,400}authorise_frozen_debit/i.test(sql), f).toBe(false);
    }
  });

  it("the production switch for the corrected suspense refund and for fee retry are not defaulted ON anywhere in the shipped example environment files", () => {
    for (const rel of [".env.example", "backend/.env.development.example"]) {
      if (!exists(rel)) continue;
      const t = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(/^\s*(SUSPENSE_EXTERNAL_REFUND_ENABLED|OUTWARD_FEE_RETRY_ENABLED)\s*=\s*true\s*$/im.test(t), rel).toBe(false);
    }
  });
});
