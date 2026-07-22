import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { transferBetweenAccounts, creditAccountsSplit } from "../lib/ledger";
import { recordOutcome } from "../lib/outcomes";
import { emitSignal, RULES } from "../lib/signals";
import { triggerGroupHealth } from "../lib/groupHealth";
import { enforceRules, rankPayoutOrder } from "../lib/rules";
import { triggerLiquidityEvent } from "../lib/treasury";
import { authMiddleware } from "../middleware/auth";
import { groupPayoutLimiter } from "../middleware/rateLimiter";
import { generateUniqueCode } from "../lib/codes";
import { findIdempotentReplay, insertIdempotentTransaction } from "../lib/idempotency";
import { generateCycleSchedule, openCycle, awardMilestone } from "../lib/groupCycles";
import { blockDuringMaintenance } from "../middleware/maintenanceGate";

const router = Router();
router.use(authMiddleware);

// ─── helpers ─────────────────────────────────────────────────────────────────

// Secure + collision-checked — invite_code is looked up with `.single()` in
// POST /groups/join, so a duplicate would be a real correctness bug, not just
// a security nit.
export async function generateInviteCode(): Promise<string> {
  return generateUniqueCode(async (code) => {
    const { data } = await supabase.from("groups").select("id").eq("invite_code", code).maybeSingle();
    return !!data;
  });
}

export function generateGroupAccountNumber(): string {
  return "8" + Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000).toString();
}

