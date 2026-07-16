import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { transferBetweenAccounts } from "../lib/ledger";
import { recordOutcome } from "../lib/outcomes";
import { emitSignal, RULES } from "../lib/signals";
import { triggerGroupHealth } from "../lib/groupHealth";
import { enforceRules } from "../lib/rules";
import { triggerLiquidityEvent } from "../lib/treasury";
import { authMiddleware } from "../middleware/auth";
import { groupPayoutLimiter } from "../middleware/rateLimiter";
import { generateUniqueCode } from "../lib/codes";
import { findIdempotentReplay, insertIdempotentTransaction } from "../lib/idempotency";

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

// ─── POST /groups/create ──────────────────────────────────────────────────────
// Creates group + pool account + leader membership atomically via Postgres RPC
router.post("/create", async (req, res) => {
  const { name, contributionAmount, frequency, maxMembers, startDate, visibility } = req.body;

  if (!name || !contributionAmount || !frequency || !maxMembers || !startDate) {
    res.status(400).json({ error: "name, contributionAmount, frequency, maxMembers, startDate are required" });
    return;
  }
  if (!["weekly", "biweekly", "monthly"].includes(frequency)) {
    res.status(400).json({ error: "frequency must be weekly, biweekly, or monthly" });
    return;
  }
  if (maxMembers < 2 || maxMembers > 100) {
    res.status(400).json({ error: "maxMembers must be between 2 and 100" });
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
    const joinRule = await enforceRules(req.userId, "group_join", { amount: group.contribution_amount });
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
router.post("/contribute", async (req, res) => {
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
      .select("id, name, status, contribution_amount, current_cycle, current_member_count")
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
      .select("id, status, total_contributions_made, total_amount_contributed, consecutive_on_time")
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

    const transactionId = uuidv4();
    const reference = `CON-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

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
          cycle: group.current_cycle,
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

    // 2. Atomic transfer: user wallet → group pool
    const result = await transferBetweenAccounts({
      senderAccountId: userAccount.id,
      recipientAccountId: poolAccount.id,
      transactionId,
      amount,
      description: `Contribution to ${group.name}`,
    });

    // 3. Mark success + update contribution tracking
    await Promise.all([
      supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
      supabase.from("group_members").update({
        total_contributions_made: (member.total_contributions_made ?? 0) + 1,
        total_amount_contributed: (member.total_amount_contributed ?? 0) + amount,
        last_contribution_at: new Date().toISOString(),
        consecutive_on_time: (member.consecutive_on_time ?? 0) + 1,
      }).eq("id", member.id),
    ]);

    // 4. Emit event
    const contribEvent = await emitEvent({
      eventType: "contribution_paid_on_time",
      aggregateId: groupId,
      aggregateType: "group",
      payload: {
        groupId, userId: req.userId, transactionId, amount,
        newPoolBalance: result.recipientBalanceAfter,
        memberContributionsTotal: (member.total_contributions_made ?? 0) + 1,
      },
      amount,
      transactionId,
      initiatedBy: req.userId,
      destinationId: groupId,
      source: "groups",
    });

    // contribution_consistency_rate: how many of the expected cycles this member has paid
    const currentCycle    = group.current_cycle ?? 1;
    const totalPaidNow    = (member.total_contributions_made ?? 0) + 1;
    const consistencyRate = parseFloat(Math.min(1, totalPaidNow / Math.max(1, currentCycle)).toFixed(4));

    await Promise.all([
      recordOutcome({ transactionId, operationType: "contribution", product: "group_savings", status: "success", amount }),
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
        cycleCompletionStreak:       (member.consecutive_on_time ?? 0) + 1,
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
      newWalletBalance: result.senderBalanceAfter,
      groupPoolBalance: result.recipientBalanceAfter,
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
router.post("/payout", groupPayoutLimiter, async (req, res) => {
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
      .select("id, name, status, contribution_amount, current_member_count, total_payouts_completed")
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

    const payoutAmount = group.contribution_amount * (group.current_member_count ?? 0);

    const poolAccount = await getGroupPoolAccount(groupId);
    if (!poolAccount) {
      res.status(404).json({ error: "Group pool account not found" });
      return;
    }
    if (poolAccount.balance < payoutAmount) {
      res.status(400).json({
        error: `Insufficient pool balance. Pool has ₦${poolAccount.balance}, payout requires ₦${payoutAmount}`,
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
    ]);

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
      recordOutcome({ transactionId, operationType: "payout", product: "group_savings", status: "success", amount: payoutAmount }),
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
      message: "Payout completed successfully",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Payout failed";
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /groups/:groupId/activate ──────────────────────────────────────────
// Leader activates the group, opening contributions. Moves status forming → active.
router.post("/:groupId/activate", async (req, res) => {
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

    const activatedAt = new Date().toISOString();
    await supabase
      .from("groups")
      .update({ status: "active", cycle_started_at: activatedAt, current_cycle: 1 })
      .eq("id", groupId);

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

    if (body.contribution_frequency !== undefined && !["weekly", "biweekly", "monthly"].includes(body.contribution_frequency)) {
      res.status(400).json({ error: "frequency must be weekly, biweekly, or monthly" });
      return;
    }
    if (body.max_members !== undefined && (body.max_members < 2 || body.max_members > 100)) {
      res.status(400).json({ error: "maxMembers must be between 2 and 100" });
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
