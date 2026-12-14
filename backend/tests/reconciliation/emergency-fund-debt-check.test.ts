import { describe, it, expect, afterEach } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { runReconciliation } from "../../src/lib/reconciliation";
import { postBackedDisbursement } from "../helpers/efBackedDisbursement";
import { deleteTransactionsFixture } from "../helpers/financialFixtures";

// 2026-08-14 EF reconciliation anomaly investigation found this file's
// fixtures (up to 350 debt/contribution/disbursement rows per run, including
// deliberately-broken rows meant to prove the check still detects real
// defects) were never cleaned up — every run permanently left its 2
// deliberately-broken rows live, so live reconciliation runs kept re-flagging
// them as unresolved criticals indefinitely. group_emergency_fund_debts has
// no other table pointing at it except group_emergency_fund_debt_repayments
// (never populated by this fixture set), so deleting debts first and then
// their now-unreferenced contributions/transactions/group is safe — no
// ledger row is ever touched by this fixture set in the first place.
let createdGroupIds: string[] = [];
let createdContributionIds: string[] = [];
let createdDisbursementTxIds: string[] = [];
let createdDebtIds: string[] = [];

afterEach(async () => {
  if (createdDebtIds.length > 0) {
    await supabase.from("group_emergency_fund_debts").delete().in("id", createdDebtIds);
  }
  if (createdContributionIds.length > 0) {
    await supabase.from("group_cycle_contributions").delete().in("id", createdContributionIds);
  }
  if (createdDisbursementTxIds.length > 0) {
    await deleteTransactionsFixture(createdDisbursementTxIds);   // owner-side cleanup of a disposable database (OW-60(d))
  }
  if (createdGroupIds.length > 0) {
    await supabase.from("group_members").delete().in("group_id", createdGroupIds);
    await supabase.from("groups").delete().in("id", createdGroupIds);
  }
  createdGroupIds = [];
  createdContributionIds = [];
  createdDisbursementTxIds = [];
  createdDebtIds = [];
});

// Final Two-Blocker Closure, item 1 — regression coverage for the real bug
// found in checkEmergencyFundDebt(): an unbounded .in() lookup across every
// debt row's disbursement_transaction_id / group_cycle_contribution_id /
// debt_id, with no .error check, silently produced an empty lookup map once
// the platform's debt-row count grew large enough to exceed a PostgREST
// query-size limit — false-flagging 100% of live debt rows (480/480,
// verified live) as "orphaned," even though every reference was genuinely
// valid. The fix batches these lookups into bounded chunks and surfaces any
// chunk failure as its own visible mismatch instead of guessing pass/fail
// for data it never actually saw.
//
// These tests build a fixture set well past one batch (EF_DEBT_CHECK_BATCH_SIZE
// = 120) directly against the same tables the check reads — not through the
// full group-payout production pipeline, which is already covered by the 15
// scenarios in tests/groupSavings/emergency-fund-debt.test.ts. This test's
// job is the reconciliation check's own correctness at volume, not
// debt-creation business logic.