export async function getUserAccount(userId: string) {
  const { data } = await supabase
    .from("accounts")
    .select("id, account_number, balance, account_status")
    .eq("owner_id", userId)
    .eq("owner_type", "user")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

export async function getGroupPoolAccount(groupId: string) {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number")
    .eq("owner_id", groupId)
    .eq("owner_type", "group")
    .eq("account_type", "group_pool")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

export async function getGroupEmergencyFundAccount(groupId: string) {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number")
    .eq("owner_id", groupId)
    .eq("owner_type", "group")
    .eq("account_type", "group_emergency_fund")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

// 3% of every contribution funds the group's Emergency Fund, which exists to
// cover payout shortfalls caused by defaulting members — not a member-facing
// request. See docs/GROUP_MANAGEMENT_MODEL.md and the emergency fund section
// of the Group Savings production-readiness pass for the full model.
export const EMERGENCY_FUND_CONTRIBUTION_RATE = 0.03;

// ─── POST /groups/create ──────────────────────────────────────────────────────
// Creates group + pool account + leader membership atomically via Postgres RPC
router.post("/create", async (req, res) => {
  const { name, location, contributionAmount, frequency, maxMembers, startDate, visibility } = req.body;

  if (!name || !contributionAmount || !frequency || !maxMembers || !startDate) {
    res.status(400).json({ error: "name, contributionAmount, frequency, maxMembers, startDate are required" });
    return;
  }
  if (!["daily", "weekly", "biweekly", "monthly"].includes(frequency)) {
    res.status(400).json({ error: "frequency must be daily, weekly, biweekly, or monthly" });
    return;
  }
  // Bug fix (found during Group Savings verification): this was looser than
  // the real DB constraint (groups_valid_member_range: 5-20), so a value
  // like 3 passed this check and then failed with a raw, confusing
  // constraint-violation error instead of a clean validation message.
  if (maxMembers < 5 || maxMembers > 20) {
    res.status(400).json({ error: "maxMembers must be between 5 and 20" });
    return;
  }
  if (typeof contributionAmount !== "number" || contributionAmount < 100) {
    res.status(400).json({ error: "Minimum contribution amount is ₦100" });
    return;
  }

  try {
    // Trust band check — Known and above required to create a group
    const createRule = await enforceRules(req.userId, "group_create");
    if (!createRule.allowed) {
      res.status(403).json({ error: createRule.reason, decision: createRule.decision });
      return;
    }

    const groupId = uuidv4();
    const poolAccountNumber = generateGroupAccountNumber();
    const inviteCode = await generateInviteCode();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcError } = await (supabase as any).rpc("create_group_with_pool", {
      p_group_id: groupId,
      p_name: name,
      p_created_by: req.userId,
      p_contribution_amount: contributionAmount,
      p_frequency: frequency,
      p_max_members: maxMembers,
      p_start_date: startDate,
      p_pool_account_number: poolAccountNumber,
      p_invite_code: inviteCode,
      p_visibility: visibility ?? "private",
      p_location: location ?? null,
    });

    if (rpcError) {
      console.error("[groups/create] RPC error:", rpcError.message);
      res.status(500).json({ error: `Failed to create group: ${rpcError.message}` });
      return;
    }

    await emitEvent({
      eventType: "group_created",
      aggregateId: groupId,
      aggregateType: "group",
      payload: { groupId, name, createdBy: req.userId, contributionAmount, frequency, maxMembers },
      initiatedBy: req.userId,
      source: "groups",
    });

    res.status(201).json({
      success: true,
      groupId,
      name,
      inviteCode,
      poolAccountNumber,
      message: "Group created successfully",
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Group creation failed" });
  }
});

// ─── POST /groups/join ────────────────────────────────────────────────────────
router.post("/join", async (req, res) => {
  const { inviteCode } = req.body;

  if (!inviteCode) {
    res.status(400).json({ error: "inviteCode is required" });
    return;
  }

  try {
    const { data: group, error: groupError } = await supabase
      .from("groups")
      .select("id, name, status, current_member_count, max_members, contribution_amount, contribution_frequency")
      .eq("invite_code", inviteCode)
      .single();

    if (groupError || !group) {
      res.status(404).json({ error: "Invalid invite code" });
      return;
    }
    if (group.status !== "forming" && group.status !== "active") {
      res.status(400).json({ error: "This group is not accepting new members" });
      return;
    }
    if ((group.current_member_count ?? 0) >= group.max_members) {
      res.status(400).json({ error: "Group is full" });
      return;
    }

    // CBN tier must support the group's contribution amount
    const joinRule = await enforceRules(req.userId, "group_join", { amount: group.contribution_amount, groupId: group.id });
    if (!joinRule.allowed) {
      res.status(403).json({ error: joinRule.reason, decision: joinRule.decision });
      return;
    }

    // Check if already a member
    const { data: existingMember } = await supabase
      .from("group_members")
      .select("id, status")
      .eq("group_id", group.id)
      .eq("user_id", req.userId)
      .single();

    if (existingMember && existingMember.status !== "left") {
      res.status(400).json({ error: "You are already a member of this group" });
      return;
    }

    const memberId = uuidv4();
    const { error: memberError } = await supabase.from("group_members").insert({
      id: memberId,
      group_id: group.id,
      user_id: req.userId,
      role: "member",
      status: "active",
      joined_at: new Date().toISOString(),
    });

    if (memberError) {
      console.error("[groups/join] insert error:", memberError.message);
      res.status(500).json({ error: "Failed to join group" });
      return;
    }

    await supabase
      .from("groups")
      .update({ current_member_count: (group.current_member_count ?? 0) + 1 })
      .eq("id", group.id);

    await emitEvent({
      eventType: "group_joined",
      aggregateId: group.id,
      aggregateType: "group",
      payload: { groupId: group.id, userId: req.userId, memberId, groupName: group.name },
      initiatedBy: req.userId,
      source: "groups",
    });

    // Recompute health whenever membership composition changes
    triggerGroupHealth(group.id).catch(err => {
      console.error("[GROUP_HEALTH] join trigger failed:", (err as Error).message);
    });

    res.status(201).json({
      success: true,
      groupId: group.id,
      groupName: group.name,
      memberId,
      contributionAmount: group.contribution_amount,
      frequency: group.contribution_frequency,
      message: "Joined group successfully",
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to join group" });
  }
});

// ─── POST /groups/contribute ──────────────────────────────────────────────────
// Member contributes to their group's pool. Amount must exactly match contribution_amount.
router.post("/contribute", blockDuringMaintenance, async (req, res) => {
  const { groupId, amount, idempotencyKey } = req.body;

  if (!groupId || !amount || typeof amount !== "number" || amount <= 0) {
    res.status(400).json({ error: "groupId and valid amount are required" });
    return;
  }

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      res.status(200).json({ success: true, transactionId: replay.transactionId, reference: replay.reference, message: "This contribution was already processed.", idempotentReplay: true });
      return;
    }

    const { data: group, error: groupError } = await supabase
      .from("groups")
      .select("id, name, status, contribution_amount, current_cycle, current_member_count, total_contributions_made")
      .eq("id", groupId)
      .single();

    if (groupError || !group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }
    if (group.status !== "active") {
      res.status(400).json({ error: "Group is not active" });
      return;
    }
    if (amount !== group.contribution_amount) {
      res.status(400).json({ error: `Contribution must be exactly ₦${group.contribution_amount}` });
      return;
    }

    const { data: member, error: memberError } = await supabase
      .from("group_members")
      .select("id, status, total_contributions_made, total_amount_contributed, consecutive_on_time, emergency_fund_contributed")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (memberError || !member) {
      res.status(403).json({ error: "You are not a member of this group" });
      return;
    }
    if (member.status !== "active") {
      res.status(403).json({ error: "Your membership is not active" });
      return;
    }

    // CBN tier daily outflow limit + AML risk-state check — same gate every
    // other outflow (transfer/withdraw/airtime/data/bill) already goes through.
    const contributeRule = await enforceRules(req.userId, "contribution", { amount, groupId });
    if (!contributeRule.allowed) {
      res.status(403).json({ error: contributeRule.reason, decision: contributeRule.decision });
      return;
    }

    const userAccount = await getUserAccount(req.userId);
    if (!userAccount) {
      res.status(404).json({ error: "Your active wallet not found" });
      return;
    }
    if (userAccount.balance < amount) {
      res.status(400).json({ error: "Insufficient funds" });
      return;
    }

    const poolAccount = await getGroupPoolAccount(groupId);
    if (!poolAccount) {
      res.status(404).json({ error: "Group pool account not found" });
      return;
    }
    const emergencyFundAccount = await getGroupEmergencyFundAccount(groupId);
    if (!emergencyFundAccount) {
      res.status(404).json({ error: "Group emergency fund account not found" });
      return;
    }

    const currentCycle = group.current_cycle ?? 1;

    const { data: cycleRow } = await supabase
      .from("group_cycles")
      .select("id, due_date, grace_ends_at")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .maybeSingle();

    const { data: cycleContribution } = await supabase
      .from("group_cycle_contributions")
      .select("id, status")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .eq("member_id", member.id)
      .maybeSingle();

    // Timing classification against the real schedule — replaces the old
    // hardcoded "always on time" behavior. A missing cycleRow (pre-existing
    // groups activated before this schedule existed) falls back to "on
    // time" rather than guessing — never invent a due date after the fact.
    const now = new Date();
    let contributionStatus: "paid_early" | "paid_on_time" | "paid_late" | "recovered" = "paid_on_time";
    let eventType: "contribution_paid_early" | "contribution_paid_on_time" | "contribution_paid_late" | "contribution_recovered" = "contribution_paid_on_time";

    if (cycleRow?.due_date) {
      const dueDate = new Date(cycleRow.due_date);
      const wasMissed = cycleContribution?.status === "missed";
      if (wasMissed) {
        contributionStatus = "recovered";
        eventType = "contribution_recovered";
      } else if (now < dueDate) {
        contributionStatus = "paid_early";
        eventType = "contribution_paid_early";
      } else if (now.toDateString() === dueDate.toDateString()) {
        contributionStatus = "paid_on_time";
        eventType = "contribution_paid_on_time";
      } else {
        contributionStatus = "paid_late";
        eventType = "contribution_paid_late";
      }
    }
    const isOnTimeOrEarly = contributionStatus === "paid_early" || contributionStatus === "paid_on_time";

    const transactionId = uuidv4();
    const reference = `CON-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    // Emergency Fund skim: 3% of every contribution, computed first so
    // poolAmount + efAmount always sums exactly to amount (no rounding drift
    // between what's debited and what's credited).
    const efAmount = Math.round(amount * EMERGENCY_FUND_CONTRIBUTION_RATE);
    const poolAmount = amount - efAmount;

    // 1. Create transaction record
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "contribution",
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: {
          group_id: groupId,
          group_name: group.name,
          member_id: member.id,
          user_account_id: userAccount.id,
          pool_account_id: poolAccount.id,
          emergency_fund_account_id: emergencyFundAccount.id,
          cycle: currentCycle,
          emergency_fund_amount: efAmount,
        },
      });
    } catch (err) {
      console.error("[groups/contribute] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      res.status(200).json({ success: true, transactionId: txInsert.transaction.transactionId, reference: txInsert.transaction.reference, message: "This contribution was already processed.", idempotentReplay: true });
      return;
    }

    // 2. Atomic split transfer: user wallet → group pool (97%) + emergency fund (3%)
    const result = await creditAccountsSplit({
      senderAccountId: userAccount.id,
      poolAccountId: poolAccount.id,
      emergencyFundAccountId: emergencyFundAccount.id,
      transactionId,
      totalAmount: amount,
      poolAmount,
      emergencyFundAmount: efAmount,
      description: `Contribution to ${group.name}`,
    });

    // 3. Mark success + update contribution tracking
    await Promise.all([
      supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
      supabase.from("group_members").update({
        total_contributions_made: (member.total_contributions_made ?? 0) + 1,
        total_amount_contributed: (member.total_amount_contributed ?? 0) + amount,
        last_contribution_at: new Date().toISOString(),
        // Bug fix (found during Rule Engine review): this streak was only
        // ever incremented, never reset on a miss — it never actually
        // measured a streak. Now resets whenever a payment isn't early/on-time.
        consecutive_on_time: isOnTimeOrEarly ? (member.consecutive_on_time ?? 0) + 1 : 0,
        consecutive_missed_cycles: 0,
        emergency_fund_contributed: (member.emergency_fund_contributed ?? 0) + efAmount,
      }).eq("id", member.id),
      cycleContribution
        ? supabase.from("group_cycle_contributions").update({
            status: contributionStatus, paid_at: now.toISOString(), transaction_id: transactionId, updated_at: now.toISOString(),
          }).eq("id", cycleContribution.id)
        : Promise.resolve(),
      // Bug fix (found this pass): the group-level counters groupHealth.ts's
      // scoring reads (total_contributions_made/missed) were never written
      // anywhere — performance score always fell back to the neutral 0.5
      // default. Now kept in sync alongside the member-level counter above.
      supabase.from("groups").update({
        total_contributions_made: (group.total_contributions_made ?? 0) + 1,
      }).eq("id", groupId),
    ]);

    // Streak badge — this group's cycle-based on-time streak crossing a new
    // multiple of 5. Same floor-crossing convention as metrics.ts's IG-10
    // (fires once per new floor, not every contribution after it).
    if (isOnTimeOrEarly) {
      const newStreak = (member.consecutive_on_time ?? 0) + 1;
      if (newStreak > 0 && newStreak % 5 === 0) {
        await awardMilestone({
          userId: req.userId,
          groupId,
          milestoneType: `contribution_streak_${newStreak}`,
          groupName: group.name,
          metadata: { streak: newStreak },
        });
      }
    }

    // 4. Emit events — the real timing classification (GS-04/05/06/08),
    // replacing the old hardcoded "always on time".
    const contribEvent = await emitEvent({
      eventType,
      aggregateId: groupId,
      aggregateType: "group",
      payload: {
        groupId, userId: req.userId, transactionId, amount,
        newPoolBalance: result.poolBalanceAfter,
        memberContributionsTotal: (member.total_contributions_made ?? 0) + 1,
      },
      amount,
      transactionId,
      initiatedBy: req.userId,
      destinationId: groupId,
      source: "groups",
    });

    await emitEvent({
      eventType: "emergency_fund_credited",
      aggregateId: groupId,
      aggregateType: "group",
      payload: { groupId, userId: req.userId, transactionId, amount: efAmount, newEmergencyFundBalance: result.emergencyFundBalanceAfter },
      amount: efAmount,
      transactionId,
      initiatedBy: req.userId,
      destinationId: groupId,
      source: "groups",
    });

    // contribution_consistency_rate: how many of the expected cycles this member has paid
    const totalPaidNow    = (member.total_contributions_made ?? 0) + 1;
    const consistencyRate = parseFloat(Math.min(1, totalPaidNow / Math.max(1, currentCycle)).toFixed(4));

    await Promise.all([
      recordOutcome({ transactionId, eventId: contribEvent.id, operationType: "contribution", product: "group_savings", status: "success", amount }),
      emitSignal({
        userId:    req.userId,
        eventId:   contribEvent.id,
        eventType: "contribution_completed",
        ruleId:    RULES.CONTRIBUTION_SUCCESS,
        signalCore:      "reliability",
        rawSignal:       1.0,
        signalDirection: "positive",
        intentClass:     "good_intent",
        productType:     "group_savings",
        groupId,
        transactionId,
        cycleCompletionStreak:       isOnTimeOrEarly ? (member.consecutive_on_time ?? 0) + 1 : 0,
        contributionConsistencyRate: consistencyRate,
        amountAdherenceRate:         1.0,   // exact amount enforced by this route
        preContributionBalanceCheck: true,  // balance >= amount verified before execution
      }),
    ]);

    // Recompute group health after every contribution — performance data changed
    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] contribute trigger failed:", (err as Error).message);
    });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      amount,
      groupName: group.name,
      contributionStatus,
      newWalletBalance: result.senderBalanceAfter,
      groupPoolBalance: result.poolBalanceAfter,
      message: "Contribution successful",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Contribution failed";
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /groups/payout ──────────────────────────────────────────────────────
// Only the group leader can trigger payouts.
// Payout amount = contributionAmount × current_member_count (the pot this cycle).
// Rate limit: max 1 payout trigger per 10 min per user (spec Layer D)
router.post("/payout", groupPayoutLimiter, blockDuringMaintenance, async (req, res) => {
  const { groupId, recipientUserId, idempotencyKey } = req.body;

  if (!groupId || !recipientUserId) {
    res.status(400).json({ error: "groupId and recipientUserId are required" });
    return;
  }

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      res.status(200).json({ success: true, transactionId: replay.transactionId, reference: replay.reference, message: "This payout was already processed.", idempotentReplay: true });
      return;
    }

    const { data: group, error: groupError } = await supabase
      .from("groups")
      .select("id, name, status, contribution_amount, current_member_count, total_payouts_completed, payout_order_type, current_cycle, total_cycles_planned")
      .eq("id", groupId)
      .single();

    if (groupError || !group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }
    if (group.status !== "active") {
      res.status(400).json({ error: "Group is not active" });
      return;
    }

    // Caller must be the group leader
    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role, status")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader" || callerMember.status !== "active") {
      res.status(403).json({ error: "Only the group leader can trigger payouts" });
      return;
    }

    // Validate recipient is active member who hasn't been paid yet this cycle
    const { data: recipientMember, error: recipientError } = await supabase
      .from("group_members")
      .select("id, status, payout_collected")
      .eq("group_id", groupId)
      .eq("user_id", recipientUserId)
      .single();

    if (recipientError || !recipientMember) {
      res.status(404).json({ error: "Recipient is not a member of this group" });
      return;
    }
    if (recipientMember.status !== "active") {
      res.status(400).json({ error: "Recipient membership is not active" });
      return;
    }
    if (recipientMember.payout_collected) {
      res.status(400).json({ error: "This member has already received their payout this cycle" });
      return;
    }

    const currentCycle = group.current_cycle ?? 1;

    const { data: cycleRow } = await supabase
      .from("group_cycles")
      .select("id, cycle_number, payout_recipient_user_id")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .maybeSingle();

    // For automatic-order groups, the recipient is decided by the Rule
    // Engine's ranking at activation (rankPayoutOrder), not chosen freely by
    // the leader each cycle. Manual-order groups are unchanged — leader
    // still picks anyone. A missing cycleRow (group activated before this
    // schedule existed) falls back to the old free-choice behavior rather
    // than blocking every payout for a pre-existing group.
    if (group.payout_order_type === "automatic" && cycleRow?.payout_recipient_user_id) {
      if (cycleRow.payout_recipient_user_id !== recipientUserId) {
        res.status(400).json({
          error: `It's not this member's turn yet. This group's automatic rotation has a different member assigned to cycle ${currentCycle}.`,
        });
        return;
      }
    }

    // Expected pool contribution per member nets out the 3% Emergency Fund
    // skim (see EMERGENCY_FUND_CONTRIBUTION_RATE) — matches exactly what
    // /contribute actually credits to the pool per member, so no drift
    // between "expected" and "actually collected".
    const netPerMemberContribution = group.contribution_amount - Math.round(group.contribution_amount * EMERGENCY_FUND_CONTRIBUTION_RATE);
    const payoutAmount = netPerMemberContribution * (group.current_member_count ?? 0);

    // AML risk-state check on the recipient — payout moves money into their
    // control, so the restriction (see RESTRICTED_ACTIONS in rules.ts) applies
    // to them, not the leader triggering the payout. CBN daily/balance limits
    // deliberately don't apply here — this is an internal pool→wallet move,
    // not new money entering the regulated system (see rules.ts Rule 4 comment).
    const payoutRule = await enforceRules(recipientUserId, "payout", { amount: payoutAmount, groupId });
    if (!payoutRule.allowed) {
      res.status(403).json({ error: payoutRule.reason, decision: payoutRule.decision });
      return;
    }

    const poolAccount = await getGroupPoolAccount(groupId);
    if (!poolAccount) {
      res.status(404).json({ error: "Group pool account not found" });
      return;
    }

    // Emergency Fund safety net: covers a shortfall caused by defaulting
    // members so the recipient still gets their full expected payout. Bounded
    // by the fund's actual balance — a partial top-up is still attempted even
    // if it can't close the whole gap, and the remaining shortfall (if any)
    // blocks the payout below exactly like before this feature existed.
    let emergencyFundToppedUp = 0;
    if (poolAccount.balance < payoutAmount) {
      const shortfall = payoutAmount - poolAccount.balance;
      const emergencyFundAccount = await getGroupEmergencyFundAccount(groupId);
      const efBalance = emergencyFundAccount?.balance ?? 0;

      if (emergencyFundAccount && efBalance > 0) {
        const topUpAmount = Math.min(shortfall, efBalance);
        const efTransactionId = uuidv4();
        await supabase.from("transactions").insert({
          id: efTransactionId,
          reference: `EFD-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
          transaction_type: "emergency_fund_disbursement",
          status: "success",
          total_amount: topUpAmount,
          currency: "NGN",
          initiated_by: req.userId,
          metadata: { group_id: groupId, group_name: group.name, cycle: currentCycle, reason: "payout_shortfall_cover" },
        });
        await transferBetweenAccounts({
          senderAccountId: emergencyFundAccount.id,
          recipientAccountId: poolAccount.id,
          transactionId: efTransactionId,
          amount: topUpAmount,
          description: `Emergency Fund cover for ${group.name}, cycle ${currentCycle}`,
        });
        emergencyFundToppedUp = topUpAmount;
        poolAccount.balance += topUpAmount;

        await emitEvent({
          eventType: "emergency_fund_disbursed",
          aggregateId: groupId,
          aggregateType: "group",
          payload: { groupId, groupName: group.name, cycle: currentCycle, amount: topUpAmount, fullyCovered: topUpAmount >= shortfall },
          amount: topUpAmount,
          transactionId: efTransactionId,
          initiatedBy: req.userId,
          destinationId: groupId,
          source: "groups",
        });
      }
    }

    if (poolAccount.balance < payoutAmount) {
      res.status(400).json({
        error: `Insufficient pool balance even after Emergency Fund cover. Pool has ₦${poolAccount.balance}, payout requires ₦${payoutAmount}.`,
      });
      return;
    }

    const recipientAccount = await getUserAccount(recipientUserId);
    if (!recipientAccount) {
      res.status(404).json({ error: "Recipient wallet not found" });
      return;
    }

    const transactionId = uuidv4();
    const reference = `PAY-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    // 1. Create transaction record
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "payout",
        status: "pending",
        total_amount: payoutAmount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: {
          group_id: groupId,
          group_name: group.name,
          recipient_user_id: recipientUserId,
          recipient_member_id: recipientMember.id,
          pool_account_id: poolAccount.id,
          recipient_account_id: recipientAccount.id,
        },
      });
    } catch {
      res.status(500).json({ error: "Failed to create payout transaction" });
      return;
    }
    if (txInsert.isReplay) {
      res.status(200).json({ success: true, transactionId: txInsert.transaction.transactionId, reference: txInsert.transaction.reference, message: "This payout was already processed.", idempotentReplay: true });
      return;
    }

    // 2. Emit payout requested (before execution — so even if transfer fails, the intent is recorded)
    await emitEvent({
      eventType: "payout_requested",
      aggregateId: groupId,
      aggregateType: "group",
      payload: { groupId, transactionId, recipientUserId, amount: payoutAmount },
      amount: payoutAmount,
      transactionId,
      initiatedBy: req.userId,
      destinationId: recipientUserId,
      source: "groups",
    });

    // 3. Atomic transfer: group pool → recipient wallet
    const result = await transferBetweenAccounts({
      senderAccountId: poolAccount.id,
      recipientAccountId: recipientAccount.id,
      transactionId,
      amount: payoutAmount,
      description: `Payout from ${group.name}`,
    });

    // 4. Mark success + update tracking
    await Promise.all([
      supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
      supabase.from("group_members").update({
        payout_collected: true,
        payout_collected_at: new Date().toISOString(),
        payout_amount: payoutAmount,
      }).eq("id", recipientMember.id),
      supabase.from("groups").update({
        total_payouts_completed: (group.total_payouts_completed ?? 0) + 1,
      }).eq("id", groupId),
      cycleRow
        ? supabase.from("group_cycles").update({ status: "completed", updated_at: new Date().toISOString() }).eq("id", cycleRow.id)
        : Promise.resolve(),
    ]);

    // Cycle advancement: this cycle's payout is done — either the group has
    // finished its full rotation, or the next cycle opens.
    const totalCyclesPlanned = group.total_cycles_planned ?? group.current_member_count ?? currentCycle;
    const nextCycle = currentCycle + 1;

    if (nextCycle > totalCyclesPlanned) {
      await supabase.from("groups").update({ status: "completed" }).eq("id", groupId);
      const { data: allMembersForCompletion } = await supabase
        .from("group_members").select("id, user_id, total_contributions_missed").eq("group_id", groupId).eq("status", "active");

      // Every member's own participation in this rotation is done —
      // group_members.status='completed' was a real enum value nothing ever
      // set (see member_status enum); this is its first real caller.
      await supabase.from("group_members").update({ status: "completed" }).eq("group_id", groupId).eq("status", "active");

      for (const m of allMembersForCompletion ?? []) {
        await emitEvent({
          eventType: "group_cycle_completed",
          aggregateId: m.user_id,
          aggregateType: "user",
          payload: { groupId, groupName: group.name, totalCycles: totalCyclesPlanned },
          initiatedBy: req.userId,
          source: "groups",
        });

        await awardMilestone({ userId: m.user_id, groupId, milestoneType: "group_completed", groupName: group.name });
        if ((m.total_contributions_missed ?? 0) === 0) {
          await awardMilestone({ userId: m.user_id, groupId, milestoneType: "perfect_record", groupName: group.name });
        }
      }
    } else {
      await supabase.from("groups").update({ current_cycle: nextCycle }).eq("id", groupId);
      await openCycle(groupId, nextCycle);
    }

    // GS-29: did every member actually pay this cycle (as opposed to the
    // Emergency Fund covering a gap)? Purely informational — doesn't affect
    // whether the payout above was allowed to happen.
    if (cycleRow) {
      const { data: unpaidRows } = await supabase
        .from("group_cycle_contributions")
        .select("id")
        .eq("group_id", groupId)
        .eq("cycle_number", currentCycle)
        .in("status", ["pending", "missed"]);
      if (!unpaidRows || unpaidRows.length === 0) {
        const { data: fundedMembers } = await supabase
          .from("group_members").select("user_id").eq("group_id", groupId).eq("status", "active");
        for (const m of fundedMembers ?? []) {
          await emitEvent({
            eventType: "group_fully_funded",
            aggregateId: m.user_id,
            aggregateType: "user",
            payload: { groupId, groupName: group.name, cycle: currentCycle },
            initiatedBy: req.userId,
            source: "groups",
          });
        }
      }
    }

    // 5. Emit payout completed
    const payoutEvent = await emitEvent({
      eventType: "payout_completed",
      aggregateId: groupId,
      aggregateType: "group",
      payload: {
        groupId, transactionId, recipientUserId, amount: payoutAmount,
        recipientNewBalance: result.recipientBalanceAfter,
        poolBalance: result.senderBalanceAfter,
      },
      amount: payoutAmount,
      transactionId,
      initiatedBy: req.userId,
      destinationId: recipientUserId,
      source: "groups",
    });

    await Promise.all([
      // A payout the Emergency Fund had to top up still succeeded, but not
      // via the pool's own full balance — real friction (a defaulting
      // member's shortfall) that the schema's recovery_type/friction_type
      // enums exist specifically to capture, per Operational Intelligence's
      // own extended-columns spec.
      recordOutcome({
        transactionId, eventId: payoutEvent.id, operationType: "payout", product: "group_savings",
        status: "success", amount: payoutAmount,
        happyPath: emergencyFundToppedUp === 0,
        frictionType: emergencyFundToppedUp > 0 ? "extended_recovery" : undefined,
        recoveryType: emergencyFundToppedUp > 0 ? "emergency_fund" : undefined,
        metadata: emergencyFundToppedUp > 0 ? { emergencyFundToppedUp } : undefined,
      }),
      emitSignal({
        userId: req.userId,
        eventId: payoutEvent.id,
        eventType: "payout_completed",
        ruleId: RULES.PAYOUT_COMPLETED,
        signalCore: "consistency",
        rawSignal: 0.5,
        signalDirection: "positive",
        intentClass: "good_intent",
        productType: "group_savings",
        groupId,
        transactionId,
      }),
    ]);

    // Recompute group health after payout — cycle completion data changed
    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] payout trigger failed:", (err as Error).message);
    });

    triggerLiquidityEvent({ eventType: "payout_disbursed", amount: payoutAmount, referenceId: transactionId, referenceType: "transaction" });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      amount: payoutAmount,
      recipientUserId,
      recipientNewBalance: result.recipientBalanceAfter,
      groupPoolBalance: result.senderBalanceAfter,
      emergencyFundToppedUp,
      message: "Payout completed successfully",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Payout failed";
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /groups/:groupId/request-early-payout ──────────────────────────────
// Wires the previously-dead early_payout RuleAction (rules.ts) — real gate,
// real caller, real mechanics for the first time. Kept deliberately simple:
// the requester swaps payout_position/payout_recipient_user_id with the
// current cycle's assigned recipient — no queue-jumping beyond a single
// swap. Manual-order groups don't have a meaningful "swap" (the leader
// already picks freely every cycle), so this is automatic-order only.
router.post("/:groupId/request-early-payout", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status, payout_order_type, current_cycle")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }
    if (group.status !== "active") {
      res.status(400).json({ error: "Group is not active" });
      return;
    }
    if (group.payout_order_type !== "automatic") {
      res.status(400).json({ error: "Early payout requests only apply to groups with automatic payout order" });
      return;
    }

    const { data: member } = await supabase
      .from("group_members")
      .select("id, status, payout_collected")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!member || member.status !== "active") {
      res.status(403).json({ error: "You are not an active member of this group" });
      return;
    }
    if (member.payout_collected) {
      res.status(400).json({ error: "You've already received your payout for this rotation" });
      return;
    }

    const earlyPayoutRule = await enforceRules(req.userId, "early_payout", { groupId });
    if (!earlyPayoutRule.allowed) {
      res.status(403).json({ error: earlyPayoutRule.reason, decision: earlyPayoutRule.decision });
      return;
    }

    const currentCycle = group.current_cycle ?? 1;

    const { data: currentCycleRow } = await supabase
      .from("group_cycles")
      .select("id, cycle_number, payout_recipient_user_id, payout_position")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .maybeSingle();

    if (!currentCycleRow) {
      res.status(404).json({ error: "This group doesn't have a generated payout schedule yet" });
      return;
    }
    if (currentCycleRow.payout_recipient_user_id === req.userId) {
      res.status(400).json({ error: "You're already scheduled to be paid this cycle" });
      return;
    }

    const { data: ownFutureCycleRow } = await supabase
      .from("group_cycles")
      .select("id, cycle_number, payout_position")
      .eq("group_id", groupId)
      .eq("payout_recipient_user_id", req.userId)
      .gt("cycle_number", currentCycle)
      .order("cycle_number", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!ownFutureCycleRow) {
      res.status(400).json({ error: "You don't have a future payout scheduled in this group to bring forward" });
      return;
    }

    const previousRecipientUserId = currentCycleRow.payout_recipient_user_id;
    const previousRecipientPosition = currentCycleRow.payout_position;

    await supabase.from("group_cycles").update({
      payout_recipient_user_id: req.userId,
      payout_position: ownFutureCycleRow.payout_position,
      updated_at: new Date().toISOString(),
    }).eq("id", currentCycleRow.id);

    await supabase.from("group_cycles").update({
      payout_recipient_user_id: previousRecipientUserId,
      payout_position: previousRecipientPosition,
      updated_at: new Date().toISOString(),
    }).eq("id", ownFutureCycleRow.id);

    res.json({
      success: true,
      groupId,
      cycle: currentCycle,
      swappedWithUserId: previousRecipientUserId,
      message: `Your payout has been moved to cycle ${currentCycle}. The member previously scheduled for this cycle now receives cycle ${ownFutureCycleRow.cycle_number} instead.`,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Early payout request failed" });
  }
});

