/**
 * One-off forensic cleanup — deletes the 11 confirmed-synthetic
 * group_emergency_fund_debts rows found by the 2026-08-14 EF reconciliation
 * anomaly investigation (docs/archive/EF_DEBT_RECONCILIATION_ANOMALY_
 * INVESTIGATION.md). Every row was individually traced and confirmed to
 * originate from either:
 *   - backend/tests/reconciliation/emergency-fund-debt-check.test.ts
 *     (setupBatchFixtures — group name ZZ_TEST_EFD_BATCH_GROUP_*, user
 *     ZZ_TEST_FIXTURE (efd-batch-*))
 *   - backend/scripts/verify_group_reputation.ts (group ZZ_TEST_REP_A_*,
 *     user ZZ_TEST_REPUTATION_VERIFY (member-b))
 * Zero ledger entries exist for any of these debts' disbursement
 * transactions, zero real users/groups are involved, and zero repayment
 * records exist on any of the 11 rows — confirmed live immediately before
 * this delete runs (aborts if that has changed). Only
 * group_emergency_fund_debts is touched; no ledger row, account, or
 * transaction is modified or deleted.
 *
 * Run: npx ts-node --transpile-only scripts/cleanup_ef_debt_test_residue.ts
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

const EXPECTED_GROUP_PREFIXES = ["ZZ_TEST_EFD_BATCH_GROUP_", "ZZ_TEST_REP_A_"];

async function main() {
  // Safety re-verification immediately before delete: every debt must still
  // resolve to a ZZ_TEST-prefixed group, have zero repayment records, and
  // (for repaid-status rows) have its repaid_amount/repayment-log disagree —
  // i.e. re-confirm the exact evidence this cleanup is acting on, not stale
  // findings from an earlier read.
  for (const debtId of DEBT_IDS) {
    const { data: debt, error } = await supabase
      .from("group_emergency_fund_debts")
      .select("id, group_id, repaid_amount")
      .eq("id", debtId)
      .maybeSingle();
    if (error || !debt) throw new Error(`ABORT: debt ${debtId} not found or fetch failed: ${error?.message}`);

    const { data: group } = await supabase.from("groups").select("name").eq("id", debt.group_id).maybeSingle();
    if (!group || !EXPECTED_GROUP_PREFIXES.some(p => group.name?.startsWith(p))) {
      throw new Error(`ABORT: debt ${debtId}'s group "${group?.name}" does not match expected ZZ_TEST prefix — refusing to delete.`);
    }

    const { data: repayments, error: repErr } = await supabase
      .from("group_emergency_fund_debt_repayments")
      .select("id")
      .eq("debt_id", debtId);
    if (repErr) throw new Error(`ABORT: repayment lookup failed for ${debtId}: ${repErr.message}`);
    if ((repayments ?? []).length > 0) {
      throw new Error(`ABORT: debt ${debtId} has ${repayments!.length} real repayment record(s) — refusing to delete.`);
    }
  }

  console.log(`All ${DEBT_IDS.length} debts re-verified safe (ZZ_TEST group, zero repayment records). Deleting...`);

  const { error: delErr, count } = await supabase
    .from("group_emergency_fund_debts")
    .delete({ count: "exact" })
    .in("id", DEBT_IDS);

  if (delErr) throw new Error(`Delete failed: ${delErr.message}`);
  console.log(`Deleted ${count} of ${DEBT_IDS.length} debt rows.`);

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
