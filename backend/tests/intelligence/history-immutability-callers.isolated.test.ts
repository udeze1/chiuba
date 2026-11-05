import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// F-DB-1: the seven intelligence history tables are append-only at the database level (migration 20261103110000). No application code or maintained script may try to
// update, delete or truncate them. ISOLATED source scan (verification level 1); the database behaviour itself was verified on Chiuba-dev (see the Stage 3 closure report).
const ROOT = path.join(__dirname, "..", "..");
const HISTORY = ["behavioral_metrics_history", "behavioral_signals_history", "capacity_metrics_history", "group_behavior_metrics_history", "trust_engine_history", "rule_definitions_history", "financial_identity_history"];
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (e.name === "node_modules" ? [] : files(path.join(dir, e.name))) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []);
const flat = (s: string) => s.replace(/\s+/g, " ");

describe("nothing mutates the append-only history tables", () => {
  it("no source file or script updates, deletes, upserts or truncates a history table (including via a computed `${table}_history` name)", () => {
    const offenders: string[] = [];
    for (const f of [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "scripts"))]) {
      const src = flat(fs.readFileSync(f, "utf8"));
      for (const t of HISTORY) {
        const call = new RegExp("from\\(\\s*[\"'`]" + t + "[\"'`]\\s*\\)\\s*\\.\\s*(update|delete|upsert)\\(");
        const trunc = new RegExp("truncate[^;]{0,40}" + t, "i");
        if (call.test(src) || trunc.test(src)) offenders.push(`${path.relative(ROOT, f)} -> ${t}`);
      }
      if (/from\(\s*`\$\{[^}]+\}_history`\s*\)\s*\.\s*(update|delete|upsert)\(/.test(src)) offenders.push(`${path.relative(ROOT, f)} -> computed *_history`);
    }
    expect(offenders).toEqual([]);
  });
  it("the integration test retires its isolated test user without deleting immutable history", () => {
    const src = fs.readFileSync(path.join(ROOT, "scripts", "integration-test.ts"), "utf8");
    expect(src).not.toMatch(/financial_identity_history"\)\.delete\(/);
    expect(src).toContain("ban_duration"); expect(src).toContain("immutable history row(s) (by design)");
  });
  it("the migration covers exactly the seven approved tables, keeps SELECT/INSERT, changes no policy, and records its rollback", () => {
    const sql = fs.readFileSync(path.join(ROOT, "..", "supabase", "migrations", "20261103110000_intelligence_history_append_only.sql"), "utf8");
    const code = sql.split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    const listed = (code.match(/'([a-z_]+_history)'/g) ?? []).map(x => x.replace(/'/g, ""));
    expect([...new Set(listed)].sort()).toEqual([...HISTORY].sort());
    expect(code).toContain("REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM PUBLIC, anon, authenticated, service_role");
    expect(code).not.toMatch(/REVOKE[^;]*\b(SELECT|INSERT)\b/); expect(code).not.toMatch(/DROP POLICY|CREATE POLICY|DROP TABLE|ALTER TABLE[^;]*(DROP|ADD COLUMN)|DELETE FROM|UPDATE public|TRUNCATE public/i);
    expect(sql).toContain("-- ROLLBACK"); expect(code).toContain("evidence_block_mutation"); expect(code).toContain("ENABLE ALWAYS TRIGGER");
  });
});