// ─── POST /groups/:groupId/activate ──────────────────────────────────────────
// Leader activates the group, opening contributions. Moves status forming → active.
router.post("/:groupId/activate", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status, current_member_count, contribution_frequency, total_cycles_planned")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }
    if (group.status !== "forming") {
      res.status(400).json({ error: `Group is already ${group.status}` });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role, status")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can activate the group" });
      return;
    }
    if ((group.current_member_count ?? 0) < 2) {
      res.status(400).json({ error: "Need at least 2 members before activating" });
      return;
    }

    // Group composition check — health score + min Low Risk / max High Risk members
    const activateRule = await enforceRules(req.userId, "group_activate", { groupId });
    if (!activateRule.allowed) {
      res.status(403).json({ error: activateRule.reason, decision: activateRule.decision });
      return;
    }

    const activatedAtDate = new Date();
    const activatedAt = activatedAtDate.toISOString();
    await supabase
      .from("groups")
      .update({ status: "active", cycle_started_at: activatedAt, current_cycle: 1 })
      .eq("id", groupId);

    // Payout order — decided once, by the Rule Engine, from Trust + Group
    // Behavioral Intelligence + this group's own history (rankPayoutOrder).
    // Neither of those systems decides the order themselves — they only
    // provide the inputs rules.ts combines.
    const rankedOrder = await rankPayoutOrder(groupId);
    for (const entry of rankedOrder) {
      await supabase
        .from("group_members")
        .update({ payout_position: entry.position, position_assigned_at: activatedAt, position_assigned_by: null })
        .eq("id", entry.memberId);
    }

    const totalCyclesPlanned = group.total_cycles_planned ?? group.current_member_count ?? rankedOrder.length;
    await generateCycleSchedule({
      groupId,
      cycleStartedAt: activatedAtDate,
      frequency: group.contribution_frequency,
      totalCyclesPlanned,
      rankedOrder,
    });
    await openCycle(groupId, 1);

    // GS-03 goes to every active member, not just whoever triggered activation —
    // one event per member keeps the existing one-event-one-user mapping
    // contract intact rather than changing generateNotification()'s shape.
    const { data: activeMembers } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", groupId)
      .eq("status", "active");

    for (const member of activeMembers ?? []) {
      await emitEvent({
        eventType: "group_activated",
        aggregateId: member.user_id,
        aggregateType: "user",
        payload: { groupId, groupName: group.name, activatedAt },
        initiatedBy: req.userId,
        source: "groups",
      });
    }

    // Baseline health score at activation
    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] activate trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId, status: "active", message: `${group.name} is now active — contributions open` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Activation failed" });
  }
});

