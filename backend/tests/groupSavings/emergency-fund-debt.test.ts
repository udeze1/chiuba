import { describe, it, expect } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { insertAccountsFixture } from "../helpers/financialFixtures";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../../src/lib/groupAccounts";
import { creditAccount, transferBetweenAccounts, processGroupPayoutWithDebtRepayment, processVoluntaryDebtRepayment } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { executeGroupPayout } from "../../src/lib/payoutEngine";
import {
  reconcileEmergencyFundDebtsForCycle,
  voluntarilyRepayDebt,
  getOutstandingDebtsForMemberInGroup,
  getOutstandingDebtSummary,
} from "../../src/lib/emergencyFundDebt";
import { removeDefaultingMember } from "../../src/lib/groupMembership";
import { enforceRules } from "../../src/lib/rules";
import { triggerTrust } from "../../src/lib/trust";
import { runReconciliation } from "../../src/lib/reconciliation";
import { getEmergencyFundDebtSummary } from "../../src/lib/analytics";
import { checkAndFlagEfReliantMembers } from "../../src/lib/rules";

// Emergency Fund Debt Attribution & Recovery — real-job integration tests,
// same "real Supabase, no mocking" style as roadmap-remaining-features.test.ts.
// Maps 1:1 to the 10 scenarios from the implementation plan.

const CONTRIBUTION_AMOUNT = 1000;
const EF_CONTRIBUTION_RATE = 0.03;

