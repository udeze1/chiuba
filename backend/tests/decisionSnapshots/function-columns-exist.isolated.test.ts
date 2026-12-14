import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Guard against a mistake found on 2026-11-05: a database function referenced a column that does not exist on Chiuba-dev (group_behavior_metrics.computation_version). The real-engine test fixtures had been
// given that column by hand, so the tests passed while the live function failed. This test checks every "alias.column" the snapshot migrations use against the GENERATED TYPES of the live schema
// (supabase/schema.ts, regenerated from Chiuba-dev), which a hand-built fixture cannot influence. Source-level: no database.
const ROOT = path.join(__dirname, "..", "..", "..");
const schema = fs.readFileSync(path.join(ROOT, "supabase", "schema.ts"), "utf8").replace(/\r\n/g, "\n");
const pub = schema.slice(schema.indexOf("  public: {"));
const columnsOf = (table: string): Set<string> => {
  const m = new RegExp(`^      ${table}: \\{\\n        Row: \\{\\n([\\s\\S]*?)\\n        \\}\\n`, "m").exec(pub);
  if (!m) throw new Error(`table ${table} not found in supabase/schema.ts`);
  return new Set([...m[1].matchAll(/^          (\w+)\??:/gm)].map(x => x[1]));
};
const ALIASES: Record<string, string> = { te: "trust_engine", gbm: "group_behavior_metrics", gm: "group_members", g: "groups", g2: "groups", mm: "group_migration_members" };
const code = (file: string) => fs.readFileSync(path.join(ROOT, "supabase", "migrations", file), "utf8").replace(/--[^\n]*/g, "");
// only the body of decision_payout_ranking_inputs (the other functions in the older migration use other aliases)
const body = (sql: string) => { const i = sql.indexOf("FUNCTION public.decision_payout_ranking_inputs"); return sql.slice(i, sql.indexOf("END $$;", i)); };

describe("columns used by the ranking-inputs function exist in the live schema types", () => {
  for (const file of ["20261101100000_decision_snapshots.sql", "20261105110000_decision_snapshot_trust_confidence_and_window.sql"]) {
    it(`${file}: every alias.column reference is a real column`, () => {
      const sql = body(code(file)); const missing: string[] = [];
      for (const [alias, table] of Object.entries(ALIASES)) {
        const cols = columnsOf(table);
        for (const m of sql.matchAll(new RegExp(`\\b${alias}\\.(\\w+)`, "g"))) if (!cols.has(m[1])) missing.push(`${alias}.${m[1]} (${table})`);
      }
      expect([...new Set(missing)]).toEqual([]);
    });
  }
  it("the guard can fail: a reference to a column that does not exist is detected", () => {
    const bad = body(code("20261105110000_decision_snapshot_trust_confidence_and_window.sql")) + " gbm.computation_version";
    const cols = columnsOf("group_behavior_metrics"); expect([...bad.matchAll(/\bgbm\.(\w+)/g)].some(m => !cols.has(m[1]))).toBe(true);
  });
  it("the generated types are fresh: they contain the decision snapshot tables and the function", () => {
    for (const t of ["decision_snapshots", "decision_snapshot_candidates", "decision_snapshot_links", "decision_snapshot_failures"]) expect(() => columnsOf(t), t).not.toThrow();
    expect(pub).toContain("decision_payout_ranking_inputs");
  });
});