// ─── POST /groups/:groupId/leave ─────────────────────────────────────────────
// Only allowed before the cycle starts — see docs/GROUP_MANAGEMENT_MODEL.md §1.
router.post("/:groupId/leave", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status, current_member_count")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: member } = await supabase
      .from("group_members")
      .select("id, role, status")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!member || member.status !== "active") {
      res.status(403).json({ error: "You are not an active member of this group" });
      return;
    }
    if (member.role === "leader") {
      res.status(400).json({ error: "Transfer leadership to another member before leaving the group" });
      return;
    }
    if (group.status !== "forming") {
      res.status(400).json({
        error: "You can only leave a group before its cycle starts. Once contributions begin, leaving isn't available — reach out to your group leader.",
      });
      return;
    }

    const leftAt = new Date().toISOString();
    await supabase
      .from("group_members")
      .update({ status: "left", left_at: leftAt })
      .eq("id", member.id);

    await supabase
      .from("groups")
      .update({ current_member_count: Math.max((group.current_member_count ?? 1) - 1, 0) })
      .eq("id", groupId);

    // GS-15 goes to every remaining active member
    const { data: remainingMembers } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", groupId)
      .eq("status", "active");

    for (const m of remainingMembers ?? []) {
      await emitEvent({
        eventType: "group_left",
        aggregateId: m.user_id,
        aggregateType: "user",
        payload: { groupId, groupName: group.name },
        initiatedBy: req.userId,
        source: "groups",
      });
    }

    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] leave trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId, message: "You have left the group" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to leave group" });
  }
});

