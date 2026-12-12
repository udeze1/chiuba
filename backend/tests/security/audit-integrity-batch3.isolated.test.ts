import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 Batch 3: audit integrity. Source guards (the closed forging route). Further audit-reliability tests are added below as call-site groups are migrated.
const SRC = path.join(__dirname, "..", "..", "src");
const src = (...p: string[]) => fs.readFileSync(path.join(SRC, ...p), "utf8");

describe("the audit-forging route is closed", () => {
  const s = src("index.ts");
  const start = s.indexOf('app.post("/security/admin-actions"');
  const handler = s.slice(start, s.indexOf("\n});", start) + 4);
  it("exists only as a 410 refusal", () => {
    expect(start).toBeGreaterThan(0);
    expect(handler).toContain("res.status(410)");
    expect(handler).toContain("AUDIT_WRITE_CLOSED");
  });
  it("its handler writes nothing: no audit writer, no request body, no database access", () => {
    expect(handler).not.toMatch(/logAdminAction|recordAudit|writeAuditLog|req\.body|supabase/);
  });
  it("no other route lets a caller supply the action type of an administrator audit entry", () => {
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith(".ts") && /actionType:\s*(req\.body|body\.|req\.query)/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(SRC, p).split(path.sep).join("/"));
      }
    };
    walk(SRC);
    expect(hits).toEqual([]);
  });
});

describe("every audit write goes through the tiered helper (coverage by construction)", () => {
  const files: Array<{ rel: string; text: string }> = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push({ rel: path.relative(SRC, p).split(path.sep).join("/"), text: fs.readFileSync(p, "utf8") }); } };
  walk(SRC);
  const code = (t: string) => t.split(/\r?\n/).filter(l => { const s = l.trim(); return !s.startsWith("//") && !s.startsWith("*"); }).join("\n");
  it("the old fail-open writer is called nowhere (it remains only as its own definition)", () => {
    const hits = files.filter(f => f.rel !== "lib/security.ts" && /logAdminAction\(/.test(code(f.text))).map(f => f.rel);
    expect(hits).toEqual([]);
  });
  // Two pre-existing writers have their OWN, already-compliant mechanism and are outside the logAdminAction inventory (documented in the closure packet):
  //  decisionExplanations.ts  = audit FIRST, 503 and no data if the row cannot be written (fail-closed by design);
  //  chargebackFollowUps.ts   = a retry-until-complete recovery sweep that records `pending: admin_audit` and is re-run by a scheduled job (never silent).
  const ALLOWED_OWN_AUDIT = ["lib/decisionExplanations.ts", "lib/chargebackFollowUps.ts"];
  it("nothing writes admin_actions directly except the tiered helper and the legacy definition", () => {
    const hits = files.filter(f => !["lib/security.ts", "lib/auditReliable.ts", ALLOWED_OWN_AUDIT[0], ALLOWED_OWN_AUDIT[1]].includes(f.rel) && /from\("admin_actions"\)\s*\.insert/.test(code(f.text))).map(f => f.rel);
    expect(hits).toEqual([]);
  });
  it("every Tier B / Tier C call carries an idempotency key", () => {
    const bad: string[] = [];
    for (const f of files) { if (f.rel === "lib/auditReliable.ts") continue; const t = code(f.text); for (const m of t.matchAll(/\b(auditBestEffort|auditAsync)\(\{([^]{0,400})/g)) { if (!/key:/.test(m[2].split("});")[0])) bad.push(f.rel); } }
    expect(bad).toEqual([]);
  });
  it("the three Tier C sites are exactly mfa_verified, intelligence_readiness_evaluated and dev_tool_*", () => {
    const c: string[] = [];
    for (const f of files) { if (f.rel === "lib/auditReliable.ts") continue; const lines = code(f.text).split("\n"); lines.forEach((l, i) => { if (/\bauditAsync\(\{/.test(l)) { const w = lines.slice(i, i + 12).join(" "); const m = w.match(/actionType:\s*(`[^`]*`|"[^"]*")/); c.push(m ? m[1].replace(/["`]/g, "") : "?"); } }); }
    expect(c.sort()).toEqual(["dev_tool_${action}", "intelligence_readiness_evaluated", "mfa_verified"].sort());
  });
});
