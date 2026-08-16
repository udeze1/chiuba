/**
 * One-off forensic script — full financial-chain trace for the 11 flagged
 * Emergency Fund debt rows (2026-08-14 investigation). Read-only.
 *
 * Run: npx ts-node --transpile-only scripts/trace_ef_debt_anomalies.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";

const DEBT_IDS = [
  "8f2314ee-1b1e-42f2-8042-99f61745d6a7",
  "a0ca9d7f-681a-49df-889b-f93b49d9413a",
  "8d7abbf6-2972-45de-a35c-25db3f403d33",
  "31e92c6d-3f62-4433-9eaa-94b8bd78ba74",
  "08096053-9daf-40f9-aa0a-e316fcad38bc",
  "c51b6134-65be-4583-9cf6-4d7a23cdbaba",
  "1c635eaf-ab86-44f3-add3-019a37db6612",
  "bedabb5d-eb92-417c-bb78-5c50d2fac13c",
  "69345d4d-7109-46fa-b837-d6691888662e",
  "377ee1cc-64fb-4b13-ac66-df51fc882965",
  "c9cb1766-8161-4862-9d2a-48cfbfe4adf1",
];

async function main() {
  for (const debtId of DEBT_IDS) {
    console.log("\n========================================================");
    console.log(`DEBT ${debtId}`);
    console.log("========================================================");

    const { data: debt, error: debtErr } = await supabase
      .from("group_emergency_fund_debts")
      .select("*")
      .eq("id", debtId)
      .maybeSingle();

    if (debtErr || !debt) {
      console.log(`  DEBT ROW NOT FOUND (error: ${debtErr?.message})`);
      continue;
    }
    console.log("  debt row:", JSON.stringify(debt, null, 2));

    // Group
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status, created_at")
      .eq("id", debt.group_id)
      .maybeSingle();
    console.log("  group:", JSON.stringify(group));

    // Member / user profile
    const { data: profile } = await supabase
      .from("profiles")
      .select("user_id, full_name, created_at")
      .eq("user_id", debt.user_id)
      .maybeSingle();
    console.log("  profile:", JSON.stringify(profile));

    // Disbursement transaction
    const { data: tx } = await supabase
      .from("transactions")
      .select("id, transaction_type, status, total_amount, created_at, metadata")
      .eq("id", debt.disbursement_transaction_id)
      .maybeSingle();
    console.log("  disbursement transaction:", JSON.stringify(tx));

    // Ledger entries for that transaction
    const { data: ledgerEntries } = await supabase
      .from("ledger_entries")
      .select("id, account_id, entry_type, amount, created_at")
      .eq("transaction_id", debt.disbursement_transaction_id);
    console.log("  ledger entries for disbursement tx:", JSON.stringify(ledgerEntries));

    // Contribution
    const { data: contrib } = await supabase
      .from("group_cycle_contributions")
      .select("*")
      .eq("id", debt.group_cycle_contribution_id)
      .maybeSingle();
    console.log("  contribution row:", JSON.stringify(contrib));

    // Repayment records
    const { data: repayments } = await supabase
      .from("group_emergency_fund_debt_repayments")
      .select("*")
      .eq("debt_id", debtId);
    console.log("  repayment records:", JSON.stringify(repayments));

    // If contribution references a transaction_id (paid), fetch it
    if (contrib?.transaction_id) {
      const { data: contribTx } = await supabase
        .from("transactions")
        .select("id, transaction_type, status, total_amount, created_at")
        .eq("id", contrib.transaction_id)
        .maybeSingle();
      console.log("  contribution's linked transaction:", JSON.stringify(contribTx));
    }
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