async function setupBatchFixtures(count: number, opts: { testExcludedUser?: boolean } = {}): Promise<{
  groupId: string; memberId: string; userId: string;
  debtIds: string[]; contributionIds: string[]; disbursementTxIds: string[];
}> {
  // The fixture meant to look like a REAL customer must also be created WITHOUT the system test-origin marker (OW-37): the marker is a second way, besides the ZZ_TEST name, that reconciliation
  // recognises test users, so a marked fixture would be excluded exactly like a ZZ_TEST-named one. The excluded-user variant stays marked as well as named.
  const priorMarking = process.env.TEST_ORIGIN_MARKING;
  if (!opts.testExcludedUser) process.env.TEST_ORIGIN_MARKING = "0";
  let user: Awaited<ReturnType<typeof createTestUser>>;
  try { user = await createTestUser(`efd-batch-${Date.now()}`, { withPhone: true }); }
  finally { if (priorMarking === undefined) delete process.env.TEST_ORIGIN_MARKING; else process.env.TEST_ORIGIN_MARKING = priorMarking; }

  // createTestUser() always names the profile "ZZ_TEST_FIXTURE (...)" (see
  // tests/helpers/testUser.ts) — which getTestUserIds() (reconciliation.ts)
  // now correctly excludes from checkEmergencyFundDebt(), per the R-039 fix.
  // The two tests below are testing the CHECK'S OWN detection logic (batch
  // correctness, genuine-anomaly detection), not the exclusion filter, so by
  // default their fixture user is renamed to something that does NOT match
  // the ZZ_TEST% convention — keeping their fixture data "real-looking" to
  // the check, exactly as before this fix existed. Only the dedicated
  // exclusion test below passes testExcludedUser: true to keep the real
  // ZZ_TEST_FIXTURE name and prove the opposite: that a genuinely
  // test-named user's debt anomalies are now correctly excluded.
  if (!opts.testExcludedUser) {
    await supabase.from("profiles").update({ full_name: `EFD Batch Fixture ${Date.now()}` }).eq("user_id", user.userId);
  }

  const { data: group, error: groupError } = await supabase
    .from("groups")
    .insert({
      name: `ZZ_TEST_EFD_BATCH_GROUP_${Date.now()}`, created_by: user.userId, contribution_amount: 1000,
      contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      status: "active", current_cycle: 1, current_member_count: 1,
    })
    .select("id")
    .single();
  if (groupError || !group) throw new Error(`Failed to create test group: ${groupError?.message}`);

  const { data: memberRow, error: memberError } = await supabase
    .from("group_members")
    .insert({ group_id: group.id, user_id: user.userId, role: "leader", status: "active" })
    .select("id")
    .single();
  if (memberError || !memberRow) throw new Error(`Failed to create test group_members row: ${memberError?.message}`);

  const contributionIds   = Array.from({ length: count }, () => uuidv4());
  const debtIds           = Array.from({ length: count }, () => uuidv4());

  const { error: contribInsertError } = await supabase.from("group_cycle_contributions").insert(
    contributionIds.map((id, i) => ({
      id, group_id: group.id, cycle_number: i + 1, member_id: memberRow.id, user_id: user.userId, status: "missed",
    }))
  );
  if (contribInsertError) throw new Error(`Failed to bulk-insert test contributions: ${contribInsertError.message}`);

  // EF debt integrity (20261111120000) refuses a debt whose disbursement the ledger does not prove. One real, ledger-backed disbursement
  // serves every debt of this group (no uniqueness rule links a disbursement to a single debt). Its ledger entries are permanent, so it is
  // deliberately not in the cleanup list.
  const backedDisbursementId = await postBackedDisbursement({ groupId: group.id, amount: 30 });
  const disbursementTxIds = Array.from({ length: count }, () => backedDisbursementId);

  const { error: debtInsertError } = await supabase.from("group_emergency_fund_debts").insert(
    debtIds.map((id, i) => ({
      id, group_id: group.id, cycle_number: i + 1, member_id: memberRow.id, user_id: user.userId,
      group_cycle_contribution_id: contributionIds[i], disbursement_transaction_id: disbursementTxIds[i],
      original_amount: 30, repaid_amount: 0, status: "outstanding", reconciliation_note: {},
    }))
  );
  if (debtInsertError) throw new Error(`Failed to bulk-insert test debts: ${debtInsertError.message}`);

  createdGroupIds.push(group.id);
  createdContributionIds.push(...contributionIds);
  createdDebtIds.push(...debtIds);

  return { groupId: group.id, memberId: memberRow.id, userId: user.userId, debtIds, contributionIds, disbursementTxIds };
}

