import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Area 1: documentation-as-test of the dependency analysis behind the least-privilege plan for the leftover verification-run admin accounts. SOURCE-LEVEL only (no database).
const BACKEND = path.join(__dirname, "..", "..");
const ROOT = path.join(BACKEND, "..");
const read = (p: string) => fs.readFileSync(path.join(BACKEND, p), "utf8");
const walk = (d: string, out: string[] = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (["node_modules", ".git", "dist", "coverage"].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (/\.(ts|js|sql|yml|yaml|json|sh)$/.test(e.name)) out.push(p); } return out; };

describe("no script, test or workflow depends on a specific leftover account", () => {
  const files = [...walk(path.join(BACKEND, "scripts")), ...walk(path.join(BACKEND, "src")), ...walk(path.join(BACKEND, "tests")), ...walk(path.join(ROOT, ".github"))];
  it("no UUID of an admin account is hard-coded as an actor or login in any script, source file or workflow", () => {
    const hits = files.filter(f => /admin_users[^\n]{0,200}['"][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}['"]/i.test(fs.readFileSync(f, "utf8")));
    expect(hits.map(h => path.relative(ROOT, h))).toEqual([]);
  });
  it("the accumulation came from verification scripts that insert a fresh admin per run: the two that created the nine now remove theirs; the rest are listed so the fix can be completed", () => {
    const cleans = (t: string) => /admin_users"\)\s*\.(delete|update)/.test(t);
    for (const f of ["verify_suspense_deletion_recovery_reversal.ts", "verify_chiuba_operating_mfb_mirror.ts"]) { const t = read("scripts/" + f).replace(/\r\n/g, "\n"); expect(cleans(t), f).toBe(true); expect(t, f).toContain("createdAdminUserIds.push(admin.userId)"); expect(t, f).toContain("await removeCreatedAdmins();\n  process.exit(failures === 0 ? 0 : 1);"); }
    const creators = fs.readdirSync(path.join(BACKEND, "scripts")).filter(f => /^(verify_|phase\d)/.test(f) && /admin_users"\)\s*\.insert/.test(read("scripts/" + f)));
    expect(creators.length).toBeGreaterThanOrEqual(10);
    expect(creators.filter(f => !cleans(read("scripts/" + f))).sort()).toEqual(["verify_idempotency_hardening.ts", "verify_layer17_support.ts", "verify_notification_inbox.ts", "verify_support_p0.ts", "verify_support_p1.ts", "verify_support_p2.ts"]);   // still to be fixed the same way (support-role scripts)
  });
});

describe("what the verification scripts need from the ROLE risk_officer (so the role must not be stripped)", () => {
  it("the scripts that create a risk_officer admin require the role to hold reverse_transactions; others read manage_system", () => {
    for (const f of ["verify_suspense_deletion_recovery_reversal.ts", "verify_chiuba_operating_mfb_mirror.ts"]) { const t = read("scripts/" + f); expect(t, f).toMatch(/createAdmin\([^)]*"risk_officer", "reverse_transactions"\)/); expect(t, f).toContain("role missing"); }
    for (const f of ["verify_layer20_system_intelligence.ts", "verify_maintenance_mode.ts", "verify_operational_intelligence.ts"]) expect(read("scripts/" + f), f).toContain('eq("name", "risk_officer")');
    expect(read("scripts/verify_layer20_system_intelligence.ts")).toMatch(/risk_officer role has manage_system/);
  });
});

describe("no script grants an attribution key, and the only grant/removal scripts are the explicit Stage 3B data-change files", () => {
  it("the four attribution keys appear in no verification script", () => {
    const scripts = fs.readdirSync(path.join(BACKEND, "scripts")).filter(f => /^verify_/.test(f));
    for (const f of scripts) expect(/record_failure_cause|confirm_failure_attribution|resolve_attribution_conflict|correct_failure_attribution/.test(read("scripts/" + f)), f).toBe(false);
  });
  it("the deactivation script is a PLAN: its only UPDATE is commented out, so executing the file changes nothing", () => {
    const sql = read("scripts/stage3b_leftover_test_admin_deactivation_PLAN.sql"); const live = sql.split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    expect(/\bUPDATE\b|\bDELETE\b|\bINSERT\b|\bDROP\b|\bALTER\b/i.test(live)).toBe(false); expect(live).toMatch(/SELECT r\.name AS role/); expect(sql).toMatch(/NOT EXECUTED/); expect(sql).toMatch(/dev_edition_super_admin/);
  });
});
