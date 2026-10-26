import "dotenv/config";
/**
 * READ-ONLY. Judges whether the nightly reconciliation ran unattended and completely on a given Nigerian (WAT) date, from the
 * scheduler's and the reconciliation engine's own run logs: every job once and on time, inside its timeout, no overlap, all 11
 * required checks completed, budgets with headroom. It writes nothing, so it may be pointed at staging or production.
 *
 *   npx ts-node scripts/verify_scheduler_evidence.ts 2026-11-03          (a WAT date, after 04:30 WAT that day)
 *
 * Exit code 0 only if every item passed. A night in which the scheduler was never running prints every job as "did not
 * execute": that is the honest result, not an error in this script.
 */
import { supabase } from "../src/lib/supabase";
import { readAll } from "../src/lib/pagedRead";
import { evaluateSchedulerEvidence, watInstant, type SchedulerRunRow, type ReconRunRow } from "../src/lib/reconciliationEvidence";

async function main() {
  const watDate = process.argv[2];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(watDate ?? "")) { console.error("Usage: verify_scheduler_evidence.ts YYYY-MM-DD (a WAT date)"); process.exit(2); }
  const from = new Date(watInstant(watDate, 0)).toISOString(), to = new Date(watInstant(watDate, 24 * 60)).toISOString();
  const project = (process.env.SUPABASE_URL ?? "").replace(/^https?:\/\//, "").split(".")[0];

  const schedulerRuns = await readAll<SchedulerRunRow>((a, b) => supabase.from("scheduler_runs")
    .select("job_name, status, started_at, completed_at, duration_ms, errors").gte("started_at", from).lt("started_at", to)
    .in("job_name", ["recon_ledger", "recon_transactions", "recon_groups", "recon_provider", "recon_controls", "settlement_batch_processing", "reconciliation_coverage_watchdog"])
    .order("started_at", { ascending: true }).order("id", { ascending: true }).range(a, b));
  const reconRuns = await readAll<ReconRunRow>((a, b) => supabase.from("reconciliation_runs")
    .select("id, run_type, status, started_at, completed_at, metadata").gte("started_at", from).lt("started_at", to)
    .order("started_at", { ascending: true }).order("id", { ascending: true }).range(a, b));

  const report = evaluateSchedulerEvidence({ watDate, schedulerRuns, reconRuns });
  console.log(`Project ${project} | WAT date ${watDate} | ${schedulerRuns.length} scheduler run(s), ${reconRuns.length} reconciliation run(s) in the day`);
  for (const i of report.items) console.log(`${i.ok ? "PASS" : "FAIL"}  ${i.id}  —  ${i.detail}`);
  console.log("\nRuntime per check (s):", JSON.stringify(report.runtimeSeconds));
  console.log(report.ok ? "\nEVIDENCE COMPLETE: the nightly reconciliation ran unattended and completely." : "\nEVIDENCE INCOMPLETE: do not call the scheduler verified.");
  process.exit(report.ok ? 0 : 1);
}
main().catch(err => { console.error(err); process.exit(2); });