// ─── POST /groups/:groupId/dissolve ──────────────────────────────────────────
// Leader-only, only allowed before the cycle starts — see
// docs/GROUP_MANAGEMENT_MODEL.md §6. Dissolving an active group with real
// money and members mid-rotation is deliberately NOT a self-service action.
router.post("/:groupId/dissolve", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can dissolve the group" });
      return;
    }
    if (group.status !== "forming") {
      res.status(400).json({
        error: "This group has active contributions and can't be dissolved from the app. Contact CHiUBA support to close it down safely.",
      });
      return;
    }

    await supabase
      .from("groups")
      .update({ status: "dissolved" })
      .eq("id", groupId);

    const { data: members } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", groupId)
      .eq("status", "active");

    for (const m of members ?? []) {
      await emitEvent({
        eventType: "group_dissolved",
        aggregateId: m.user_id,
        aggregateType: "user",
        payload: { groupId, groupName: group.name },
        initiatedBy: req.userId,
        source: "groups",
      });
    }

    res.json({ success: true, groupId, status: "dissolved", message: `${group.name} has been dissolved` });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to dissolve group" });
  }
});

// ─── PATCH /groups/:groupId ───────────────────────────────────────────────────
// Leader-only. Financial terms (contribution amount, frequency, member cap,
// payout order) are only editable before the cycle starts — see
// docs/GROUP_MANAGEMENT_MODEL.md §4. Cosmetic fields (name, location) are
// always editable.
router.patch("/:groupId", async (req, res) => {
  const { groupId } = req.params;
  const body = req.body ?? {};

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can edit group settings" });
      return;
    }

    const cosmeticFields = ["name", "location"] as const;
    const financialFields = [
      "contribution_amount", "contribution_frequency", "max_members", "start_date", "payout_order_type",
    ] as const;

    if (group.status !== "forming") {
      const attemptedFinancialEdit = financialFields.some(f => body[f] !== undefined);
      if (attemptedFinancialEdit) {
        res.status(400).json({
          error: "Contribution amount, frequency, member cap, and payout order are locked once the group is active. Only the name and location can be updated now.",
        });
        return;
      }
    }

    if (body.contribution_frequency !== undefined && !["daily", "weekly", "biweekly", "monthly"].includes(body.contribution_frequency)) {
      res.status(400).json({ error: "frequency must be daily, weekly, biweekly, or monthly" });
      return;
    }
    if (body.max_members !== undefined && (body.max_members < 5 || body.max_members > 20)) {
      res.status(400).json({ error: "maxMembers must be between 5 and 20" });
      return;
    }
    if (body.contribution_amount !== undefined && (typeof body.contribution_amount !== "number" || body.contribution_amount < 100)) {
      res.status(400).json({ error: "Minimum contribution amount is ₦100" });
      return;
    }

    const updates: Record<string, unknown> = {};
    for (const field of [...cosmeticFields, ...financialFields]) {
      if (body[field] !== undefined) updates[field] = body[field];
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: "No valid fields to update" });
      return;
    }
    updates.updated_at = new Date().toISOString();

    const { error: updateError } = await supabase
      .from("groups")
      .update(updates)
      .eq("id", groupId);

    if (updateError) {
      res.status(500).json({ error: `Failed to update group: ${updateError.message}` });
      return;
    }

    res.json({ success: true, groupId, updated: Object.keys(updates), message: "Group settings updated" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update group" });
  }
});

