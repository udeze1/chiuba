/**
 * Recomputes the daily financial_metrics rows for the last N days (default 35)
 * with the current definitions (TPV types only, ledger-backed revenue). The rows
 * are derived data: they are rebuilt from transactions and the ledger and
 * overwrite themselves (upsert by day), so this is safe to repeat.
 *
 * Run: npx ts-node --transpile-only scripts/recompute_financial_metrics.ts [days]
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { computeFinancialMetrics } from "../src/lib/analytics";

const days = Number(process.argv[2] ?? 35);
(async () => {
  for (let i = days; i >= 1; i--) {
    const d = new Date(Date.now() + 3_600_000 - i * 86_400_000).toISOString().slice(0, 10);
    await computeFinancialMetrics(d);
    process.stdout.write(`${d} `);
  }
  console.log("\nDone.");
  process.exit(0);
})();
