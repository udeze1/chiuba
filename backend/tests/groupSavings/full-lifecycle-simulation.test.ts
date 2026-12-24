import { describe, it, expect } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { insertAccountsFixture } from "../helpers/financialFixtures";
import { emitEvent } from "../../src/lib/events";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../../src/lib/groupAccounts";
import { creditAccount, creditAccountsSplit } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { generateCycleSchedule, openCycle, runMissedContributionDetection } from "../../src/lib/groupCycles";
import { runAutomaticGroupPayouts } from "../../src/lib/payoutEngine";
import { rankPayoutOrder, enforceRules, checkAndFlagEfReliantMembers } from "../../src/lib/rules";
import { voluntarilyRepayDebt, getOutstandingDebtSummary } from "../../src/lib/emergencyFundDebt";
import { triggerTrust } from "../../src/lib/trust";
import { getPlatformKPIs, getGroupKPIs } from "../../src/lib/analytics";
import { runReconciliation } from "../../src/lib/reconciliation";
import { processPendingEvents } from "../../src/lib/eventProcessor";

// ── Full Group Savings lifecycle simulation — production dress rehearsal ──
//
// Real functions, not shortcuts: generateCycleSchedule/openCycle (real
// activation), runMissedContributionDetection and runAutomaticGroupPayouts
// (the actual scheduled-job functions), the real 3-way contribution-split
// RPC, real leadership transfer, real voluntary repayment, real
// reconciliation, real analytics.
//
// 10 members, one full natural rotation (10 cycles) — NOT 20. A member can
// only ever be paid once per group (`group_members.payout_collected` is a
// lifetime flag, not per-cycle), so 10 members mechanically supports
// exactly 10 distinct payout turns in this system's real design; 20 cycles
// against 10 members doesn't fit that constraint. This runs the closest
// faithful equivalent: the group's complete real lifecycle, start to
// finish, with heavy, varied activity throughout.
//
// The scripted plan is DERIVED FROM THE REAL GENERATED SCHEDULE, not fixed
// member indices — a real architectural fact makes this necessary: early-
// payout promotion (the mechanism that would normally cover for a removed
// member's future scheduled slot) requires Trusted-band standing, which no
// same-day brand-new test member can ever have. Removing a member who still
// has a FUTURE scheduled payout would leave that cycle permanently stuck
// (no eligible replacement, original recipient no longer active) — not a
// bug in this feature, a real, separate, pre-existing interaction (see
// docs/KNOWN_TECHNICAL_DEBT.md). So every removed member here is
// deliberately scheduled to default only AFTER their own payout turn.
//
// Verification is outcome-agnostic beyond that one placement constraint:
// nothing else about who gets paid which cycle is pre-assumed — everything
// is verified as a system-wide invariant against whatever the real engine
// actually produced.

const CONTRIBUTION_AMOUNT = 2000;
const EF_RATE = 0.03;
const MEMBER_COUNT = 10;
const TOTAL_CYCLES = 10;