// ─── POST /groups/:groupId/invite ────────────────────────────────────────────
// Leader-only, Phase 1 — see docs/GROUP_MANAGEMENT_MODEL.md §3. Creates a
// "invited" member row; the invitee accepts/declines via the routes below.
router.post("/:groupId/invite", async (req, res) => {
  const { groupId } = req.params;
  const { phoneNumber } = req.body;

  if (!phoneNumber) {
    res.status(400).json({ error: "phoneNumber is required" });
    return;
  }

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status, current_member_count, max_members")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can invite members" });
      return;
    }
    if (group.status !== "forming" && group.status !== "active") {
      res.status(400).json({ error: "This group is not accepting new members" });
      return;
    }
    if ((group.current_member_count ?? 0) >= group.max_members) {
      res.status(400).json({ error: "Group is full" });
      return;
    }

    const { data: invitee } = await supabase
      .from("profiles")
      .select("user_id")
      .eq("phone_number", phoneNumber)
      .single();

    if (!invitee) {
      res.status(404).json({ error: "No CHiUBA user found with that phone number" });
      return;
    }

    const { data: existingMember } = await supabase
      .from("group_members")
      .select("id, status")
      .eq("group_id", groupId)
      .eq("user_id", invitee.user_id)
      .single();

    if (existingMember && existingMember.status !== "left" && existingMember.status !== "removed") {
      res.status(400).json({ error: "This person is already invited to or a member of this group" });
      return;
    }

    const memberId = uuidv4();
    const { error: inviteError } = await supabase.from("group_members").insert({
      id: memberId,
      group_id: groupId,
      user_id: invitee.user_id,
      role: "member",
      status: "invited",
    });

    if (inviteError) {
      res.status(500).json({ error: `Failed to invite member: ${inviteError.message}` });
      return;
    }

    await emitEvent({
      eventType: "member_invited",
      aggregateId: invitee.user_id,
      aggregateType: "user",
      payload: { groupId, groupName: group.name, invitedBy: req.userId },
      initiatedBy: req.userId,
      source: "groups",
    });

    res.status(201).json({ success: true, groupId, memberId, message: "Invitation sent" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to invite member" });
  }
});

// ─── POST /groups/:groupId/invite-link/regenerate ────────────────────────────
// Leader-only. Invalidates the old shareable link — plain overwrite, no
// separate revocation table needed since /groups/join looks up the current
// invite_code column directly.
router.post("/:groupId/invite-link/regenerate", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can regenerate the invite link" });
      return;
    }

    const inviteCode = await generateInviteCode();

    const { error } = await supabase.from("groups").update({ invite_code: inviteCode }).eq("id", groupId);
    if (error) {
      res.status(500).json({ error: `Failed to regenerate invite link: ${error.message}` });
      return;
    }

    res.json({ success: true, inviteCode });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to regenerate invite link" });
  }
});

