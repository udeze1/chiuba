/**
 * Times each reconciliation check on its own against the current database, to find which one
 * does not scale. Read-mostly: each run writes only its normal reconciliation_runs/items rows.
 * Run: npx ts-node --transpile-only scripts/time_reconciliation_checks.ts [check ...]
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { runReconciliation } from "../src/lib/reconciliation";

const ALL = ["ledger_balance", "transaction_state", "group_pool", "provider_settlement", "unbalanced_transaction", "hash_chain_integrity", "emergency_fund_debt", "mfb_mirror", "external_partner_balance"];
(async () => {
  const which = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
  for (const name of which) {
    const t = Date.now();
    try {
      const s = await runReconciliation(name as never);
      console.log(`TIMING ${name} ${((Date.now() - t) / 1000).toFixed(1)}s status=${s.status} items=${s.itemsChecked} mismatches=${s.mismatchCount}`);
    } catch (e) { console.log(`TIMING ${name} ${((Date.now() - t) / 1000).toFixed(1)}s ERROR ${(e as Error).message}`); }
  }
  process.exit(0);
})();
