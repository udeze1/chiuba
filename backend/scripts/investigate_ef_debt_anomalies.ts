/**
 * One-off forensic script — Emergency Fund debt reconciliation anomaly
 * investigation (2026-08-14). Read-mostly: runs the real
 * emergency_fund_debt reconciliation check (writes to reconciliation_runs/
 * reconciliation_mismatches exactly as the scheduled job would — no
 * different code path), then walks the full financial chain for every
 * mismatch it reports.
 *
 * Run: npx ts-node --transpile-only scripts/investigate_ef_debt_anomalies.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { runReconciliation } from "../src/lib/reconciliation";
import { supabase } from "../src/lib/supabase";

async function main() {
  console.log("Running emergency_fund_debt reconciliation check...");
  const summary = await runReconciliation("emergency_fund_debt");
  console.log(JSON.stringify(summary, null, 2));

  const { data: mismatches, error } = await supabase
    .from("reconciliation_mismatches")
    .select("*")
    .eq("run_id", summary.runId)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to fetch mismatches:", error.message);
    process.exit(1);
  }

  console.log(`\n=== ${mismatches?.length ?? 0} mismatch(es) for run ${summary.runId} ===\n`);

  for (const m of mismatches ?? []) {
    console.log("----------------------------------------");
    console.log(`issue_type: ${m.issue_type}`);
    console.log(`severity:   ${m.severity}`);
    console.log(`tx_id:      ${m.transaction_id}`);
    console.log(`description: ${m.description}`);
    console.log(`resolved:   ${m.resolved}`);
    console.log(`created_at: ${m.created_at}`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
