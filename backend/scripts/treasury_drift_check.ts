/**
 * OW-93 read-only treasury drift check (accepted historical exception + new drift). Changes NOTHING.
 *   npx tsx scripts/treasury_drift_check.ts --project-ref <ref>     prints one line per treasury account, the accepted exception on its own line, any NEW drift, and duplicate event groups
 * Exit code 0 = every account equals its accepted difference and there is no new duplicate group; 1 = new drift or a new duplicate; 2 = could not measure.
 * The project ref must equal the one in SUPABASE_URL. No secrets or customer data are printed.
 */
import { checkTreasuryDrift } from "../src/lib/treasuryDrift";

const arg = (n: string): string | undefined => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
(async () => {
  const ref = arg("--project-ref"); const url = process.env.SUPABASE_URL ?? "";
  if (!ref || !url.includes(ref)) { console.error("ABORT: --project-ref must equal the project in SUPABASE_URL"); process.exit(2); }
  const r = await checkTreasuryDrift();
  if (!r.measured) { console.error("NOT MEASURED:", r.reason); process.exit(2); }
  for (const a of r.accounts) {
    console.log(`${a.accountType} ${a.accountId.slice(0, 8)} stored=${a.stored} derived=${a.derived} difference=${a.difference} accepted=${a.acceptedDifference ?? "none"} NEW=${a.newDrift} status=${a.status.toUpperCase()}` +
      (a.sinceBaseline ? ` since-baseline: counter ${a.sinceBaseline.counterMovement}, events ${a.sinceBaseline.eventMovement}, unexplained ${a.sinceBaseline.unexplained}` : ""));
  }
  for (const g of r.duplicateEventGroups) console.log(`duplicate events: ${g.eventType} ${g.referenceId.slice(0, 8)} x${g.count} ${g.accepted ? "(accepted historical)" : "NEW"}`);
  console.log(r.ok ? "RESULT: OK (only the accepted exception, if any)" : "RESULT: NEW DRIFT OR NEW DUPLICATE: investigate; do not adjust the counter or the events");
  process.exit(r.ok ? 0 : 1);
})().catch(e => { console.error("ERROR:", (e as Error).message); process.exit(2); });
