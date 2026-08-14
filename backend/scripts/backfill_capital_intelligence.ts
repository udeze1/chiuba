/**
 * Capital Intelligence — one-time historical backfill (Task 10).
 *
 * Explicit, admin-triggered, resumable. NEVER auto-run on deploy (Decision
 * #1 in the approved task map). Loops over every active owner_type='user'
 * account and calls the SAME atomic RPC the live real-time trigger uses
 * (process_capital_intelligence_ingestion via ingestAccountCapitalIntelligence)
 * — no bespoke bulk-processing logic, so lock/idempotency semantics are
 * identical between backfill and live traffic.
 *
 * Resumable: each account's own capital_intelligence_cursor row means a
 * re-run after a crash simply skips already-processed accounts' already-
 * processed entries — safe to re-invoke this script as many times as needed.
 *
 * Usage:
 *   npx ts-node scripts/backfill_capital_intelligence.ts [--limit N] [--offset N]
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";
import { ingestAccountCapitalIntelligence } from "../src/lib/capitalIntelligence";

function parseArg(name: string): number | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1 || !process.argv[idx + 1]) return undefined;
  const val = parseInt(process.argv[idx + 1], 10);
  return Number.isFinite(val) ? val : undefined;
}

async function main() {
  const limit = parseArg("limit") ?? 500;
  const offset = parseArg("offset") ?? 0;

  console.log(`[BACKFILL] Capital Intelligence — starting (limit=${limit}, offset=${offset})`);

  const { data: accounts, error } = await supabase
    .from("accounts")
    .select("id, owner_id")
    .eq("owner_type", "user")
    .eq("account_status", "active")
    .order("id")
    .range(offset, offset + limit - 1);

  if (error) {
    console.error("[BACKFILL] Failed to list accounts:", error.message);
    process.exit(1);
  }

  const rows = accounts ?? [];
  console.log(`[BACKFILL] ${rows.length} account(s) in this batch`);

  let processed = 0;
  let failed = 0;
  let totalLots = 0;
  let totalDeployments = 0;
  const errors: string[] = [];

  for (const account of rows) {
    try {
      const result = await ingestAccountCapitalIntelligence(account.id);
      totalLots += result.lotsCreated;
      totalDeployments += result.deploymentsCreated;
      processed++;
      if (result.entriesProcessed > 0) {
        console.log(`[BACKFILL] ${account.id}: ${result.entriesProcessed} entries → ${result.lotsCreated} lots, ${result.deploymentsCreated} deployments`);
      }
    } catch (err) {
      failed++;
      const msg = `${account.id}: ${(err as Error).message}`;
      errors.push(msg);
      console.error(`[BACKFILL] FAILED ${msg}`);
    }
  }

  console.log(`[BACKFILL] Done. processed=${processed} failed=${failed} totalLots=${totalLots} totalDeployments=${totalDeployments}`);
  if (rows.length === limit) {
    console.log(`[BACKFILL] Batch full — more accounts may remain. Re-run with --offset ${offset + limit} to continue.`);
  }
  if (errors.length > 0) {
    console.log("[BACKFILL] Errors:", JSON.stringify(errors, null, 2));
    process.exit(1);
  }
}

main().catch(err => {
  console.error("[BACKFILL] Unhandled error:", err);
  process.exit(1);
});
