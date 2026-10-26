import "../tests/guard/assertScriptTarget";
/**
 * Measures how long each of the 11 required reconciliation checks takes on the project it is pointed at, then suggests the
 * group budgets (twice the measured total, in 5-minute steps) and says whether the current ones have the headroom.
 *
 * It WRITES: each check records a reconciliation run, items and findings, exactly as the nightly job does. For that reason it
 * is behind the test-target guard: it refuses production, the shared development project, and any project that is not on
 * the approved list with ALLOW_LIVE_TESTS=1. Run it on the approved staging project, on a copy of production-shaped data.
 *
 *   npx ts-node scripts/measure_reconciliation_runtimes.ts [--repeat 3]
 *
 * Output: a table (seconds per check, slowest of the repeats), the budget verdict per group, and a JSON file next to this
 * script's working directory (reconciliation-runtimes-<timestamp>.json) to attach to the acceptance report.
 */
import fs from "node:fs";
import { runReconciliation, REQUIRED_CHECKS } from "../src/lib/reconciliation";
import { RECONCILIATION_GROUPS } from "../src/lib/reconciliationSchedule";
import { suggestBudgetsMinutes, HEADROOM_FACTOR } from "../src/lib/reconciliationEvidence";

async function main() {
  const repeatArg = process.argv.indexOf("--repeat");
  const repeats = repeatArg > -1 ? Math.max(1, Number(process.argv[repeatArg + 1]) || 1) : 1;
  const project = (process.env.SUPABASE_URL ?? "").replace(/^https?:\/\//, "").split(".")[0];
  console.log(`Measuring ${REQUIRED_CHECKS.length} checks x ${repeats} on project ${project}. VFD_MOCK_MODE=${process.env.VFD_MOCK_MODE ?? "(unset)"}`);

  const seconds: Record<string, number | null> = {};
  const detail: Record<string, Array<{ seconds: number; status: string; items: number; mismatches: number; critical: number; error?: string }>> = {};
  for (const check of REQUIRED_CHECKS) {
    detail[check] = [];
    for (let i = 0; i < repeats; i++) {
      const started = Date.now();
      try {
        const run = await runReconciliation(check);
        detail[check].push({ seconds: Math.round((Date.now() - started) / 1000), status: run.status, items: run.itemsChecked, mismatches: run.mismatchCount, critical: run.criticalCount, error: run.error });
      } catch (err) {
        detail[check].push({ seconds: Math.round((Date.now() - started) / 1000), status: "failed", items: 0, mismatches: 0, critical: 0, error: (err as Error).message });
      }
    }
    const ok = detail[check].filter(d => d.status === "completed");
    seconds[check] = ok.length === detail[check].length ? Math.max(...ok.map(d => d.seconds)) : null;     // a check that failed has no valid runtime
    console.log(`${check.padEnd(26)} ${seconds[check] === null ? "FAILED (no valid runtime): " + detail[check].find(d => d.status !== "completed")?.error : seconds[check] + " s"}  items=${detail[check][0].items}`);
  }

  const suggested = suggestBudgetsMinutes(seconds);
  console.log("\nGroup budgets (current -> suggested, minutes; headroom factor " + HEADROOM_FACTOR + "x):");
  for (const g of RECONCILIATION_GROUPS) {
    const total = g.types.map(t => seconds[t]);
    const measured = total.some(t => t === null) ? "n/a" : String((total as number[]).reduce((a, b) => a + b, 0)) + " s";
    const enough = suggested[g.name] !== null && suggested[g.name]! <= g.budgetMs / 60_000;
    console.log(`${g.name.padEnd(20)} measured ${measured.padEnd(8)} current ${g.budgetMs / 60_000} -> suggested ${suggested[g.name] ?? "n/a"}  ${suggested[g.name] === null ? "CANNOT JUDGE" : enough ? "OK" : "TOO TIGHT: raise the budget (and its timeout)"}`);
  }

  const file = `reconciliation-runtimes-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  fs.writeFileSync(file, JSON.stringify({ project, measuredAt: new Date().toISOString(), repeats, seconds, detail, suggestedBudgetMinutes: suggested }, null, 2));
  console.log(`\nWrote ${file}`);
  if (Object.values(seconds).some(v => v === null)) { console.error("At least one check FAILED: its runtime is not valid."); process.exitCode = 1; }
}
main().catch(err => { console.error(err); process.exit(1); });