// ─── GET /groups/invite/:code/preview ─────────────────────────────────────────
// Any authenticated user — this is what a tapped invite link resolves to before
// joining. Deliberately minimal (not the full GET /:groupId payload, which
// 403s non-members and exposes financials).
router.get("/invite/:code/preview", async (req, res) => {
  const { code } = req.params;

  try {
    const { data: group, error } = await supabase
      .from("groups")
      .select("id, name, status, current_member_count, max_members")
      .eq("invite_code", code)
      .single();

    if (error || !group) {
      res.status(404).json({ error: "Invalid invitation link" });
      return;
    }
    if (group.status !== "forming" && group.status !== "active") {
      res.status(410).json({ error: "This invitation has expired" });
      return;
    }

    const { data: leaderMember } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", group.id)
      .eq("role", "leader")
      .eq("status", "active")
      .maybeSingle();

    let leaderName = "CHiUBA group leader";
    if (leaderMember) {
      const { data: leaderProfile } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("user_id", leaderMember.user_id)
        .maybeSingle();
      leaderName = leaderProfile?.full_name ?? leaderName;
    }

    res.json({
      success: true,
      groupName: group.name,
      leaderName,
      memberCount: group.current_member_count ?? 0,
      maxMembers: group.max_members,
      status: group.status,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch invitation" });
  }
});

// ─── GET /groups/invites/mine ─────────────────────────────────────────────────
// Lists the current user's pending ("invited") invitations across all groups.
router.get("/invites/mine", async (req, res) => {
  try {
    const { data: invites, error } = await supabase
      .from("group_members")
      .select("id, group_id")
      .eq("user_id", req.userId)
      .eq("status", "invited");

    if (error) {
      res.status(500).json({ error: `Failed to fetch invitations: ${error.message}` });
      return;
    }
    if (!invites || invites.length === 0) {
      res.json({ success: true, invites: [] });
      return;
    }

    const groupIds = invites.map(i => i.group_id);
    const { data: groupsData } = await supabase
      .from("groups")
      .select("id, name, location, contribution_amount, contribution_frequency, created_by")
      .in("id", groupIds);

    const groupsById = new Map((groupsData ?? []).map(g => [g.id, g]));

    const leaderIds = [...new Set((groupsData ?? []).map(g => g.created_by))];
    const { data: leaderProfiles } = await supabase
      .from("profiles")
      .select("user_id, full_name")
      .in("user_id", leaderIds);
    const leaderNameById = new Map((leaderProfiles ?? []).map(p => [p.user_id, p.full_name]));

    res.json({
      success: true,
      invites: invites.map(invite => {
        const group = groupsById.get(invite.group_id);
        return {
          id: invite.id,
          groupId: invite.group_id,
          groupName: group?.name ?? "A CHiUBA group",
          location: group?.location ?? "",
          contributionAmount: group?.contribution_amount ?? 0,
          frequency: group?.contribution_frequency ?? "",
          invitedByName: (group ? leaderNameById.get(group.created_by) : null) ?? "The group leader",
        };
      }),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch invitations" });
  }
});

// ─── POST /groups/invites/:memberId/accept ───────────────────────────────────
router.post("/invites/:memberId/accept", async (req, res) => {
  const { memberId } = req.params;

  try {
    const { data: member } = await supabase
      .from("group_members")
      .select("id, group_id, user_id, status")
      .eq("id", memberId)
      .single();

    if (!member || member.user_id !== req.userId) {
      res.status(404).json({ error: "Invitation not found" });
      return;
    }
    if (member.status !== "invited") {
      res.status(400).json({ error: "This invitation is no longer pending" });
      return;
    }

    const { data: group } = await supabase
      .from("groups")
      .select("id, name, current_member_count")
      .eq("id", member.group_id)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const joinedAt = new Date().toISOString();
    await supabase
      .from("group_members")
      .update({ status: "active", joined_at: joinedAt })
      .eq("id", memberId);

    await supabase
      .from("groups")
      .update({ current_member_count: (group.current_member_count ?? 0) + 1 })
      .eq("id", group.id);

    await emitEvent({
      eventType: "group_joined",
      aggregateId: group.id,
      aggregateType: "group",
      payload: { groupId: group.id, userId: req.userId, memberId, groupName: group.name },
      initiatedBy: req.userId,
      source: "groups",
    });

    triggerGroupHealth(group.id).catch(err => {
      console.error("[GROUP_HEALTH] invite-accept trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId: group.id, groupName: group.name, message: "Joined group successfully" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to accept invitation" });
  }
});

// ─── POST /groups/invites/:memberId/decline ──────────────────────────────────
router.post("/invites/:memberId/decline", async (req, res) => {
  const { memberId } = req.params;

  try {
    const { data: member } = await supabase
      .from("group_members")
      .select("id, user_id, status")
      .eq("id", memberId)
      .single();

    if (!member || member.user_id !== req.userId) {
      res.status(404).json({ error: "Invitation not found" });
      return;
    }
    if (member.status !== "invited") {
      res.status(400).json({ error: "This invitation is no longer pending" });
      return;
    }

    await supabase.from("group_members").delete().eq("id", memberId);

    res.json({ success: true, message: "Invitation declined" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to decline invitation" });
  }
});

// ─── POST /groups/:groupId/transfer-leadership ───────────────────────────────
// Immediate, no accept/decline step — see docs/GROUP_MANAGEMENT_MODEL.md §5.
router.post("/:groupId/transfer-leadership", async (req, res) => {
  const { groupId } = req.params;
  const { newLeaderUserId } = req.body;

  if (!newLeaderUserId) {
    res.status(400).json({ error: "newLeaderUserId is required" });
    return;
  }

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("id, role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the current leader can transfer leadership" });
      return;
    }
    if (newLeaderUserId === req.userId) {
      res.status(400).json({ error: "You are already the leader" });
      return;
    }

    const { data: targetMember } = await supabase
      .from("group_members")
      .select("id, status")
      .eq("group_id", groupId)
      .eq("user_id", newLeaderUserId)
      .single();

    if (!targetMember || targetMember.status !== "active") {
      res.status(400).json({ error: "The new leader must be an active member of this group" });
      return;
    }

    await supabase.from("group_members").update({ role: "member" }).eq("id", callerMember.id);
    await supabase.from("group_members").update({ role: "leader" }).eq("id", targetMember.id);

    const { data: allMembers } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", groupId)
      .eq("status", "active");

    for (const m of allMembers ?? []) {
      await emitEvent({
        eventType: "group_leadership_changed",
        aggregateId: m.user_id,
        aggregateType: "user",
        payload: { groupId, groupName: group.name, newLeaderUserId },
        initiatedBy: req.userId,
        source: "groups",
      });
    }

    res.json({ success: true, groupId, newLeaderUserId, message: "Leadership transferred" });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to transfer leadership" });
  }
});

// ─── GET /groups/mine ─────────────────────────────────────────────────────────
// The caller's own active/forming group memberships — resolves "which group
// am I in" for the frontend instead of a hardcoded groupId. Registered
// before GET /:groupId for the same param-route-ordering reason as /discover.
router.get("/mine", async (req, res) => {
  try {
    const { data: memberships, error } = await supabase
      .from("group_members")
      .select("group_id, role, status")
      .eq("user_id", req.userId)
      .in("status", ["active", "defaulted"]);

    if (error) {
      res.status(500).json({ error: `Failed to fetch your groups: ${error.message}` });
      return;
    }
    if (!memberships || memberships.length === 0) {
      res.json({ success: true, groups: [] });
      return;
    }

    const groupIds = memberships.map(m => m.group_id);
    const { data: groupsData } = await supabase
      .from("groups")
      .select("id, name, status, contribution_amount, contribution_frequency, current_cycle, total_cycles_planned, current_member_count, max_members, group_health_score")
      .in("id", groupIds);

    const groupsById = new Map((groupsData ?? []).map(g => [g.id, g]));

    res.json({
      success: true,
      groups: memberships.map(m => {
        const g = groupsById.get(m.group_id);
        return {
          groupId: m.group_id,
          role: m.role,
          membershipStatus: m.status,
          name: g?.name ?? "CHiUBA group",
          status: g?.status ?? "unknown",
          contributionAmount: g?.contribution_amount ?? 0,
          frequency: g?.contribution_frequency ?? "",
          currentCycle: g?.current_cycle ?? 0,
          totalCyclesPlanned: g?.total_cycles_planned ?? 0,
          currentMemberCount: g?.current_member_count ?? 0,
          maxMembers: g?.max_members ?? 0,
          healthScore: g?.group_health_score ?? 0,
        };
      }),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch your groups" });
  }
});

// ─── GET /groups/discover ─────────────────────────────────────────────────────
// Public groups a user can browse and join, without needing an invite.
// Registered before GET /:groupId (a param route) so "/discover" isn't
// swallowed by it. No fabricated rating/review numbers — real signals only:
// group_health_score/band is the trust signal, already rigorously computed
// by groupHealth.ts, not a synthetic star rating.
router.get("/discover", async (req, res) => {
  const { location, frequency, minContribution, maxContribution, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;

  const page = Math.max(1, parseInt(rawPage ?? "1") || 1);
  const limit = Math.min(50, Math.max(1, parseInt(rawLimit ?? "20") || 20));
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("groups")
      .select("id, name, location, contribution_amount, contribution_frequency, max_members, current_member_count, start_date, payout_order_type, group_health_score, status", { count: "exact" })
      .eq("visibility", "public")
      .in("status", ["forming", "active"]);

    if (location) query = query.ilike("location", `%${location}%`);
    if (frequency) query = query.eq("contribution_frequency", frequency);
    if (minContribution) query = query.gte("contribution_amount", parseInt(minContribution));
    if (maxContribution) query = query.lte("contribution_amount", parseInt(maxContribution));

    const { data: groupsData, count, error } = await query
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      res.status(500).json({ error: `Failed to fetch groups: ${error.message}` });
      return;
    }

    const joinable = (groupsData ?? []).filter(g => (g.current_member_count ?? 0) < g.max_members);

    res.json({
      success: true,
      groups: joinable.map(g => ({
        id: g.id,
        name: g.name,
        location: g.location ?? "",
        contributionAmount: g.contribution_amount,
        frequency: g.contribution_frequency,
        maxMembers: g.max_members,
        currentMemberCount: g.current_member_count ?? 0,
        spotsRemaining: g.max_members - (g.current_member_count ?? 0),
        payoutOrderType: g.payout_order_type,
        healthScore: g.group_health_score ?? 0,
        status: g.status,
        startDate: g.start_date,
      })),
      pagination: { page, limit, total: count ?? 0, totalPages: Math.ceil((count ?? 0) / limit) },
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch groups" });
  }
});

// ─── GET /groups/:groupId/public-preview ─────────────────────────────────────
// Safe detail view for a group a user found via /discover but isn't a member
// of yet — deliberately minimal (no pool balance, no per-member financial
// amounts), same "don't expose financials to non-members" principle as
// GET /invite/:code/preview. No fabricated ratings — group_health_score is
// the real trust signal.
router.get("/:groupId/public-preview", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group, error } = await supabase
      .from("groups")
      .select("id, name, location, contribution_amount, contribution_frequency, max_members, current_member_count, start_date, total_cycles_planned, payout_order_type, group_health_score, visibility, status, invite_code")
      .eq("id", groupId)
      .single();

    if (error || !group || group.visibility !== "public") {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: members } = await supabase
      .from("group_members")
      .select("user_id, role, total_contributions_made")
      .eq("group_id", groupId)
      .eq("status", "active")
      .limit(6);

    const memberIds = (members ?? []).map(m => m.user_id);
    const { data: profiles } = await supabase
      .from("profiles")
      .select("user_id, full_name")
      .in("user_id", memberIds.length > 0 ? memberIds : ["00000000-0000-0000-0000-000000000000"]);
    const nameByUserId = new Map((profiles ?? []).map(p => [p.user_id, p.full_name]));

    res.json({
      success: true,
      group: {
        id: group.id,
        name: group.name,
        location: group.location ?? "",
        contributionAmount: group.contribution_amount,
        frequency: group.contribution_frequency,
        maxMembers: group.max_members,
        currentMemberCount: group.current_member_count ?? 0,
        spotsRemaining: group.max_members - (group.current_member_count ?? 0),
        startDate: group.start_date,
        totalCyclesPlanned: group.total_cycles_planned,
        payoutOrderType: group.payout_order_type,
        healthScore: group.group_health_score ?? 0,
        status: group.status,
        // Safe to expose — visibility='public' already means anyone can see
        // and join this group; there's no separate join-request/approval
        // step for public groups yet (that's Phase 2, docs/PHASE_TWO_IMPLEMENTATION.md,
        // not built). Reuses the existing /groups/join endpoint unchanged.
        inviteCode: group.invite_code,
      },
      members: (members ?? []).map(m => ({
        userId: m.user_id,
        role: m.role,
        fullName: nameByUserId.get(m.user_id) ?? "CHiUBA member",
        contributionsMade: m.total_contributions_made ?? 0,
      })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch group preview" });
  }
});

// ─── GET /groups/:groupId/schedule ────────────────────────────────────────────
// Full calendar/payout-schedule view — powers both the payout-schedule list
// and a calendar UI. Member-only, same gate as GET /:groupId.
router.get("/:groupId/schedule", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: callerMember } = await supabase
      .from("group_members")
      .select("id")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .neq("status", "left")
      .maybeSingle();

    if (!callerMember) {
      res.status(403).json({ error: "You are not a member of this group" });
      return;
    }

    const { data: cycles, error } = await supabase
      .from("group_cycles")
      .select("cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status")
      .eq("group_id", groupId)
      .order("cycle_number", { ascending: true });

    if (error) {
      res.status(500).json({ error: `Failed to fetch schedule: ${error.message}` });
      return;
    }

    const recipientIds = [...new Set((cycles ?? []).map(c => c.payout_recipient_user_id).filter(Boolean))] as string[];
    const { data: profiles } = await supabase
      .from("profiles")
      .select("user_id, full_name")
      .in("user_id", recipientIds.length > 0 ? recipientIds : ["00000000-0000-0000-0000-000000000000"]);
    const nameByUserId = new Map((profiles ?? []).map(p => [p.user_id, p.full_name]));

    res.json({
      success: true,
      groupId,
      schedule: (cycles ?? []).map(c => ({
        cycle: c.cycle_number,
        dueDate: c.due_date,
        graceEndsAt: c.grace_ends_at,
        payoutRecipientUserId: c.payout_recipient_user_id,
        payoutRecipientName: c.payout_recipient_user_id ? (nameByUserId.get(c.payout_recipient_user_id) ?? "CHiUBA member") : null,
        payoutPosition: c.payout_position,
        status: c.status,
        isCurrentUser: c.payout_recipient_user_id === req.userId,
      })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch schedule" });
  }
});

// ─── GET /groups/:groupId/follow-ups ──────────────────────────────────────────
// Leader-only. The real "who needs my attention" queue — members with
// consecutive_missed_cycles > 0 (Phase 5's missed-contribution detection),
// replacing the mock ACTION_QUEUE. daysOverdue is computed from the current
// cycle's due_date so it stays accurate without a separate counter.
router.get("/:groupId/follow-ups", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, current_cycle")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can view Follow-Ups" });
      return;
    }

    const { data: cycleRow } = await supabase
      .from("group_cycles")
      .select("due_date")
      .eq("group_id", groupId)
      .eq("cycle_number", group.current_cycle ?? 1)
      .maybeSingle();

    const { data: overdueMembers } = await supabase
      .from("group_members")
      .select("id, user_id, consecutive_missed_cycles")
      .eq("group_id", groupId)
      .eq("status", "active")
      .gt("consecutive_missed_cycles", 0);

    const userIds = (overdueMembers ?? []).map(m => m.user_id);
    const { data: profiles } = await supabase
      .from("profiles")
      .select("user_id, full_name, phone_number")
      .in("user_id", userIds.length > 0 ? userIds : ["00000000-0000-0000-0000-000000000000"]);
    const profileByUserId = new Map((profiles ?? []).map(p => [p.user_id, p]));

    const daysOverdue = cycleRow?.due_date
      ? Math.max(0, Math.floor((Date.now() - new Date(cycleRow.due_date).getTime()) / 86400000))
      : 0;

    res.json({
      success: true,
      groupName: group.name,
      queue: (overdueMembers ?? []).map(m => {
        const profile = profileByUserId.get(m.user_id);
        return {
          memberId: m.id,
          userId: m.user_id,
          name: profile?.full_name ?? "CHiUBA member",
          phoneNumber: profile?.phone_number ?? null,
          consecutiveMissed: m.consecutive_missed_cycles,
          daysOverdue,
        };
      }),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch follow-ups" });
  }
});

// ─── GET /groups/:groupId/members/:memberId/history ──────────────────────────
// Cycle-by-cycle contribution history for one member — powers the Follow-Ups
// history modal. Leader-only (same audience as the queue above).
router.get("/:groupId/members/:memberId/history", async (req, res) => {
  const { groupId, memberId } = req.params;

  try {
    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can view member history" });
      return;
    }

    const { data: member } = await supabase
      .from("group_members")
      .select("total_contributions_made, total_contributions_missed, consecutive_on_time")
      .eq("id", memberId)
      .eq("group_id", groupId)
      .single();

    if (!member) {
      res.status(404).json({ error: "Member not found in this group" });
      return;
    }

    const { data: history } = await supabase
      .from("group_cycle_contributions")
      .select("cycle_number, status, paid_at")
      .eq("group_id", groupId)
      .eq("member_id", memberId)
      .order("cycle_number", { ascending: true });

    const { data: cycles } = await supabase
      .from("group_cycles")
      .select("cycle_number, due_date")
      .eq("group_id", groupId);
    const dueDateByCycle = new Map((cycles ?? []).map(c => [c.cycle_number, c.due_date]));

    res.json({
      success: true,
      totalContributions: member.total_contributions_made ?? 0,
      missedCount: member.total_contributions_missed ?? 0,
      consecutiveOnTime: member.consecutive_on_time ?? 0,
      history: (history ?? []).map(h => ({
        cycle: h.cycle_number,
        status: h.status,
        date: h.paid_at ?? dueDateByCycle.get(h.cycle_number) ?? null,
      })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch member history" });
  }
});

// ─── GET /groups/:groupId/emergency-fund ─────────────────────────────────────
// Real fund balance + real ledger history — replaces the "auto-growing pool
// with cycle bonuses" mock concept. This fund exists to cover payout
// shortfalls caused by defaulting members (3% of every contribution funds
// it automatically); there is no member-facing request/bonus mechanism.
router.get("/:groupId/emergency-fund", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: callerMember } = await supabase
      .from("group_members")
      .select("id")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .neq("status", "left")
      .maybeSingle();

    if (!callerMember) {
      res.status(403).json({ error: "You are not a member of this group" });
      return;
    }

    const efAccount = await getGroupEmergencyFundAccount(groupId);
    if (!efAccount) {
      res.status(404).json({ error: "Emergency fund account not found for this group" });
      return;
    }

    const { data: entries } = await supabase
      .from("ledger_entries")
      .select("entry_type, amount, description, created_at")
      .eq("account_id", efAccount.id)
      .order("created_at", { ascending: false })
      .limit(50);

    const credits = (entries ?? []).filter(e => e.entry_type === "credit");
    const debits = (entries ?? []).filter(e => e.entry_type === "debit");

    res.json({
      success: true,
      groupId,
      balance: efAccount.balance,
      totalContributed: credits.reduce((sum, e) => sum + e.amount, 0),
      totalDisbursed: debits.reduce((sum, e) => sum + e.amount, 0),
      contributions: credits.map(e => ({ amount: e.amount, description: e.description, createdAt: e.created_at })),
      disbursements: debits.map(e => ({ amount: e.amount, description: e.description, createdAt: e.created_at })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch emergency fund" });
  }
});

// ─── GET /groups/:groupId ─────────────────────────────────────────────────────
router.get("/:groupId", async (req, res) => {
  const { groupId } = req.params;

  try {
    // Requester must be a member to see the group
    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role, status")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember) {
      res.status(403).json({ error: "You are not a member of this group" });
      return;
    }

    const { data: group, error } = await supabase
      .from("groups")
      .select("*")
      .eq("id", groupId)
      .single();

    if (error || !group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: members } = await supabase
      .from("group_members")
      .select("user_id, role, status, payout_position, total_contributions_made, total_amount_contributed, payout_collected, joined_at")
      .eq("group_id", groupId)
      .neq("status", "left");

    const memberUserIds = (members ?? []).map(m => m.user_id);
    const { data: memberProfiles } = await supabase
      .from("profiles")
      .select("user_id, full_name")
      .in("user_id", memberUserIds.length > 0 ? memberUserIds : ["00000000-0000-0000-0000-000000000000"]);
    const nameByUserId = new Map((memberProfiles ?? []).map(p => [p.user_id, p.full_name]));

    const poolAccount = await getGroupPoolAccount(groupId);

    res.json({
      success: true,
      group: {
        ...group,
        poolBalance: poolAccount?.balance ?? 0,
      },
      members: (members ?? []).map(m => ({ ...m, fullName: nameByUserId.get(m.user_id) ?? "CHiUBA member" })),
      yourRole: callerMember.role,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch group" });
  }
});

export default router;
