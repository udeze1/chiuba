/**
 * Comprehensive verification of the Emergency Fund reliability fix (Bugs
 * A, B, C) against the real dev Supabase instance, via the real
 * missed-contribution detection pipeline (backdated grace_ends_at, not a
 * manual status flip) and the real executeGroupPayout().
 *
 * Run: npx ts-node --transpile-only scripts/verify_ef_reliability_fix.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { buildActiveGroup } from "./verify_group1_financial_identity_chain";
import { runMissedContributionDetection } from "../src/lib/groupCycles";
import { executeGroupPayout } from "../src/lib/payoutEngine";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../src/lib/groupAccounts";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function backdateGracePeriod(groupId: string, cycleNumber: number) {
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(); // 1 day in the past
  await supabase.from("group_cycles").update({ grace_ends_at: past }).eq("group_id", groupId).eq("cycle_number", cycleNumber);
}

async function getEfDisbursementCount(groupId: string, cycleNumber: number) {
  const { data } = await supabase.from("transactions").select("id, total_amount, status")
    .eq("transaction_type", "emergency_fund_disbursement")
    .contains("metadata", { group_id: groupId, cycle: cycleNumber, reason: "payout_shortfall_cover" });
  return data ?? [];
}

async function getDebtRows(groupId: string, cycleNumber: number) {
  const { data } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId).eq("cycle_number", cycleNumber);
  return data ?? [];
}

// Directly funds a group's EF account to a known, controlled balance --
// isolates "EF has enough" tests from "EF doesn't have enough" tests, rather
// than relying on however much real contributions happened to skim (the
// bug in the FIRST version of this script: only 90 accumulated from 3 real
// contributions at 30 each, nowhere near the 1940 a 2-member miss needs,
// making every "sufficient EF" assertion fail for the wrong reason).
async function fundEfAccount(groupId: string, amount: number) {
  const efAcct = await getGroupEmergencyFundAccount(groupId);
  const txId = uuidv4();
  await supabase.from("transactions").insert({ id: txId, transaction_type: "deposit", status: "success", total_amount: amount, initiated_by: null, metadata: { test: "ZZ direct EF funding" } });
  const { creditAccount } = await import("../src/lib/ledger");
  await creditAccount({ accountId: efAcct!.id, transactionId: txId, amount, description: "ZZ test direct EF funding" });
}

// ─── Test 1: single missed obligation -> exactly one EF coverage event, correct 97% amount ───
async function test1_singleMiss() {
  console.log("\n=== Test 1: single missed obligation -> one EF coverage event, correct 97% amount ===");
  const g = await buildActiveGroup("efr1", 1000);
  const [leader, m1, m2, m3, m4] = g.members;

  // leader + 2 members contribute, 2 members miss (real contribute path would be ideal,
  // but for speed we directly drive the ledger split the same way groups.ts's route does,
  // consistent with Group 1's established pattern for this exact fixture).
  for (const member of [leader, m1, m2]) {
    const acct = await getUserAccount(member.userId);
    const poolAcct = await getGroupPoolAccount(g.groupId);
    const efAcct = await getGroupEmergencyFundAccount(g.groupId);
    const txId = uuidv4();
    await supabase.from("transactions").insert({ id: txId, transaction_type: "contribution", status: "success", total_amount: 1000, initiated_by: member.userId, metadata: { group_id: g.groupId, cycle: 1 } });
    const { creditAccountsSplit } = await import("../src/lib/ledger");
    await creditAccountsSplit({ senderAccountId: acct!.id, poolAccountId: poolAcct!.id, emergencyFundAccountId: efAcct!.id, transactionId: txId, totalAmount: 1000, poolAmount: 970, emergencyFundAmount: 30, description: "ZZ test contribution" });
    await supabase.from("group_cycle_contributions").update({ status: "paid_early", paid_at: new Date().toISOString(), transaction_id: txId }).eq("group_id", g.groupId).eq("cycle_number", 1).eq("user_id", member.userId);
  }
  // m3 and m4 never contribute -- stay "pending", to be caught by real detection.
  // Fund EF directly to comfortably more than the 1940 needed (2 missed *
  // 970), isolating "EF has enough" from the separate insufficient-EF test.
  await fundEfAccount(g.groupId, 5000);

  await backdateGracePeriod(g.groupId, 1);
  const detectResult = await runMissedContributionDetection();
  check("detection ran without errors", detectResult.success, detectResult.errors);

  const { data: missedRows } = await supabase.from("group_cycle_contributions").select("*").eq("group_id", g.groupId).eq("cycle_number", 1).eq("status", "missed");
  check("exactly 2 members detected as missed (m3, m4)", missedRows?.length === 2, missedRows);

  // Now call executeGroupPayout -- pool is short by 2 members' worth (2*970=1940).
  const payoutResult = await executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null });
  console.log("  payout result:", JSON.stringify(payoutResult));

  const disbursements = await getEfDisbursementCount(g.groupId, 1);
  const totalDisbursed = disbursements.reduce((s, d) => s + (d.total_amount ?? 0), 0);
  check("exactly one EF disbursement transaction created", disbursements.length === 1, disbursements);
  check("disbursed amount = 2 * 970 = 1940 (97% share per missed member, NOT 30 or full contribution)", totalDisbursed === 1940, totalDisbursed);

  const debts = await getDebtRows(g.groupId, 1);
  check("exactly 2 debt rows created (one per missed member)", debts.length === 2, debts.length);
  check("both debt rows reference the same disbursement transaction", debts.every(d => d.disbursement_transaction_id === disbursements[0]?.id), debts.map(d => d.disbursement_transaction_id));

  return { groupId: g.groupId, members: g.members, leader };
}

// ─── Test 2: repeated payout execution -> no additional drain ───
async function test2_repeatedExecution(groupId: string, leaderId: string) {
  console.log("\n=== Test 2: repeated payout execution -> no additional EF drain ===");
  const before = await getEfDisbursementCount(groupId, 1);
  const beforeTotal = before.reduce((s, d) => s + d.total_amount, 0);

  for (let i = 0; i < 3; i++) {
    await executeGroupPayout({ groupId, recipientUserId: leaderId, initiatedBy: null });
  }

  const after = await getEfDisbursementCount(groupId, 1);
  const afterTotal = after.reduce((s, d) => s + d.total_amount, 0);
  check("3 repeated executions produced NO new EF disbursement transactions", after.length === before.length, { before: before.length, after: after.length });
  check("total EF amount disbursed unchanged after 3 retries", afterTotal === beforeTotal, { beforeTotal, afterTotal });

  const debts = await getDebtRows(groupId, 1);
  check("debt row count still exactly 2 after repeated execution", debts.length === 2, debts.length);
}

// ─── Test 3: concurrent payout execution -> exactly one EF coverage event ───
async function test3_concurrentExecution() {
  console.log("\n=== Test 3: concurrent payout execution -> exactly one EF coverage event ===");
  const g = await buildActiveGroup("efr3", 1000);
  const [leader, m1, m2, m3, m4] = g.members;
  for (const member of [leader, m1, m2]) {
    const acct = await getUserAccount(member.userId);
    const poolAcct = await getGroupPoolAccount(g.groupId);
    const efAcct = await getGroupEmergencyFundAccount(g.groupId);
    const txId = uuidv4();
    await supabase.from("transactions").insert({ id: txId, transaction_type: "contribution", status: "success", total_amount: 1000, initiated_by: member.userId, metadata: { group_id: g.groupId, cycle: 1 } });
    const { creditAccountsSplit } = await import("../src/lib/ledger");
    await creditAccountsSplit({ senderAccountId: acct!.id, poolAccountId: poolAcct!.id, emergencyFundAccountId: efAcct!.id, transactionId: txId, totalAmount: 1000, poolAmount: 970, emergencyFundAmount: 30, description: "ZZ test contribution" });
    await supabase.from("group_cycle_contributions").update({ status: "paid_early", paid_at: new Date().toISOString(), transaction_id: txId }).eq("group_id", g.groupId).eq("cycle_number", 1).eq("user_id", member.userId);
  }
  await fundEfAccount(g.groupId, 5000);
  await backdateGracePeriod(g.groupId, 1);
  await runMissedContributionDetection();

  const results = await Promise.allSettled([
    executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null }),
    executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null }),
  ]);
  const anyThrown = results.some(r => r.status === "rejected");
  check("neither concurrent call threw", !anyThrown, results.map(r => r.status === "rejected" ? r.reason : "ok"));

  const disbursements = await getEfDisbursementCount(g.groupId, 1);
  const total = disbursements.reduce((s, d) => s + d.total_amount, 0);
  check("exactly ONE EF disbursement transaction despite 2 concurrent calls", disbursements.length === 1, disbursements);
  check("disbursed total = 1940 (2 missed members), not double", total === 1940, total);

  const debts = await getDebtRows(g.groupId, 1);
  check("exactly 2 debt rows (no duplicates) after concurrent execution", debts.length === 2, debts.length);
}

// ─── Test 4: different contribution amount -> percentage-based, not hardcoded ───
async function test4_differentAmount() {
  console.log("\n=== Test 4: different contribution amount (2000) -> EF coverage still 97%, proving percentage-based ===");
  const g = await buildActiveGroup("efr4", 2000);
  const [leader, m1, m2] = g.members;
  for (const member of [leader, m1]) {
    const acct = await getUserAccount(member.userId);
    const poolAcct = await getGroupPoolAccount(g.groupId);
    const efAcct = await getGroupEmergencyFundAccount(g.groupId);
    const txId = uuidv4();
    await supabase.from("transactions").insert({ id: txId, transaction_type: "contribution", status: "success", total_amount: 2000, initiated_by: member.userId, metadata: { group_id: g.groupId, cycle: 1 } });
    const { creditAccountsSplit } = await import("../src/lib/ledger");
    await creditAccountsSplit({ senderAccountId: acct!.id, poolAccountId: poolAcct!.id, emergencyFundAccountId: efAcct!.id, transactionId: txId, totalAmount: 2000, poolAmount: 1940, emergencyFundAmount: 60, description: "ZZ test contribution" });
    await supabase.from("group_cycle_contributions").update({ status: "paid_early", paid_at: new Date().toISOString(), transaction_id: txId }).eq("group_id", g.groupId).eq("cycle_number", 1).eq("user_id", member.userId);
  }
  await fundEfAccount(g.groupId, 10000);
  await backdateGracePeriod(g.groupId, 1);
  await runMissedContributionDetection();
  await executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null });

  const disbursements = await getEfDisbursementCount(g.groupId, 1);
  const total = disbursements.reduce((s, d) => s + d.total_amount, 0);
  // 3 members missed (m2's miss and whichever others aren't in [leader,m1]) -- check actual missed count to compute expectation precisely.
  const { data: missedRows } = await supabase.from("group_cycle_contributions").select("id").eq("group_id", g.groupId).eq("cycle_number", 1).eq("status", "missed");
  const expected = (missedRows?.length ?? 0) * 1940; // 97% of 2000
  check(`EF coverage = ${missedRows?.length} missed * 1940 (97% of 2000) = ${expected}, NOT 60 (the 3% figure) or full 2000`, total === expected, { total, expected, missedCount: missedRows?.length });
}

// ─── Test 5: insufficient EF -> only what's available, no repeated draining ───
async function test5_insufficientEf() {
  console.log("\n=== Test 5: insufficient EF -> capped at real available balance, no repeated draining on retry ===");
  const g = await buildActiveGroup("efr5", 1000);
  const [leader, m1, m2] = g.members;
  for (const member of [leader, m1]) {
    const acct = await getUserAccount(member.userId);
    const poolAcct = await getGroupPoolAccount(g.groupId);
    const efAcct = await getGroupEmergencyFundAccount(g.groupId);
    const txId = uuidv4();
    await supabase.from("transactions").insert({ id: txId, transaction_type: "contribution", status: "success", total_amount: 1000, initiated_by: member.userId, metadata: { group_id: g.groupId, cycle: 1 } });
    const { creditAccountsSplit } = await import("../src/lib/ledger");
    await creditAccountsSplit({ senderAccountId: acct!.id, poolAccountId: poolAcct!.id, emergencyFundAccountId: efAcct!.id, transactionId: txId, totalAmount: 1000, poolAmount: 970, emergencyFundAmount: 30, description: "ZZ test contribution" });
    await supabase.from("group_cycle_contributions").update({ status: "paid_early", paid_at: new Date().toISOString(), transaction_id: txId }).eq("group_id", g.groupId).eq("cycle_number", 1).eq("user_id", member.userId);
  }
  // Deliberately leave EF at whatever the 2 real contributions gave it (60) -- far short of the ~970 a single miss needs.
  await backdateGracePeriod(g.groupId, 1);
  await runMissedContributionDetection();

  const efAcctBefore = await getGroupEmergencyFundAccount(g.groupId);
  const payoutResult = await executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null });
  check("payout correctly remains unresolved (pool still short even after partial EF cover)", payoutResult.ok === false, payoutResult);

  const disbursements = await getEfDisbursementCount(g.groupId, 1);
  const total = disbursements.reduce((s, d) => s + d.total_amount, 0);
  check(`exactly one disbursement, capped at the real available EF balance (${efAcctBefore?.balance}), not the full ~970 needed`, disbursements.length === 1 && total === efAcctBefore?.balance, { total, efBalance: efAcctBefore?.balance });

  const efAcctAfter = await getGroupEmergencyFundAccount(g.groupId);
  check("EF account balance is now 0 (fully but legitimately drained), not negative", efAcctAfter?.balance === 0, efAcctAfter?.balance);

  // Retry: must NOT attempt to drain again, even though pool is still short.
  await executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null });
  await executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null });
  const disbursementsAfterRetries = await getEfDisbursementCount(g.groupId, 1);
  check("still exactly one disbursement after 2 more retries -- no repeated draining of an insufficient EF", disbursementsAfterRetries.length === 1, disbursementsAfterRetries.length);

  const debts = await getDebtRows(g.groupId, 1);
  check("debt record's reconciliation_note reflects the real partial coverage and a non-zero variance", (debts[0]?.reconciliation_note as any)?.sumToppedUp === total && (debts[0]?.reconciliation_note as any)?.varianceAmount > 0, debts[0]?.reconciliation_note);
}

// ─── Test 6: two different members missing in the same cycle -> each independently eligible ───
async function test6_multipleIndependentMisses() {
  console.log("\n=== Test 6: multiple members miss independently -- one's claim must not block another's legitimate coverage ===");
  const g = await buildActiveGroup("efr6", 1000);
  const [leader] = g.members;
  // Only the leader contributes; all 4 other real members (buildActiveGroup
  // always creates 5 total) miss -- 4 independent missed obligations in one
  // cycle, each must be independently, legitimately covered.
  const acct = await getUserAccount(leader.userId);
  const poolAcct = await getGroupPoolAccount(g.groupId);
  const efAcct = await getGroupEmergencyFundAccount(g.groupId);
  const txId = uuidv4();
  await supabase.from("transactions").insert({ id: txId, transaction_type: "contribution", status: "success", total_amount: 1000, initiated_by: leader.userId, metadata: { group_id: g.groupId, cycle: 1 } });
  const { creditAccountsSplit } = await import("../src/lib/ledger");
  await creditAccountsSplit({ senderAccountId: acct!.id, poolAccountId: poolAcct!.id, emergencyFundAccountId: efAcct!.id, transactionId: txId, totalAmount: 1000, poolAmount: 970, emergencyFundAmount: 30, description: "ZZ test contribution" });
  await supabase.from("group_cycle_contributions").update({ status: "paid_early", paid_at: new Date().toISOString(), transaction_id: txId }).eq("group_id", g.groupId).eq("cycle_number", 1).eq("user_id", leader.userId);

  await fundEfAccount(g.groupId, 10000);
  await backdateGracePeriod(g.groupId, 1);
  await runMissedContributionDetection();

  const { data: missedRows } = await supabase.from("group_cycle_contributions").select("id").eq("group_id", g.groupId).eq("cycle_number", 1).eq("status", "missed");
  const missedCount = missedRows?.length ?? 0;
  check(`${missedCount} independent missed obligations detected (expect 4 -- all non-leader members)`, missedCount === 4, missedCount);

  await executeGroupPayout({ groupId: g.groupId, recipientUserId: leader.userId, initiatedBy: null });
  const debts = await getDebtRows(g.groupId, 1);
  check(`all ${missedCount} missed obligations received independent debt records -- none blocked by another's claim`, debts.length === missedCount, debts.length);

  const disbursements = await getEfDisbursementCount(g.groupId, 1);
  const total = disbursements.reduce((s, d) => s + d.total_amount, 0);
  const expectedTotal = missedCount * 970;
  check(`combined disbursement = ${missedCount} * 970 = ${expectedTotal} (all ${missedCount} obligations legitimately covered)`, total === expectedTotal, total);
}

async function main() {
  const onlyTest = process.env.ONLY_TEST;
  if (onlyTest === "6") {
    await test6_multipleIndependentMisses();
  } else {
    const ctx1 = await test1_singleMiss();
    await test2_repeatedExecution(ctx1.groupId, ctx1.leader.userId);
    await test3_concurrentExecution();
    await test4_differentAmount();
    await test5_insufficientEf();
    await test6_multipleIndependentMisses();
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