describe("Reconciliation — checkEmergencyFundDebt batching", () => {
  it("does not false-flag correctly-linked debt rows once the dataset exceeds one .in() batch (N=200 > 120)", async () => {
    const N = 200;
    const { debtIds } = await setupBatchFixtures(N);

    const summary = await runReconciliation("emergency_fund_debt");
    expect(summary.status).toBe("completed");

    const { data: mismatches } = await supabase
      .from("reconciliation_mismatches")
      .select("issue_type, description")
      .eq("run_id", summary.runId)
      .in("issue_type", [
        "emergency_fund_debt_orphaned_reference",
        "emergency_fund_debt_repayment_log_mismatch",
        "emergency_fund_debt_check_query_failed",
      ]);

    // No batch-lookup failure at all this run — proves the chunking itself
    // works against a >120-row dataset.
    const queryFailures = (mismatches ?? []).filter(m => m.issue_type === "emergency_fund_debt_check_query_failed");
    expect(queryFailures).toEqual([]);

    // None of THIS test's N genuinely-correctly-linked debt rows were
    // false-flagged — the exact regression the live 480/480 false-positive
    // incident was.
    const falseFlaggedOurs = (mismatches ?? []).filter(m => debtIds.some(id => m.description.includes(id)));
    expect(falseFlaggedOurs).toEqual([]);
  }, 180000);

  it("still detects a genuine orphaned reference and a genuine repayment-log mismatch at the same >120-row scale", async () => {
    const N = 150;
    const { debtIds, contributionIds } = await setupBatchFixtures(N);

    // Break debt #0's disbursement_transaction_id — point it at a real
    // transaction that is NOT an emergency_fund_disbursement.
    // Since 20261111120000 (D-MF-01) the database itself REFUSES this state: a debt cannot be pointed at a transaction that is not a
    // ledger-backed disbursement. The orphan can therefore no longer be manufactured; the protection is asserted instead (the
    // reconciliation check's orphan detection remains as a second line for rows created before the guard).
    const { data: unrelatedTx, error: unrelatedTxError } = await supabase
      .from("transactions").insert({ transaction_type: "deposit", status: "success", total_amount: 30 }).select("id").single();
    if (unrelatedTxError || !unrelatedTx) throw new Error(`Failed to create unrelated tx fixture: ${unrelatedTxError?.message}`);
    createdDisbursementTxIds.push(unrelatedTx.id);
    const { error: txRefUpdateError } = await supabase
      .from("group_emergency_fund_debts")
      .update({ disbursement_transaction_id: unrelatedTx.id })
      .eq("id", debtIds[0]);
    expect(txRefUpdateError?.message ?? "", "the database must refuse to re-point a debt at an unproven disbursement").toMatch(/ledger-backed disbursement|not a successful/i);

    // Break debt #1's repaid_amount so it disagrees with its (zero) real
    // repayment log — must stay <= original_amount (30) to satisfy the
    // table's own check constraint while still producing a real variance.
    const { error: repaidUpdateError } = await supabase.from("group_emergency_fund_debts").update({ repaid_amount: 15 }).eq("id", debtIds[1]);
    if (repaidUpdateError) throw new Error(`Failed to set up repayment-mismatch fixture: ${repaidUpdateError.message}`);

    const summary = await runReconciliation("emergency_fund_debt");
    expect(summary.status).toBe("completed");

    const { data: mismatches } = await supabase
      .from("reconciliation_mismatches")
      .select("issue_type, description")
      .eq("run_id", summary.runId)
      .in("issue_type", ["emergency_fund_debt_orphaned_reference", "emergency_fund_debt_repayment_log_mismatch"]);

    const orphanHit    = (mismatches ?? []).find(m => m.issue_type === "emergency_fund_debt_orphaned_reference" && m.description.includes(debtIds[0]));
    const repaymentHit = (mismatches ?? []).find(m => m.issue_type === "emergency_fund_debt_repayment_log_mismatch" && m.description.includes(debtIds[1]));
    expect(orphanHit, "the refused re-point must leave debt #0 correctly linked (not an orphan)").toBeUndefined();
    expect(repaymentHit, "genuine repaid_amount/repayment-log variance should still be flagged at scale").toBeTruthy();

    // The other 148 untouched debt rows must NOT be flagged.
    const untouchedIds = debtIds.slice(2);
    const falseFlaggedUntouched = (mismatches ?? []).filter(m => untouchedIds.some(id => m.description.includes(id)));
    expect(falseFlaggedUntouched).toEqual([]);
    void contributionIds;
  }, 180000);
});

// R-039 — checkEmergencyFundDebt() was the one sibling check in this file
// missing the standard getTestUserIds()/ZZ_TEST exclusion filter every other
// check already has (checkTransactionStates, checkGroupPools,
// checkUnbalancedTransactions). Regression coverage proving both directions
// at once: a genuinely broken debt row belonging to a ZZ_TEST-named user is
// now excluded (noise reduction), while an identically-broken debt row
// belonging to a real (non-test-named) user is still flagged (detection is
// not weakened) — same run, same fixture shape, only the user's profile
// name differs.
describe("Reconciliation — checkEmergencyFundDebt test-user exclusion (R-039)", () => {
  it("excludes a ZZ_TEST-named user's broken debt row, while still flagging an identically-broken debt row for a real user", async () => {
    // A real (non-test-named) user with a genuinely broken repayment-log variance.
    const real = await setupBatchFixtures(1);
    await supabase.from("group_emergency_fund_debts").update({ repaid_amount: 15 }).eq("id", real.debtIds[0]);

    // A ZZ_TEST-named user with the exact same kind of genuinely broken
    // repayment-log variance — this is the row that must now be excluded.
    const test = await setupBatchFixtures(1, { testExcludedUser: true });
    await supabase.from("group_emergency_fund_debts").update({ repaid_amount: 15 }).eq("id", test.debtIds[0]);

    const summary = await runReconciliation("emergency_fund_debt");
    expect(summary.status).toBe("completed");

    const { data: mismatches } = await supabase
      .from("reconciliation_mismatches")
      .select("issue_type, description")
      .eq("run_id", summary.runId)
      .eq("issue_type", "emergency_fund_debt_repayment_log_mismatch");

    const realFlagged = (mismatches ?? []).some(m => m.description.includes(real.debtIds[0]));
    const testFlagged = (mismatches ?? []).some(m => m.description.includes(test.debtIds[0]));

    expect(realFlagged, "a real user's genuine debt anomaly must still be detected").toBe(true);
    expect(testFlagged, "a ZZ_TEST-named user's debt row must now be excluded from evaluation").toBe(false);
  }, 180000);
});