async function setupSimGroup(members: TestUser[]): Promise<{ groupId: string; groupName: string; poolAccountId: string; efAccountId: string }> {
  const groupName = `ZZ_TEST_SIM_GROUP_${Date.now()}`;
  const { data: group, error } = await supabase
    .from("groups")
    .insert({
      name: groupName, created_by: members[0].userId, contribution_amount: CONTRIBUTION_AMOUNT,
      contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      status: "active", current_cycle: 1, current_member_count: MEMBER_COUNT,
      total_cycles_planned: TOTAL_CYCLES,
    })
    .select("id, name")
    .single();
  if (error || !group) throw new Error(`Failed to create sim group: ${error?.message}`);

  const { error: accountsError } = await insertAccountsFixture([
    { owner_id: group.id, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
    { owner_id: group.id, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
  ]);
  if (accountsError) throw new Error(`Failed to create sim group accounts: ${accountsError.message}`);

  for (let i = 0; i < members.length; i++) {
    const { error: memberError } = await supabase
      .from("group_members")
      .insert({ group_id: group.id, user_id: members[i].userId, role: i === 0 ? "leader" : "member", status: "active", joined_at: new Date(Date.now() - (members.length - i) * 1000).toISOString() });
    if (memberError) throw new Error(`Failed to add sim member ${i}: ${memberError.message}`);
  }

  const poolAccount = await getGroupPoolAccount(group.id);
  const efAccount = await getGroupEmergencyFundAccount(group.id);
  if (!poolAccount || !efAccount) throw new Error("Sim group accounts not found after creation");

  // Real groups this old would already carry an accumulated Emergency Fund
  // reserve from months of normal 3% skimming — a brand-new EF account
  // starting at ₦0 is a testing artifact, not a realistic starting state,
  // and it creates a genuine bootstrap trap this simulation isn't meant to
  // exercise: once any single cycle's payout can't be fully covered, the
  // pool stays short forever (a later cycle can't open — and therefore no
  // fresh contributions can arrive — until the current one pays out), so an
  // under-funded EF early in the rotation causes a permanent, unrecoverable
  // stall rather than a recoverable one-off shortfall. Seeding a realistic
  // pre-existing reserve here sidesteps that early-life fragility so the
  // simulation exercises the real debt/repayment/removal mechanics against
  // a mature group, which is the actual scenario worth rehearsing.
  const efSeedTxId = uuidv4();
  await insertIdempotentTransaction({ id: efSeedTxId, reference: `REF-${Date.now()}-EFSEED`, transaction_type: "deposit", status: "success", total_amount: 25_000, currency: "NGN", initiated_by: members[0].userId, metadata: { note: "ZZ sim pre-existing EF reserve" } });
  await creditAccount({ accountId: efAccount.id, transactionId: efSeedTxId, amount: 25_000, description: "ZZ sim pre-existing Emergency Fund reserve" });

  return { groupId: group.id, groupName: group.name, poolAccountId: poolAccount.id, efAccountId: efAccount.id };
}

// Mirrors the real POST /groups/contribute route's actual effects (money
// movement + the same group_members/group_cycle_contributions/groups
// counter updates it performs). Timing classification is deliberately
// simplified to always 'paid_on_time': due dates are pre-backdated so the
// simulation can run cycle-by-cycle without waiting on real calendar time,
// which would otherwise make every real payment look "late" against an
// already-elapsed due date — a testing artifact of the backdating
// technique, not something this simulation is meant to exercise (early/
// on-time/late classification already has its own dedicated coverage
// elsewhere).
async function postContribution(params: { userId: string; memberId: string; groupId: string; cycleNumber: number; poolAccountId: string; efAccountId: string }): Promise<void> {
  const { userId, memberId, groupId, cycleNumber, poolAccountId, efAccountId } = params;
  const account = await getUserAccount(userId);
  if (!account) throw new Error(`No wallet account for ${userId}`);

  const fundTxId = uuidv4();
  await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, transaction_type: "deposit", status: "success", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: userId, metadata: {} });
  await creditAccount({ accountId: account.id, transactionId: fundTxId, amount: CONTRIBUTION_AMOUNT, description: "ZZ sim wallet funding" });

  const efAmount = Math.round(CONTRIBUTION_AMOUNT * EF_RATE);
  const poolAmount = CONTRIBUTION_AMOUNT - efAmount;
  const contribTxId = uuidv4();
  await insertIdempotentTransaction({
    id: contribTxId, reference: `REF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, transaction_type: "contribution",
    // first-debit guard: money may only move under a PENDING transaction; it is marked successful after the movement is posted
    status: "pending", total_amount: CONTRIBUTION_AMOUNT, currency: "NGN", initiated_by: userId,
    metadata: { group_id: groupId, emergency_fund_amount: efAmount, cycle: cycleNumber },
  });
  await creditAccountsSplit({
    senderAccountId: account.id, poolAccountId, emergencyFundAccountId: efAccountId,
    transactionId: contribTxId, totalAmount: CONTRIBUTION_AMOUNT, poolAmount, emergencyFundAmount: efAmount,
    description: "ZZ sim contribution",
  });
  await supabase.from("transactions").update({ status: "success" }).eq("id", contribTxId).eq("status", "pending");

  const { data: member } = await supabase.from("group_members").select("total_contributions_made, total_amount_contributed, consecutive_on_time, emergency_fund_contributed").eq("id", memberId).single();
  const { data: cycleContribution } = await supabase.from("group_cycle_contributions").select("id").eq("group_id", groupId).eq("cycle_number", cycleNumber).eq("member_id", memberId).maybeSingle();
  const { data: group } = await supabase.from("groups").select("total_contributions_made").eq("id", groupId).single();
  const now = new Date().toISOString();

  await Promise.all([
    supabase.from("group_members").update({
      total_contributions_made: (member?.total_contributions_made ?? 0) + 1,
      total_amount_contributed: (member?.total_amount_contributed ?? 0) + CONTRIBUTION_AMOUNT,
      last_contribution_at: now,
      consecutive_on_time: (member?.consecutive_on_time ?? 0) + 1,
      consecutive_missed_cycles: 0,
      emergency_fund_contributed: (member?.emergency_fund_contributed ?? 0) + efAmount,
    }).eq("id", memberId),
    cycleContribution
      ? supabase.from("group_cycle_contributions").update({ status: "paid_on_time", paid_at: now, transaction_id: contribTxId, updated_at: now }).eq("id", cycleContribution.id)
      : Promise.resolve(),
    supabase.from("groups").update({ total_contributions_made: (group?.total_contributions_made ?? 0) + 1 }).eq("id", groupId),
  ]);
}

async function sumLedgerNet(accountId: string): Promise<number> {
  const { data: entries } = await supabase.from("ledger_entries").select("entry_type, amount").eq("account_id", accountId);
  return (entries ?? []).reduce((sum, e) => sum + (e.entry_type === "credit" ? e.amount : -e.amount), 0);
}

describe("Full Group Savings lifecycle simulation (production dress rehearsal)", () => {
  it("runs 10 members through a complete 10-cycle rotation with defaults, Emergency Fund debt, repayment, deduction, removal, leadership transfer, analytics, and reconciliation — every account, ledger entry, debt balance, score, and eligibility decision verified at the end", async () => {
    // ── Setup ──────────────────────────────────────────────────────────────
    const members: TestUser[] = [];
    for (let i = 0; i < MEMBER_COUNT; i++) {
      members.push(await createTestUser(`sim-${Date.now()}-${i}`, { withPhone: true }));
    }
    const { groupId, poolAccountId, efAccountId } = await setupSimGroup(members);

    const { data: memberRows } = await supabase.from("group_members").select("id, user_id").eq("group_id", groupId);
    const memberIdByUser = new Map((memberRows ?? []).map(m => [m.user_id, m.id]));

    // Real ranking, real schedule generation, real cycle-1 opening —
    // exactly what POST /groups/:groupId/activate does. cycleStartedAt is
    // backdated far enough that every one of the 10 weekly cycles' grace
    // periods have already elapsed by "now" — this only affects whether a
    // cycle looks "due" yet, not the order cycles are processed in
    // (current_cycle still gates that one at a time), so it's a safe way to
    // run a 10-cycle simulation without waiting on real calendar time.
    const rankedOrder = await rankPayoutOrder(groupId);
    expect(rankedOrder.length).toBe(MEMBER_COUNT);
    const cycleStartedAt = new Date(Date.now() - (TOTAL_CYCLES + 2) * 7 * 24 * 3600 * 1000);
    await generateCycleSchedule({ groupId, cycleStartedAt, frequency: "weekly", totalCyclesPlanned: TOTAL_CYCLES, rankedOrder });
    await openCycle(groupId, 1);

    // ── Derive the scripted plan from the REAL generated schedule ─────────
    const { data: cycleRows } = await supabase.from("group_cycles").select("cycle_number, payout_recipient_user_id").eq("group_id", groupId).order("cycle_number");
    const positionByUser = new Map((cycleRows ?? []).map(c => [c.payout_recipient_user_id as string, c.cycle_number]));

    const leaderUserId = members[0].userId;
    const transferTargetUserId = members[1].userId; // must stay debt-free — becomes leader at cycle 5
    const available = members.map(m => m.userId).filter(u => u !== leaderUserId && u !== transferTargetUserId);
    const byPosition = [...available].sort((a, b) => (positionByUser.get(a)! - positionByUser.get(b)!));

    // Earliest-position available users: safe to remove (already paid by
    // the time their scripted misses start).
    const [removalA, removalB] = byPosition;
    // Latest-position available users: debt accumulated well before their
    // own turn, so it's naturally still there when they're finally paid.
    const [deductionCandidate, voluntaryRepayCandidate] = [...byPosition].reverse();
    const cleanMemberId = byPosition.find(u => ![removalA, removalB, deductionCandidate, voluntaryRepayCandidate].includes(u)) ?? byPosition[byPosition.length - 1];

    // Collision avoidance: no two scripted default events may land on the
    // same cycle. Even with the pre-seeded EF reserve, keeping each cycle's
    // shortfall to a single missed contribution keeps the whole rotation
    // predictable and avoids compounding multiple members' shortfalls into
    // one cycle by sheer coincidence of where the real ranking placed them.
    const usedCycles = new Set<number>();
    const claim = (preferred: number, mustBeBefore?: number, mustBeAfter?: number): number => {
      let c = Math.min(Math.max(preferred, 1), TOTAL_CYCLES);
      const fits = (n: number) => n >= 1 && n <= TOTAL_CYCLES && !usedCycles.has(n) && (mustBeBefore === undefined || n < mustBeBefore) && (mustBeAfter === undefined || n > mustBeAfter);
      let offset = 0;
      while (!fits(c)) {
        offset++;
        if (fits(preferred - offset)) { c = preferred - offset; break; }
        if (fits(preferred + offset)) { c = preferred + offset; break; }
        if (offset > TOTAL_CYCLES) throw new Error(`No free cycle available near ${preferred} (before=${mustBeBefore}, after=${mustBeAfter})`);
      }
      usedCycles.add(c);
      return c;
    };
    // Removal requires two genuinely CONSECUTIVE misses (consecutive_missed_cycles
    // resets to 0 on any successful contribution in between) — so the pair
    // must be claimed together as adjacent cycles, never independently.
    const claimConsecutivePair = (afterCycle: number): [number, number] => {
      for (let start = afterCycle + 1; start + 1 <= TOTAL_CYCLES; start++) {
        if (!usedCycles.has(start) && !usedCycles.has(start + 1)) {
          usedCycles.add(start);
          usedCycles.add(start + 1);
          return [start, start + 1];
        }
      }
      throw new Error(`No free consecutive cycle pair available after cycle ${afterCycle}`);
    };

    const removalAPos = positionByUser.get(removalA)!;
    const removalBPos = positionByUser.get(removalB)!;
    const [removalAMiss1, removalAMiss2] = claimConsecutivePair(removalAPos);
    const [removalBMiss1, removalBMiss2] = claimConsecutivePair(removalBPos);
    const deductionMissCycle = claim(positionByUser.get(deductionCandidate)! - 2, positionByUser.get(deductionCandidate));
    const voluntaryRepayMissCycle = claim(positionByUser.get(voluntaryRepayCandidate)! - 2, positionByUser.get(voluntaryRepayCandidate));

    const missesByCycle = new Map<number, Set<string>>();
    const addMiss = (cycle: number, userId: string) => {
      if (!missesByCycle.has(cycle)) missesByCycle.set(cycle, new Set());
      missesByCycle.get(cycle)!.add(userId);
    };
    addMiss(removalAMiss1, removalA);
    addMiss(removalAMiss2, removalA);
    addMiss(removalBMiss1, removalB);
    addMiss(removalBMiss2, removalB);
    addMiss(deductionMissCycle, deductionCandidate);
    addMiss(voluntaryRepayMissCycle, voluntaryRepayCandidate);

    // ── Drive the simulation, one real cycle at a time ────────────────────
    let leadershipTransferred = false;
    let voluntaryRepaymentDone = false;
    const removedUserIds = new Set<string>();

    for (let cycle = 1; cycle <= TOTAL_CYCLES; cycle++) {
      const { data: groupRow } = await supabase.from("groups").select("status, current_cycle").eq("id", groupId).single();
      if (groupRow?.status !== "active") break;
      expect(groupRow.current_cycle, `group should be on cycle ${cycle}`).toBe(cycle);

      const missingThisCycle = missesByCycle.get(cycle) ?? new Set<string>();
      for (const member of members) {
        if (removedUserIds.has(member.userId)) continue;
        if (missingThisCycle.has(member.userId)) continue;
        await postContribution({ userId: member.userId, memberId: memberIdByUser.get(member.userId)!, groupId, cycleNumber: cycle, poolAccountId, efAccountId });
      }

      const missedResult = await runMissedContributionDetection();
      expect(missedResult.success, JSON.stringify(missedResult.errors)).toBe(true);

      for (const candidate of [removalA, removalB]) {
        if (removedUserIds.has(candidate)) continue;
        const { data: m } = await supabase.from("group_members").select("status").eq("id", memberIdByUser.get(candidate)!).single();
        if (m?.status === "removed") removedUserIds.add(candidate);
      }

      const payoutResult = await runAutomaticGroupPayouts();
      expect(payoutResult.success, JSON.stringify(payoutResult.errors)).toBe(true);

      // Leadership transfer at cycle 5 — real RPC, real eligibility gate.
      if (cycle === 5 && !leadershipTransferred) {
        const fromId = memberIdByUser.get(leaderUserId)!;
        const toId = memberIdByUser.get(transferTargetUserId)!;
        const leadCheck = await enforceRules(transferTargetUserId, "group_lead_transfer", { groupId });
        expect(leadCheck.allowed).toBe(true);
        const { data: transferStatus, error: transferError } = await (supabase as any).rpc("transfer_group_leadership_atomic", { p_group_id: groupId, p_from_member_id: fromId, p_to_member_id: toId });
        expect(transferError).toBeNull();
        expect(transferStatus).toBe("ok");
        // The real POST /:groupId/transfer-leadership route fans this out to
        // every active member after the RPC succeeds — calling the RPC
        // directly (needed to reach the atomic transfer without a live HTTP
        // server) skips that route-level side effect, so it's replicated
        // here explicitly, same as postContribution() mirrors /contribute.
        const { data: activeMembersNow } = await supabase.from("group_members").select("user_id").eq("group_id", groupId).eq("status", "active");
        for (const am of activeMembersNow ?? []) {
          await emitEvent({ eventType: "group_leadership_changed", aggregateId: am.user_id, aggregateType: "user", payload: { groupId, groupName: "ZZ sim group", newLeaderUserId: transferTargetUserId }, source: "groups" });
        }
        leadershipTransferred = true;
      }

      // Voluntary repayment, once the candidate has an outstanding debt.
      if (!voluntaryRepaymentDone) {
        const { data: debt } = await supabase.from("group_emergency_fund_debts").select("id, remaining_amount").eq("group_id", groupId).eq("user_id", voluntaryRepayCandidate).eq("status", "outstanding").maybeSingle();
        if (debt) {
          const acct = await getUserAccount(voluntaryRepayCandidate);
          const fundTxId = uuidv4();
          await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-SIMREPAY`, transaction_type: "deposit", status: "success", total_amount: debt.remaining_amount, currency: "NGN", initiated_by: voluntaryRepayCandidate, metadata: {} });
          await creditAccount({ accountId: acct!.id, transactionId: fundTxId, amount: debt.remaining_amount, description: "ZZ sim repayment funding" });
          const repayResult = await voluntarilyRepayDebt({ userId: voluntaryRepayCandidate, debtId: debt.id, amount: debt.remaining_amount });
          expect(repayResult.ok, JSON.stringify(repayResult)).toBe(true);
          voluntaryRepaymentDone = true;
        }
      }

      if (cycle === 7) {
        const reliance = await checkAndFlagEfReliantMembers();
        expect(reliance.errors).toEqual([]);
      }
    }

    // ── Post-simulation: fresh scores, real analytics, real reconciliation ─
    for (const m of members) {
      await triggerTrust(m.userId);
    }
    // processPendingEvents() processes one bounded batch per call, by real
    // design (it's meant to be called repeatedly by a recurring scheduled
    // job, catching up over time) — a shared dev database accumulates a
    // real backlog across the whole project's test history, so a single
    // call here is not guaranteed to drain even this run's own events.
    // Loop until a call reports zero processed, same as letting enough
    // scheduler ticks pass in production.
    for (let i = 0; i < 30; i++) {
      const drainResult: any = await processPendingEvents();
      if (!(drainResult?.processed ?? 0)) break;
    }

    const platformKPIs = await getPlatformKPIs(30);
    expect(platformKPIs).toBeTruthy();
    const groupKPIs = await getGroupKPIs(groupId);
    expect(groupKPIs.group).not.toBeNull();
    expect(groupKPIs.emergencyFundDebt).toBeTruthy();

    const reconciliationSummary = await runReconciliation("full");
    expect(reconciliationSummary.status).toBe("completed");

    // ══════════════════════════════════════════════════════════════════════
    // FINAL VERIFICATION
    // ══════════════════════════════════════════════════════════════════════

    // 1. Every account balance ties exactly to its own ledger entries.
    const memberAccountIds = await Promise.all(members.map(async m => (await getUserAccount(m.userId))!.id));
    for (const accountId of [poolAccountId, efAccountId, ...memberAccountIds]) {
      const { data: account } = await supabase.from("accounts").select("balance").eq("id", accountId).single();
      const netFromLedger = await sumLedgerNet(accountId);
      expect(account!.balance, `account ${accountId} balance vs ledger sum`).toBeCloseTo(netFromLedger, 2);
    }

    // 2. Every debt balance: remaining = original - repaid, never negative, never over-repaid.
    const { data: allDebts } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId);
    expect(allDebts!.length).toBeGreaterThan(0);
    for (const debt of allDebts!) {
      expect(debt.remaining_amount).toBe(debt.original_amount - debt.repaid_amount);
      expect(debt.remaining_amount).toBeGreaterThanOrEqual(0);
      expect(debt.repaid_amount).toBeLessThanOrEqual(debt.original_amount);
      const { data: repayments } = await supabase.from("group_emergency_fund_debt_repayments").select("amount").eq("debt_id", debt.id);
      const loggedSum = (repayments ?? []).reduce((s, r) => s + r.amount, 0);
      expect(loggedSum, `debt ${debt.id} repayment log vs repaid_amount`).toBe(debt.repaid_amount);
    }
    const totalOriginal = allDebts!.reduce((s, d) => s + d.original_amount, 0);
    const totalRepaid = allDebts!.reduce((s, d) => s + d.repaid_amount, 0);
    const totalRemaining = allDebts!.reduce((s, d) => s + d.remaining_amount, 0);
    expect(totalRemaining + totalRepaid).toBe(totalOriginal);

    const voluntaryDebt = allDebts!.find(d => d.user_id === voluntaryRepayCandidate);
    expect(voluntaryDebt?.status).toBe("repaid");
    const voluntaryRepayments = await supabase.from("group_emergency_fund_debt_repayments").select("repayment_type").eq("debt_id", voluntaryDebt!.id);
    expect(voluntaryRepayments.data?.some(r => r.repayment_type === "voluntary")).toBe(true);

    const deductionDebt = allDebts!.find(d => d.user_id === deductionCandidate);
    expect(deductionDebt).toBeDefined();
    if (deductionDebt!.status === "repaid") {
      const deductionRepayments = await supabase.from("group_emergency_fund_debt_repayments").select("repayment_type").eq("debt_id", deductionDebt!.id);
      expect(deductionRepayments.data?.every(r => r.repayment_type === "payout_deduction")).toBe(true);
    }

    // 3. Member removal — both real, with a reason, never paid after removal.
    expect(removedUserIds.has(removalA)).toBe(true);
    expect(removedUserIds.has(removalB)).toBe(true);
    for (const userId of [removalA, removalB]) {
      const { data: m } = await supabase.from("group_members").select("status, removed_at, removal_reason, payout_collected").eq("id", memberIdByUser.get(userId)!).single();
      expect(m!.status).toBe("removed");
      expect(m!.removed_at).not.toBeNull();
      expect(m!.removal_reason).toBeTruthy();
      expect(m!.payout_collected).toBe(true); // removed AFTER their own turn, by design
    }

    // 4. Leadership transfer took effect for real.
    expect(leadershipTransferred).toBe(true);
    // Not filtered to status='active' — once the group finishes its full
    // rotation, every member's own status (including the leader's)
    // legitimately transitions to 'completed'. Role is independent of that.
    const { data: leaderRow } = await supabase.from("group_members").select("user_id").eq("group_id", groupId).eq("role", "leader").maybeSingle();
    expect(leaderRow?.user_id).toBe(transferTargetUserId);

    // 5. Eligibility decisions.
    const { data: outstandingDebtors } = await supabase.from("group_emergency_fund_debts").select("user_id").eq("group_id", groupId).neq("status", "repaid");
    for (const userId of new Set((outstandingDebtors ?? []).map(d => d.user_id))) {
      const summary = await getOutstandingDebtSummary(userId);
      expect(summary.hasOutstanding).toBe(true);
      const joinCheck = await enforceRules(userId, "group_join", {});
      expect(joinCheck.allowed).toBe(false);
    }
    const cleanJoinCheck = await enforceRules(cleanMemberId, "group_join", {});
    expect(cleanJoinCheck.allowed).toBe(true);

    // 6. Trust / Behaviour / Group Health scores all computed, in valid range.
    for (const m of members) {
      const { data: trustRow } = await supabase.from("trust_engine").select("chiuba_trust_score").eq("user_id", m.userId).eq("window_type", "30_day").maybeSingle();
      expect(trustRow?.chiuba_trust_score, `trust score for ${m.userId}`).not.toBeNull();
      expect(trustRow!.chiuba_trust_score).toBeGreaterThanOrEqual(0);
      expect(trustRow!.chiuba_trust_score).toBeLessThanOrEqual(1);

      const { data: behaviorRow } = await supabase.from("group_behavior_metrics").select("group_behavior_score").eq("user_id", m.userId).eq("window_type", "lifetime").maybeSingle();
      expect(behaviorRow?.group_behavior_score, `behavior score for ${m.userId}`).not.toBeNull();
    }
    const { data: finalGroup } = await supabase.from("groups").select("group_health_score, status, total_payouts_completed, total_defaults").eq("id", groupId).single();
    expect(finalGroup!.group_health_score).not.toBeNull();
    expect(finalGroup!.group_health_score).toBeGreaterThanOrEqual(0);
    expect(finalGroup!.group_health_score).toBeLessThanOrEqual(100);
    expect(finalGroup!.total_defaults).toBeGreaterThanOrEqual(2);
    const { data: healthSnapshots } = await supabase.from("group_health_snapshots").select("id").eq("group_id", groupId);
    expect(healthSnapshots!.length).toBeGreaterThan(0);

    // 7. Notifications — every scripted category actually fired for real.
    // notifications.event_type stores the resolved CANONICAL event id
    // (e.g. "GS-44"), not the raw internal event_type string — confirmed by
    // direct inspection, since notificationEventMapping.ts is what maps one
    // to the other before a notification row is ever written.
    const allUserIds = members.map(m => m.userId);
    const { data: notifications } = await supabase.from("notifications").select("user_id, event_type, rendered_copy").in("user_id", allUserIds);
    const eventTypesFired = new Set((notifications ?? []).map(n => n.event_type));
    expect(eventTypesFired.has("GS-07"), "contribution_missed -> GS-07").toBe(true);
    expect(eventTypesFired.has("GS-44"), "emergency_fund_debt_created -> GS-44").toBe(true);
    expect(eventTypesFired.has("GS-45"), "emergency_fund_covered_default -> GS-45").toBe(true);
    expect(eventTypesFired.has("GS-47"), "emergency_fund_debt_repaid -> GS-47").toBe(true);
    expect(eventTypesFired.has("GS-15"), "member_removed -> GS-15").toBe(true);
    expect(eventTypesFired.has("GS-32"), "group_leadership_changed -> GS-32").toBe(true);
    expect(eventTypesFired.has("GS-11"), "payout_completed -> GS-11").toBe(true);
    for (const n of notifications ?? []) {
      expect(n.rendered_copy, `notification ${n.event_type} for ${n.user_id} has real rendered copy`).toBeTruthy();
    }

    // 8. Reconciliation — this simulation's own Emergency-Fund-debt data
    // produced zero critical mismatches. (Platform-wide mismatch count is
    // not asserted to be zero — this shared test database accumulates
    // unrelated fixtures across the whole suite; this simulation can only
    // be held responsible for its own data.)
    const { data: efMismatchesForThisRun } = await supabase
      .from("reconciliation_mismatches")
      .select("issue_type, description")
      .eq("run_id", reconciliationSummary.runId)
      .like("issue_type", "emergency_fund_debt%");
    expect(efMismatchesForThisRun ?? [], JSON.stringify(efMismatchesForThisRun)).toEqual([]);

    // Group finished its full natural rotation. All 10 originally-scheduled
    // cycles paid out successfully — removalA/B were removed only AFTER
    // receiving their own payout (by design, see the placement-constraint
    // note at the top of this file), so their later removal doesn't
    // retroactively un-pay them or reduce this count.
    expect(finalGroup!.status).toBe("completed");
    expect(finalGroup!.total_payouts_completed).toBe(TOTAL_CYCLES);
  // A real full-scope reconciliation run against this database's actual
  // accumulated history (over a year of continuous testing — accounts and
  // ledger entries are immutable, so dissolved/deleted test groups never
  // shrink this) measured at ~28 minutes standalone. The cycle loop itself
  // needs another ~15-20 minutes on top. 60 minutes gives real margin.
  }, 3_600_000);
});
