/**
 * CHiUBA — Manual Reconciliation Trigger
 *
 * Runs one full reconciliation pass directly against live Supabase data,
 * bypassing the admin-authenticated HTTP endpoint (POST /reconciliation/run)
 * for local verification without needing an admin JWT.
 *
 * Run: npx ts-node --transpile-only scripts/runReconciliationOnce.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { runReconciliation } from "../src/lib/reconciliation";

runReconciliation("full")
  .then((summary) => {
    console.log(JSON.stringify(summary, null, 2));
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