async function setupGroup(memberCount: number): Promise<{ groupId: string; groupName: string; members: TestUser[]; memberIds: string[] }> {
  const members: TestUser[] = [];
  for (let i = 0; i < memberCount; i++) {
    members.push(await createTestUser(`efd-${Date.now()}-${i}`, { withPhone: true }));
  }
  const groupName = `ZZ_TEST_EFD_GROUP_${Date.now()}`;
  const { data: group, error } = await supabase
    .from("groups")
    .insert({
      name: groupName, created_by: members[0].userId, contribution_amount: CONTRIBUTION_AMOUNT,
      contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      status: "active", current_cycle: 1, current_member_count: memberCount,
    })
    .select("id, name")
    .single();
  if (error || !group) throw new Error(`Failed to create test group: ${error?.message}`);

  // The real POST /groups route creates these via the create_group_with_pool
  // RPC — inserting a bare groups row directly (as above, for test speed)
  // skips that, so the pool/EF accounts are created explicitly here instead.
  // account_number must be genuinely unique across the whole run — truncating
  // Date.now() would collapse to the same value across many groups created
  // within the same ~10s window (found live: this silently failed the
  // accounts insert on a unique-constraint conflict for several scenarios).
  const { error: accountsError } = await insertAccountsFixture([
    { owner_id: group.id, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
    { owner_id: group.id, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
  ]);
  if (accountsError) throw new Error(`Failed to create test group accounts: ${accountsError.message}`);

  const memberIds: string[] = [];
  for (let i = 0; i < members.length; i++) {
    const { data: m } = await supabase
      .from("group_members")
      .insert({ group_id: group.id, user_id: members[i].userId, role: i === 0 ? "leader" : "member", status: "active" })
      .select("id")
      .single();
    memberIds.push(m!.id);
  }

  return { groupId: group.id, groupName: group.name, members, memberIds };
}

// Creates a group_cycles row already past its grace period (so
// runAutomaticGroupPayouts-style logic treats it as payable), plus
// group_cycle_contributions rows per the given statuses, and funds the pool
// with exactly what the "paid" members would have net-contributed — leaving
// a real shortfall for any 'missed' member, and funds the EF generously so
// it can always cover it in tests.
// Pillar 3: a paid contribution row carries its own contribution transaction (same type, member, group and cycle as the real route records), so these fixtures satisfy the paid-requires-transaction guard.
async function paidContributionTx(groupId: string, cycleNumber: number, userId: string): Promise<string> {
  const id = uuidv4();
  await insertIdempotentTransaction({ id, reference: `REF-${Date.now()}-${id.slice(0, 8)}-CONTRIB`, transaction_type: "contribution", status: "success", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: userId, metadata: { group_id: groupId, cycle: cycleNumber } });
  return id;
}
async function setupCycle(params: {
  groupId: string; cycleNumber: number; memberIds: string[]; userIds: string[];
  statuses: ("paid_on_time" | "missed")[]; payoutRecipientUserId: string;
}): Promise<void> {
  const { groupId, cycleNumber, memberIds, userIds, statuses, payoutRecipientUserId } = params;

  const { error: cycleError } = await supabase.from("group_cycles").insert({
    group_id: groupId, cycle_number: cycleNumber,
    due_date: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
    grace_ends_at: new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString(),
    payout_recipient_user_id: payoutRecipientUserId, payout_position: cycleNumber,
    status: "collecting",
  });
  if (cycleError) throw new Error(`Failed to create test group_cycles row: ${cycleError.message}`);

  // Upsert, not insert — for cycle 2+, executeGroupPayout's own (frozen,
  // untouched) openCycle() call already created 'pending' rows for this
  // exact (group_id, cycle_number, member_id) tuple as part of completing
  // the PRIOR cycle. A plain insert would silently conflict and leave the
  // real row at 'pending' instead of the status this test actually wants —
  // found live, this was the real cause of a test miscounting debt rows.
  const txIds = await Promise.all(statuses.map((st, i) => st === "paid_on_time" ? paidContributionTx(groupId, cycleNumber, userIds[i]) : Promise.resolve(null)));
  const rows = memberIds.map((memberId, i) => ({
    group_id: groupId, cycle_number: cycleNumber, member_id: memberId, user_id: userIds[i], status: statuses[i], ...(txIds[i] ? { transaction_id: txIds[i] } : {}),
  }));
  const { error: contribError } = await supabase
    .from("group_cycle_contributions")
    .upsert(rows, { onConflict: "group_id,cycle_number,member_id" });
  if (contribError) throw new Error(`Failed to upsert test group_cycle_contributions rows: ${contribError.message}`);

  const paidCount = statuses.filter(s => s === "paid_on_time").length;
  const netPerMember = CONTRIBUTION_AMOUNT - Math.round(CONTRIBUTION_AMOUNT * EF_CONTRIBUTION_RATE);

  const poolAccount = await getGroupPoolAccount(groupId);
  const efAccount = await getGroupEmergencyFundAccount(groupId);
  if (!poolAccount || !efAccount) throw new Error("Missing pool/EF account for test group");

  if (paidCount > 0) {
    const creditTxId = uuidv4();
    await insertIdempotentTransaction({
      id: creditTxId, reference: `REF-${Date.now()}-POOL`, transaction_type: "contribution",
      status: "success", total_amount: netPerMember * paidCount, currency: "NGN", initiated_by: payoutRecipientUserId, metadata: {},
    });
    await creditAccount({ accountId: poolAccount.id, transactionId: creditTxId, amount: netPerMember * paidCount, description: "ZZ test pool funding" });
  }

  // Generous EF balance so it can always cover a test shortfall.
  const efTxId = uuidv4();
  await insertIdempotentTransaction({
    id: efTxId, reference: `REF-${Date.now()}-EF`, transaction_type: "contribution",
    status: "success", total_amount: 50_000, currency: "NGN", initiated_by: payoutRecipientUserId, metadata: {},
  });
  await creditAccount({ accountId: efAccount.id, transactionId: efTxId, amount: 50_000, description: "ZZ test EF funding" });
}

describe("Emergency Fund Debt Attribution & Recovery", () => {
  it("scenario 1: one member defaults → one debt row, correctly attributed and linked", async () => {
    const { groupId, groupName, members, memberIds } = await setupGroup(3);
    const [leader, memberB, memberC] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed", "paid_on_time"], payoutRecipientUserId: leader.userId,
    });

    const result = await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });
    expect(result.ok).toBe(true);

    const { data: debts } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId).eq("cycle_number", 1);
    expect(debts?.length).toBe(1);
    expect(debts![0].user_id).toBe(memberB.userId);
    expect(debts![0].original_amount).toBe(CONTRIBUTION_AMOUNT);
    expect(debts![0].status).toBe("outstanding");
    expect(debts![0].remaining_amount).toBe(CONTRIBUTION_AMOUNT);

    const { data: disbursementTx } = await supabase.from("transactions").select("transaction_type").eq("id", debts![0].disbursement_transaction_id).maybeSingle();
    expect(disbursementTx?.transaction_type).toBe("emergency_fund_disbursement");
    void groupName; void memberC;
  }, 90000);

  it("scenario 2: two members default the same cycle → two debt rows, one batched leader signal", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    const [leader, memberB, memberC] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed", "missed"], payoutRecipientUserId: leader.userId,
    });

    const payoutResult = await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });
    expect(payoutResult.ok).toBe(true);

    const { data: debts } = await supabase.from("group_emergency_fund_debts").select("user_id").eq("group_id", groupId).eq("cycle_number", 1);
    expect(debts?.length).toBe(2);
    const debtorIds = (debts ?? []).map(d => d.user_id).sort();
    expect(debtorIds).toEqual([memberB.userId, memberC.userId].sort());
  }, 90000);

  it("scenario 3: multiple consecutive defaults by the same member → two distinct debt rows", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    const firstPayout = await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });
    expect(firstPayout.ok).toBe(true);

    // Open cycle 2 with the same defaulting member. Reuses the original
    // memberIds/members arrays directly (same order as cycle 1) rather than
    // re-querying group_members — no member composition changed, and a
    // fresh query with no ORDER BY has no guaranteed row order, which would
    // silently misalign the statuses array to the wrong member.
    await supabase.from("groups").update({ current_cycle: 2 }).eq("id", groupId);
    await setupCycle({
      groupId, cycleNumber: 2, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: memberB.userId,
    });
    // memberB is now the scheduled recipient for cycle 2 despite defaulting —
    // executeGroupPayout still executes it (Emergency Fund covers the pool
    // shortfall regardless of who the recipient is); the debt is attributed
    // to the missed CONTRIBUTION, independent of the payout recipient.
    const secondPayout = await executeGroupPayout({ groupId, recipientUserId: memberB.userId, initiatedBy: null });
    expect(secondPayout.ok).toBe(true);

    const { data: debts } = await supabase.from("group_emergency_fund_debts").select("cycle_number").eq("group_id", groupId).eq("user_id", memberB.userId);
    expect(debts?.length).toBe(2);
    expect((debts ?? []).map(d => d.cycle_number).sort()).toEqual([1, 2]);
  }, 90000);

  it("scenario 4: voluntary full repayment closes the debt, does not restore Trust, fires no duplicate", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    const [leader, memberB, memberC] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed", "paid_on_time"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debt } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId).eq("user_id", memberB.userId).single();
    expect(debt.status).toBe("outstanding");

    await triggerTrust(memberB.userId);
    const { data: trustBefore } = await supabase.from("trust_engine").select("chiuba_trust_score, ef_debt_penalty_total").eq("user_id", memberB.userId).eq("window_type", "30_day").maybeSingle();

    const account = await getUserAccount(memberB.userId);
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-FUND`, transaction_type: "deposit", status: "success", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await creditAccount({ accountId: account!.id, transactionId: fundTxId, amount: CONTRIBUTION_AMOUNT, description: "ZZ test wallet funding for repayment" });

    const repayResult = await voluntarilyRepayDebt({ userId: memberB.userId, debtId: debt.id, amount: CONTRIBUTION_AMOUNT });
    expect(repayResult.ok).toBe(true);
    if (repayResult.ok) {
      expect(repayResult.status).toBe("repaid");
      expect(repayResult.remainingAmount).toBe(0);
    }

    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("status, repaid_amount, repaid_at").eq("id", debt.id).single();
    expect(debtAfter.status).toBe("repaid");
    expect(debtAfter.repaid_amount).toBe(CONTRIBUTION_AMOUNT);
    expect(debtAfter.repaid_at).not.toBeNull();

    const { data: repaymentRows } = await supabase.from("group_emergency_fund_debt_repayments").select("*").eq("debt_id", debt.id);
    expect(repaymentRows?.length).toBe(1);
    expect(repaymentRows![0].repayment_type).toBe("voluntary");

    // Trust: repayment must NOT restore the score — ef_debt_penalty_total
    // never decreases, confirmed by re-running trust after repayment.
    await triggerTrust(memberB.userId);
    const { data: trustAfter } = await supabase.from("trust_engine").select("chiuba_trust_score, ef_debt_penalty_total").eq("user_id", memberB.userId).eq("window_type", "30_day").maybeSingle();
    expect(trustAfter?.ef_debt_penalty_total).toBe(trustBefore?.ef_debt_penalty_total);
    expect(trustAfter!.chiuba_trust_score).toBeLessThanOrEqual(trustBefore!.chiuba_trust_score + 0.001);
    void memberC;
  }, 90000);

  it("scenario 5: repayment via payout deduction — recipient gets payout minus debt, EF gets the debt", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    // Cycle 1: memberB defaults while leader is paid out.
    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debt } = await supabase.from("group_emergency_fund_debts").select("id, original_amount").eq("group_id", groupId).eq("user_id", memberB.userId).single();
    expect(debt.original_amount).toBe(CONTRIBUTION_AMOUNT);

    // Cycle 2: memberB is now the scheduled recipient, in good standing this cycle.
    await supabase.from("groups").update({ current_cycle: 2 }).eq("id", groupId);
    await setupCycle({
      groupId, cycleNumber: 2, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "paid_on_time"], payoutRecipientUserId: memberB.userId,
    });

    const accountBefore = await getUserAccount(memberB.userId);
    const efBefore = await getGroupEmergencyFundAccount(groupId);

    const payoutResult = await executeGroupPayout({ groupId, recipientUserId: memberB.userId, initiatedBy: null });
    expect(payoutResult.ok, JSON.stringify(payoutResult)).toBe(true);

    const accountAfter = await getUserAccount(memberB.userId);
    const efAfter = await getGroupEmergencyFundAccount(groupId);

    if (payoutResult.ok) {
      const netPerMember = CONTRIBUTION_AMOUNT - Math.round(CONTRIBUTION_AMOUNT * EF_CONTRIBUTION_RATE);
      const grossPayout = netPerMember * 2;
      expect(payoutResult.amount).toBe(grossPayout);
      expect(accountAfter!.balance - accountBefore!.balance).toBe(grossPayout - CONTRIBUTION_AMOUNT);
      expect(efAfter!.balance - efBefore!.balance).toBeGreaterThanOrEqual(CONTRIBUTION_AMOUNT);
    }

    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("status, repaid_amount").eq("id", debt.id).single();
    expect(debtAfter.status).toBe("repaid");
    expect(debtAfter.repaid_amount).toBe(CONTRIBUTION_AMOUNT);

    const { data: repaymentRows } = await supabase.from("group_emergency_fund_debt_repayments").select("repayment_type, amount").eq("debt_id", debt.id);
    expect(repaymentRows?.length).toBe(1);
    expect(repaymentRows![0].repayment_type).toBe("payout_deduction");
    expect(repaymentRows![0].amount).toBe(CONTRIBUTION_AMOUNT);
  }, 90000);

  it("scenario 6: partial voluntary repayment, then payout deduction closes the remainder", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debt } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("user_id", memberB.userId).single();

    const partialAmount = 400;
    const account = await getUserAccount(memberB.userId);
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-PARTIAL`, transaction_type: "deposit", status: "success", total_amount: partialAmount, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await creditAccount({ accountId: account!.id, transactionId: fundTxId, amount: partialAmount, description: "ZZ test partial funding" });

    const partialResult = await voluntarilyRepayDebt({ userId: memberB.userId, debtId: debt.id, amount: partialAmount });
    expect(partialResult.ok).toBe(true);
    if (partialResult.ok) {
      expect(partialResult.status).toBe("partially_repaid");
      expect(partialResult.remainingAmount).toBe(CONTRIBUTION_AMOUNT - partialAmount);
    }

    // Cycle 2: memberB becomes recipient, closes the rest via deduction.
    await supabase.from("groups").update({ current_cycle: 2 }).eq("id", groupId);
    await setupCycle({
      groupId, cycleNumber: 2, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "paid_on_time"], payoutRecipientUserId: memberB.userId,
    });
    const payoutResult = await executeGroupPayout({ groupId, recipientUserId: memberB.userId, initiatedBy: null });
    expect(payoutResult.ok, JSON.stringify(payoutResult)).toBe(true);

    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("status, repaid_amount, original_amount").eq("id", debt.id).single();
    expect(debtAfter.status).toBe("repaid");
    expect(debtAfter.repaid_amount).toBe(debtAfter.original_amount);

    const { data: repaymentRows } = await supabase.from("group_emergency_fund_debt_repayments").select("amount").eq("debt_id", debt.id);
    const totalLogged = (repaymentRows ?? []).reduce((s, r) => s + r.amount, 0);
    expect(totalLogged).toBe(CONTRIBUTION_AMOUNT);
    expect(repaymentRows?.length).toBe(2);
  }, 90000);

  it("scenario 7: a removed member's debt is untouched, and cross-group eligibility still blocks them", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debtBefore } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId).eq("user_id", memberB.userId).single();

    await removeDefaultingMember({ groupId, memberId: memberIds[1], reason: "ZZ test removal" });

    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("*").eq("id", debtBefore.id).single();
    expect(debtAfter.status).toBe(debtBefore.status);
    expect(debtAfter.remaining_amount).toBe(debtBefore.remaining_amount);

    const summary = await getOutstandingDebtSummary(memberB.userId);
    expect(summary.hasOutstanding).toBe(true);

    const joinCheck = await enforceRules(memberB.userId, "group_join", {});
    expect(joinCheck.allowed).toBe(false);
    expect(joinCheck.ruleId).toBe("b1c2d3e4-0018-0000-0000-000000000018");
  }, 90000);

  it("2026-09-26 audit: a removed member can still voluntarily repay their debt — the only recovery path left open to them, since automatic payout-deduction can never reach them again", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debt } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId).eq("user_id", memberB.userId).single();
    expect(debt.status).not.toBe("repaid");

    await removeDefaultingMember({ groupId, memberId: memberIds[1], reason: "ZZ test removal before repayment" });

    const { data: memberRowAfterRemoval } = await supabase.from("group_members").select("status").eq("id", memberIds[1]).single();
    expect(memberRowAfterRemoval!.status).toBe("removed");

    // Fund the removed member's own wallet and repay in full — no
    // membership-status gate should block this (2026-09-26 audit: confirmed
    // deliberate, not a gap — see the route comment in groups.ts).
    const account = await getUserAccount(memberB.userId);
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({
      id: fundTxId, reference: `REF-${Date.now()}-POSTREMOVAL`, transaction_type: "deposit",
      status: "success", total_amount: debt.original_amount, currency: "NGN", initiated_by: memberB.userId, metadata: {},
    });
    await creditAccount({ accountId: account!.id, transactionId: fundTxId, amount: debt.original_amount, description: "ZZ test wallet funding post-removal" });

    const repayResult = await voluntarilyRepayDebt({ userId: memberB.userId, debtId: debt.id, amount: debt.original_amount });
    expect(repayResult.ok, JSON.stringify(repayResult)).toBe(true);

    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("status, repaid_amount").eq("id", debt.id).single();
    expect(debtAfter!.status).toBe("repaid");
    expect(debtAfter!.repaid_amount).toBe(debt.original_amount);
  }, 90000);

  it("scenario 8: worker retry — debt creation self-heals when the top-up already committed on a prior crashed run", async () => {
    const { groupId, groupName, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await supabase.from("group_cycles").insert({
      group_id: groupId, cycle_number: 1,
      due_date: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
      grace_ends_at: new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString(),
      payout_recipient_user_id: leader.userId, payout_position: 1, status: "collecting",
    });
    await supabase.from("group_cycle_contributions").insert([
      { group_id: groupId, cycle_number: 1, member_id: memberIds[0], user_id: leader.userId, status: "paid_on_time", transaction_id: await paidContributionTx(groupId, 1, leader.userId) },
      { group_id: groupId, cycle_number: 1, member_id: memberIds[1], user_id: memberB.userId, status: "missed" },
    ]);

    // Simulate "the top-up transfer already committed, but the process
    // crashed before debt-creation ran" by performing the EF->pool transfer
    // directly, bypassing executeGroupPayout entirely.
    const poolAccount = await getGroupPoolAccount(groupId);
    const efAccount = await getGroupEmergencyFundAccount(groupId);
    const efFundTxId = uuidv4();
    await insertIdempotentTransaction({ id: efFundTxId, reference: `REF-${Date.now()}-EFFUND`, transaction_type: "contribution", status: "success", total_amount: 50_000, currency: "NGN", initiated_by: leader.userId, metadata: {} });
    await creditAccount({ accountId: efAccount!.id, transactionId: efFundTxId, amount: 50_000, description: "ZZ test EF funding" });

    const topUpTxId = uuidv4();
    await insertIdempotentTransaction({
      id: topUpTxId, reference: `EFD-${Date.now()}-SIM`, transaction_type: "emergency_fund_disbursement",
      // first-debit guard: money may only move under a PENDING transaction; it is marked successful after the movement is posted
      status: "pending", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: leader.userId,
      metadata: { group_id: groupId, group_name: groupName, cycle: 1, reason: "payout_shortfall_cover" },
    });
    await transferBetweenAccounts({ senderAccountId: efAccount!.id, recipientAccountId: poolAccount!.id, transactionId: topUpTxId, amount: CONTRIBUTION_AMOUNT, description: "ZZ simulated crash-before-debt top-up" });
    await supabase.from("transactions").update({ status: "success" }).eq("id", topUpTxId).eq("status", "pending");

    // No debt exists yet — the "crash" happened before reconciliation ran.
    const { data: noDebtYet } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("cycle_number", 1);
    expect(noDebtYet?.length ?? 0).toBe(0);

    // The next scheduled attempt (or a direct retry) re-derives from the
    // real transaction, backfilling correctly.
    const result = await reconcileEmergencyFundDebtsForCycle({ groupId, groupName, cycleNumber: 1, contributionAmount: CONTRIBUTION_AMOUNT });
    expect(result.created).toBe(1);
    expect(result.debtorUserIds).toEqual([memberB.userId]);
  }, 90000);

  it("scenario 9: scheduler replay — calling reconcile twice for the same cycle creates zero duplicate rows", async () => {
    const { groupId, groupName, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: firstPass } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("cycle_number", 1);
    expect(firstPass?.length).toBe(1);

    const replay = await reconcileEmergencyFundDebtsForCycle({ groupId, groupName, cycleNumber: 1, contributionAmount: CONTRIBUTION_AMOUNT });
    expect(replay.created).toBe(0);

    const { data: secondPass } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("cycle_number", 1);
    expect(secondPass?.length).toBe(1);
    void memberB;
  }, 90000);

  it("scenario 10: concurrent payout-deduction and voluntary repayment on the same debt row never over-repays it", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debt } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("user_id", memberB.userId).single();

    const memberAccount = await getUserAccount(memberB.userId);
    const efAccount = await getGroupEmergencyFundAccount(groupId);
    const poolAccount = await getGroupPoolAccount(groupId);

    // Fund the member's wallet so the voluntary repayment can succeed, and
    // top up the pool — it was already drained to fund cycle 1's real
    // payout, and this race deliberately calls the payout-with-debt RPC
    // directly (not through executeGroupPayout) with a fresh synthetic
    // payout amount, so the pool needs its own fresh funding for it.
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-RACE`, transaction_type: "deposit", status: "success", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await creditAccount({ accountId: memberAccount!.id, transactionId: fundTxId, amount: CONTRIBUTION_AMOUNT, description: "ZZ test race funding" });

    const poolFundTxId = uuidv4();
    await insertIdempotentTransaction({ id: poolFundTxId, reference: `REF-${Date.now()}-RACEPOOL`, transaction_type: "contribution", status: "success", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await creditAccount({ accountId: poolAccount!.id, transactionId: poolFundTxId, amount: CONTRIBUTION_AMOUNT, description: "ZZ test race pool funding" });

    // Race a direct payout-with-debt-repayment RPC call against a direct
    // voluntary-repayment RPC call on the SAME debt row, from two
    // independent calls (simulating two connections) — the RPC's own
    // row-level locking must serialize them so repaid_amount never exceeds
    // original_amount, regardless of which commits first. ledger_entries.
    // transaction_id has a real FK to transactions.id, so — same as every
    // real production call site — each transaction row must exist before
    // the RPC that writes ledger entries against it.
    const raceTxA = uuidv4();
    const raceTxB = uuidv4();
    await insertIdempotentTransaction({ id: raceTxA, reference: `REF-${Date.now()}-RACEA`, transaction_type: "payout", status: "pending", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await insertIdempotentTransaction({ id: raceTxB, reference: `REF-${Date.now()}-RACEB`, transaction_type: "emergency_fund_repayment", status: "pending", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    const [resA, resB] = await Promise.allSettled([
      processGroupPayoutWithDebtRepayment({
        poolAccountId: poolAccount!.id, recipientAccountId: memberAccount!.id, efAccountId: efAccount!.id,
        transactionId: raceTxA, payoutAmount: CONTRIBUTION_AMOUNT, debtIds: [debt.id], description: "ZZ race payout",
      }),
      processVoluntaryDebtRepayment({
        memberAccountId: memberAccount!.id, efAccountId: efAccount!.id, transactionId: raceTxB, debtId: debt.id,
        amount: CONTRIBUTION_AMOUNT, description: "ZZ race voluntary",
      }),
    ]);

    const diagnostic = JSON.stringify({
      a: resA.status === "rejected" ? String(resA.reason) : "fulfilled",
      b: resB.status === "rejected" ? String(resB.reason) : "fulfilled",
    });
    expect(resA.status === "fulfilled" || resB.status === "fulfilled", diagnostic).toBe(true);

    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("repaid_amount, original_amount, status").eq("id", debt.id).single();
    expect(debtAfter.repaid_amount).toBeLessThanOrEqual(debtAfter.original_amount);
    expect(debtAfter.status).toBe("repaid");

    const { data: repaymentRows } = await supabase.from("group_emergency_fund_debt_repayments").select("amount").eq("debt_id", debt.id);
    const totalLogged = (repaymentRows ?? []).reduce((s, r) => s + r.amount, 0);
    expect(totalLogged).toBe(debtAfter.repaid_amount);

    void getOutstandingDebtsForMemberInGroup;
  }, 90000);

  it("scenario 11: a defaulting LEADER gets removed — debt survives and cross-group eligibility still blocks them, and the group automatically gets a successor leader", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    // The LEADER is the one who defaults this time — memberB is the payout
    // recipient, leader is 'missed'.
    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["missed", "paid_on_time"], payoutRecipientUserId: memberB.userId,
    });
    const payoutResult = await executeGroupPayout({ groupId, recipientUserId: memberB.userId, initiatedBy: null });
    expect(payoutResult.ok, JSON.stringify(payoutResult)).toBe(true);

    const { data: debtBefore } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId).eq("user_id", leader.userId).single();
    expect(debtBefore.status).toBe("outstanding");

    await removeDefaultingMember({ groupId, memberId: memberIds[0], reason: "ZZ test leader removal" });

    // EF debt tracking's own responsibility: unaffected by the removal,
    // regardless of the removed member's role.
    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("status, remaining_amount, user_id").eq("id", debtBefore.id).single();
    expect(debtAfter.status).toBe(debtBefore.status);
    expect(debtAfter.remaining_amount).toBe(debtBefore.remaining_amount);
    expect(debtAfter.user_id).toBe(leader.userId);

    const summary = await getOutstandingDebtSummary(leader.userId);
    expect(summary.hasOutstanding).toBe(true);
    const leadCheck = await enforceRules(leader.userId, "group_lead_transfer", { groupId: "00000000-0000-0000-0000-000000000000" });
    expect(leadCheck.allowed).toBe(false);

    // As of the Leader Succession feature (Final Consolidated Production
    // Closure, 2026-08-13), removeDefaultingMember() now promotes the
    // highest-ranked eligible remaining active member via the same
    // rankPayoutOrder() lexicographic ranking used for payouts — see
    // groupMembership.ts. In this 2-member group, memberB is the only other
    // active member, so they become the sole successor leader; the group is
    // never left leaderless while an eligible member exists.
    const { data: remainingLeaders } = await supabase.from("group_members").select("id, user_id").eq("group_id", groupId).eq("role", "leader").eq("status", "active");
    expect(remainingLeaders?.length ?? 0).toBe(1);
    expect(remainingLeaders?.[0]?.user_id).toBe(memberB.userId);
  }, 90000);

  it("scenario 12: replaying voluntarilyRepayDebt with the same idempotencyKey never double-deducts", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debt } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("user_id", memberB.userId).single();

    const account = await getUserAccount(memberB.userId);
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-IDEMFUND`, transaction_type: "deposit", status: "success", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await creditAccount({ accountId: account!.id, transactionId: fundTxId, amount: CONTRIBUTION_AMOUNT, description: "ZZ test idempotency-replay funding" });

    const idempotencyKey = `zz-efd-idem-${Date.now()}`;
    const first = await voluntarilyRepayDebt({ userId: memberB.userId, debtId: debt.id, amount: CONTRIBUTION_AMOUNT, idempotencyKey });
    expect(first.ok).toBe(true);

    const balanceAfterFirst = (await getUserAccount(memberB.userId))!.balance;

    // Same key, same call — simulates a client retry after a dropped
    // response. Must return the same outcome, not apply the repayment twice.
    const second = await voluntarilyRepayDebt({ userId: memberB.userId, debtId: debt.id, amount: CONTRIBUTION_AMOUNT, idempotencyKey });
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.idempotentReplay).toBe(true);

    const balanceAfterSecond = (await getUserAccount(memberB.userId))!.balance;
    expect(balanceAfterSecond).toBe(balanceAfterFirst);

    const { data: debtAfter } = await supabase.from("group_emergency_fund_debts").select("repaid_amount, status").eq("id", debt.id).single();
    expect(debtAfter.repaid_amount).toBe(CONTRIBUTION_AMOUNT);
    expect(debtAfter.status).toBe("repaid");

    const { data: repaymentRows } = await supabase.from("group_emergency_fund_debt_repayments").select("id").eq("debt_id", debt.id);
    expect(repaymentRows?.length).toBe(1);
  }, 90000);

  it("scenario 13: the new reconciliation check runs clean against real debt/repayment data", async () => {
    const { groupId, members, memberIds } = await setupGroup(2);
    const [leader, memberB] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debt } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("user_id", memberB.userId).single();

    const account = await getUserAccount(memberB.userId);
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-RECONFUND`, transaction_type: "deposit", status: "success", total_amount: 400, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await creditAccount({ accountId: account!.id, transactionId: fundTxId, amount: 400, description: "ZZ test reconciliation partial repayment funding" });
    await voluntarilyRepayDebt({ userId: memberB.userId, debtId: debt.id, amount: 400 });

    const summary = await runReconciliation("emergency_fund_debt");
    expect(summary.status).toBe("completed");

    const { data: efDebtMismatches } = await supabase
      .from("reconciliation_mismatches")
      .select("issue_type, description")
      .eq("run_id", summary.runId)
      .like("issue_type", "emergency_fund_debt%");
    expect(efDebtMismatches ?? [], JSON.stringify(efDebtMismatches)).toEqual([]);
  }, 90000);

  it("scenario 14: getEmergencyFundDebtSummary reports correct aggregates for a group with one repaid and one outstanding debt", async () => {
    const { groupId, members, memberIds } = await setupGroup(3);
    const [leader, memberB, memberC] = members;

    await setupCycle({
      groupId, cycleNumber: 1, memberIds, userIds: members.map(m => m.userId),
      statuses: ["paid_on_time", "missed", "missed"], payoutRecipientUserId: leader.userId,
    });
    await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });

    const { data: debtB } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("user_id", memberB.userId).single();

    const accountB = await getUserAccount(memberB.userId);
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-ANALYTICSFUND`, transaction_type: "deposit", status: "success", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: memberB.userId, metadata: {} });
    await creditAccount({ accountId: accountB!.id, transactionId: fundTxId, amount: CONTRIBUTION_AMOUNT, description: "ZZ test analytics repayment funding" });
    await voluntarilyRepayDebt({ userId: memberB.userId, debtId: debtB.id, amount: CONTRIBUTION_AMOUNT });
    // memberC's debt stays outstanding.

    const summary = await getEmergencyFundDebtSummary(groupId);
    expect(summary.totalOutstanding).toBe(CONTRIBUTION_AMOUNT);
    expect(summary.totalRepaid).toBe(CONTRIBUTION_AMOUNT);
    expect(summary.debtorCount).toBe(1);
    expect(summary.outstandingDebtCount).toBe(1);
    expect(summary.repaymentRate).toBeCloseTo(0.5, 4);
    void memberC;
  }, 90000);

  it("scenario 15: repeated EF reliance (3+ lifetime debt events) flags the member and notifies the leader, never blocks", async () => {
    // 4 members so a different member can receive each cycle's payout —
    // the same member can only ever be paid once across the whole rotation,
    // so memberB (who always misses) can't also be the repeat recipient.
    const { groupId, members, memberIds } = await setupGroup(4);
    const [leader, memberB, memberC, memberD] = members;
    const recipients = [leader, memberC, memberD];

    // memberB defaults 3 cycles in a row — the reliance threshold.
    for (let cycle = 1; cycle <= 3; cycle++) {
      await supabase.from("groups").update({ current_cycle: cycle }).eq("id", groupId);
      await setupCycle({
        groupId, cycleNumber: cycle, memberIds, userIds: members.map(m => m.userId),
        statuses: ["paid_on_time", "missed", "paid_on_time", "paid_on_time"], payoutRecipientUserId: recipients[cycle - 1].userId,
      });
      const result = await executeGroupPayout({ groupId, recipientUserId: recipients[cycle - 1].userId, initiatedBy: null });
      expect(result.ok, JSON.stringify(result)).toBe(true);
    }

    const { data: debts } = await supabase.from("group_emergency_fund_debts").select("id").eq("group_id", groupId).eq("user_id", memberB.userId);
    expect(debts?.length).toBe(3);

    const flagResult = await checkAndFlagEfReliantMembers();
    expect(flagResult.errors).toEqual([]);

    const { data: flagRow } = await supabase
      .from("rule_execution_log")
      .select("decision, risk_severity, group_leader_notified")
      .eq("user_id", memberB.userId)
      .eq("group_id", groupId)
      .eq("decision", "flag_as_ef_reliant")
      .maybeSingle();
    expect(flagRow).not.toBeNull();
    expect(flagRow?.group_leader_notified).toBe(true);

    // Non-blocking, by design — the member is still allowed to act
    // (this checks a real unrelated action, not gated by the reliance flag).
    const contributeCheck = await enforceRules(memberB.userId, "contribution", { amount: CONTRIBUTION_AMOUNT, groupId });
    expect(contributeCheck.allowed).toBe(true);
  }, 180000); // 2026-09-27: raised from 90s after fixing checkAndFlagEfReliantMembers()'s
  // pagination bug (rules.ts) — the corrected version now correctly scans this
  // shared dev table's full, ever-growing row count (2,269+ rows, 34 real
  // candidate users at time of writing) instead of a silently-truncated
  // 1000-row slice, so it legitimately does more real work per run than the
  // buggy version ever did. Production's own job timeout (scheduler.ts) is
  // 5 minutes, far above this — this bump is purely to match the test's own
  // now-correct, and still growing, real workload in this shared dataset.
});
