import { Router } from "express";
import { auditMoneyMovement } from "../middleware/auditMoneyMovement";
import { trustStateFromStored, isTrustThreeStateEnforced } from "../lib/trustThreeState";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { creditAccountsSplit, transferBetweenAccounts } from "../lib/ledger";
import { atomicKeys, postFeeChargeResilient } from "../lib/atomicPosting";
import { calculateFee } from "../lib/fees";
import { getChiubaOperatingAccount } from "../lib/platformAccounts";
import { recordOutcome } from "../lib/outcomes";
import { emitSignal, RULES } from "../lib/signals";
import { triggerGroupHealth } from "../lib/groupHealth";
import { triggerGroupBehavior } from "../lib/groupBehavior";
import { enforceRules, rankPayoutOrder } from "../lib/rules";
import { authMiddleware } from "../middleware/auth";
import { requireRecoveryContact } from "../middleware/requireRecoveryContact";
import { generateUniqueCode } from "../lib/codes";
import { claimCycleContribution, claimFailureResponse } from "../lib/contributionClaim";
import { runChecked, reportBookkeepingFailure } from "../lib/bookkeeping";
import { decideMoneyOutcome, flagLedgerStateUnknown, closeAsFailedUnlessMoved } from "../lib/moneyOutcome";
import { findIdempotentReplay, insertIdempotentTransaction, resolveIdempotencyKey, describeIdempotentReplay } from "../lib/idempotency";
import { strictIdempotencyStorageKey, IDEMPOTENCY_KEY_ERROR_BODY } from "../lib/strictIdempotencyKey";
import { generateCycleSchedule, openCycle, openCycleOrThrow, rollbackFailedActivation, awardMilestone } from "../lib/groupCycles";
import { classifyContributionTiming } from "../lib/groupCalendar";
import { blockDuringMaintenance } from "../middleware/maintenanceGate";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireBoundPhoneForReads } from "../middleware/requireBoundPhoneForReads";
import { requirePinVerified } from "../middleware/requirePinVerified";
import { restoredWithinGrace } from "../lib/lockoutProtection";
import { writeAuditLog } from "../lib/compliance";
import { requireRecentPin } from "../middleware/requireRecentPin";
import { sensitiveActionGuards } from "../middleware/sensitiveAction";
import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
import { blockIfInvitationsDisabled } from "../middleware/groupInvitationGate";
import { blockIfPublicJoiningDisabled } from "../middleware/publicJoiningGate";
import { admitPendingMember } from "../lib/groupAdmission";
import { createInvitationLink, getInvitationLinkStatus, revokeInvitationLinks, revokeLinksIssuedBy, cancelPendingInvitation, redeemInvitationLink, previewInvitationLink, acceptInvitation, invitationAccess } from "../lib/groupInvitationLinks";
import { blockIfPaidEarlyAccessDisabled } from "../middleware/paidEarlyAccessGate";
import { earlyAccessLimiter } from "../middleware/rateLimiter";
import { MIN_GROUP_CONTRIBUTION, MIN_GROUP_MEMBERS, MAX_GROUP_MEMBERS, ENABLE_PUBLIC_GROUP_JOINING, ENABLE_GROUP_RENEWAL } from "../config/groupSavingsConfig";
import { validateScheduleRecipients } from "../lib/migrationActivationPlan";
import { getRotationInfo, getRotationInfos } from "../lib/groupRotation";
import { renewGroup } from "../lib/groupRenewal";
import { markRotationActive } from "../lib/groupRotationHistory";
import { creditReferralRewardIfEligible } from "../lib/referrals";
import { voluntarilyRepayDebt } from "../lib/emergencyFundDebt";
import { computeGroupReputation } from "../lib/groupReputation";
import { getOwnClaim, confirmOwnClaim, disputeOwnClaim } from "../lib/groupMigration";
import { isLeadershipLimitError, isMembershipLimitError, LEADERSHIP_LIMIT_YOU, LEADERSHIP_LIMIT_SUCCESSOR, MEMBERSHIP_LIMIT_YOU } from "../lib/groupLimits";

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

// Moved to lib/groupAccounts.ts (so lib/payoutEngine.ts and lib/groupMigration.ts
// can share them without a routes<->lib circular import) — re-exported here
// so every existing import of these from "./groups" (e.g. admin.ts) keeps working.
export {
  getUserAccount,
  getGroupPoolAccount,
  getGroupEmergencyFundAccount,
  generateGroupAccountNumber,
  EMERGENCY_FUND_CONTRIBUTION_RATE,
} from "../lib/groupAccounts";
import {
  getUserAccount,
  getGroupPoolAccount,
  getGroupEmergencyFundAccount,
  generateGroupAccountNumber,
  EMERGENCY_FUND_CONTRIBUTION_RATE,
  effectiveEmergencyFundRate,
  emergencyFundEnabled,
} from "../lib/groupAccounts";
import { getGroupEmergencyFundOwnership } from "../lib/groupOwnership";
import { decisionSnapshotsEnabled, decidePayoutOrderRecorded, enforceRulesRecorded, decideSuccessor, DecisionSnapshotError } from "../lib/decisionSnapshots";
import { safeClientMessage } from "../lib/customerErrors";

import { customerOrigin } from "../lib/transactionOrigin";
// Stage 2: a request key for decision snapshots (the client's Idempotency-Key when present, else one per request) and the fail-closed answer.
const reqKey = (req: { headers: Record<string, unknown> }): string => (req.headers["idempotency-key"] as string | undefined) ?? uuidv4();
const snapshotUnavailable = (res: { status: (n: number) => { json: (b: unknown) => unknown } }) => res.status(503).json({ code: "DECISION_SNAPSHOT_UNAVAILABLE", error: "The decision could not be safely recorded, so nothing was changed. Please try again in a moment." });

// ─── POST /groups/create ──────────────────────────────────────────────────────
// Creates group + pool account + leader membership atomically via Postgres RPC
router.post("/create", requireRecoveryContact, ...sensitiveActionGuards, async (req, res) => {
  const { name, location, contributionAmount, frequency, maxMembers, startDate, visibility } = req.body;

  if (!name || !contributionAmount || !frequency || !maxMembers || !startDate) {
    res.status(400).json({ error: "name, contributionAmount, frequency, maxMembers, startDate are required" });
    return;
  }
  if (!["daily", "weekly", "biweekly", "monthly"].includes(frequency)) {
    res.status(400).json({ error: "frequency must be daily, weekly, biweekly, or monthly" });
    return;
  }
  // Mirrors the real DB CHECK constraint on groups.max_members (see the
  // group_savings migration) so a bad value fails with a clean validation
  // message instead of a raw constraint-violation error.
  if (maxMembers < MIN_GROUP_MEMBERS || maxMembers > MAX_GROUP_MEMBERS) {
    res.status(400).json({ error: `maxMembers must be between ${MIN_GROUP_MEMBERS} and ${MAX_GROUP_MEMBERS}` });
    return;
  }
  if (typeof contributionAmount !== "number" || contributionAmount < MIN_GROUP_CONTRIBUTION) {
    res.status(400).json({ error: `Minimum contribution amount is ₦${MIN_GROUP_CONTRIBUTION}` });
    return;
  }

  try {
    // Trust band + per-band contribution ceiling + max-groups-led check —
    // see rules.ts's group_create rule and groupSavingsConfig.ts.
    let createRule;
    try { createRule = await enforceRulesRecorded(req.userId, "group_create", { amount: contributionAmount }, { requestKey: reqKey(req), process: "routes/groups.ts POST /create", decisionType: "group_create_eligibility" }); }
    catch (snapErr) { if (snapErr instanceof DecisionSnapshotError) { snapshotUnavailable(res); return; } throw snapErr; }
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
      if (isLeadershipLimitError(rpcError)) {
        // The database's last-resort cap refused (a simultaneous request got there first); the create rolled back whole.
        res.status(409).json({ error: LEADERSHIP_LIMIT_YOU() });
        return;
      }
      if (isMembershipLimitError(rpcError)) {
        res.status(409).json({ error: MEMBERSHIP_LIMIT_YOU() });
        return;
      }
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
    res.status(500).json({ error: safeClientMessage(err, "Group creation failed") });
  }
});

// ─── POST /groups/join ────────────────────────────────────────────────────────
router.post("/join", blockIfPublicJoiningDisabled, requireRecoveryContact, ...sensitiveActionGuards, async (req, res) => {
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

    // MVP: open join, no trust-band/CBN gate — only the flat max-active-groups
    // cap (see rules.ts's group_join rule + groupSavingsConfig.ts). Checked
    // ahead of the atomic RPC since it's a per-user cap, not a per-group
    // capacity race — the RPC below is what closes the actual race (two
    // concurrent joiners near a group's max_members).
    let joinRule;
    try { joinRule = await enforceRulesRecorded(req.userId, "group_join", { groupId: group.id }, { requestKey: reqKey(req), process: "routes/groups.ts POST /join", decisionType: "group_join_eligibility" }); }
    catch (snapErr) { if (snapErr instanceof DecisionSnapshotError) { snapshotUnavailable(res); return; } throw snapErr; }
    if (!joinRule.allowed) {
      res.status(403).json({ error: joinRule.reason, decision: joinRule.decision });
      return;
    }

    // Atomic: locks the group row, re-checks status/capacity/existing-
    // membership, and inserts + increments in one transaction — closes the
    // read-then-write race the old inline logic had (two concurrent joiners
    // near capacity could both pass the "not full" check and both increment
    // from the same stale count).
    const memberId = uuidv4();
    const { data: joinStatus, error: joinRpcError } = await (supabase as any).rpc("join_group_atomic", {
      p_group_id: group.id,
      p_user_id: req.userId,
      p_member_id: memberId,
    });

    if (joinRpcError) {
      console.error("[groups/join] RPC error:", joinRpcError.message);
      if (isMembershipLimitError(joinRpcError)) {
        res.status(409).json({ error: MEMBERSHIP_LIMIT_YOU() });
        return;
      }
      res.status(500).json({ error: "Failed to join group" });
      return;
    }

    if (joinStatus === "not_found") {
      res.status(404).json({ error: "Invalid invite code" });
      return;
    }
    if (joinStatus === "not_accepting") {
      res.status(400).json({ error: "This group is not accepting new members" });
      return;
    }
    if (joinStatus === "already_started") {
      // Past the activation boundary: a first join and a rejoin are both refused, and the earlier membership record is untouched.
      res.status(400).json({ code: "GROUP_ALREADY_STARTED", error: "This group has already started, so it can't take new members or let a former member back in." });
      return;
    }
    if (joinStatus === "full") {
      res.status(400).json({ code: "GROUP_FULL", error: "Every place in this group is now taken, so you can't join or rejoin it." });
      return;
    }
    if (joinStatus === "already_member") {
      res.status(400).json({ error: "You are already a member of this group" });
      return;
    }

    await emitEvent({
      eventType: "group_joined",
      aggregateId: group.id,
      aggregateType: "group",
      payload: { groupId: group.id, userId: req.userId, memberId, groupName: group.name },
      initiatedBy: req.userId,
      source: "groups",
    });

    // GS-31 — fan out to existing active members that someone new joined.
    // Same "one event per member" pattern as GS-28 above.
    const { data: existingMembersOnJoin } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", group.id)
      .eq("status", "active")
      .neq("user_id", req.userId);

    for (const existing of existingMembersOnJoin ?? []) {
      await emitEvent({
        eventType: "group_member_joined",
        aggregateId: existing.user_id,
        aggregateType: "user",
        payload: { groupId: group.id, groupName: group.name, newMemberUserId: req.userId },
        initiatedBy: req.userId,
        source: "groups",
      }).catch(err => console.error("[EVENTS] group_member_joined failed:", (err as Error).message));
    }

    // Recompute health whenever membership composition changes
    triggerGroupHealth(group.id).catch(err => {
      console.error("[GROUP_HEALTH] join trigger failed:", (err as Error).message);
    });
    // Immediate Trust Engine recalculation (Item 5) — covers both the
    // initial-join and rejoin-after-leaving cases (this route handles both,
    // see join_group_atomic's already_member/left handling).
    triggerGroupBehavior(req.userId).catch(err => {
      console.error("[GROUP_BEHAVIOR] join trigger failed:", (err as Error).message);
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
    res.status(500).json({ error: safeClientMessage(err, "Failed to join group") });
  }
});

// ─── POST /groups/contribute ──────────────────────────────────────────────────
// Member contributes to their group's pool. Amount must exactly match contribution_amount.
router.post("/contribute", auditMoneyMovement("group_contribution"), blockDuringMaintenance, requireRecoveryContact, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireRecentPin, async (req, res) => {
  const { groupId, amount, idempotencyKey: clientIdempotencyKey } = req.body;

  if (!groupId || !amount || typeof amount !== "number" || amount <= 0) {
    res.status(400).json({ error: "groupId and valid amount are required" });
    return;
  }

  // LR-057 / OW-83: STRICT key. A missing, empty, blank, non-string, over-long or badly-formed key is refused 400 BEFORE any database call; no replacement key is ever generated and the exact key is kept.
  const idempotencyKey = strictIdempotencyStorageKey(clientIdempotencyKey, req.userId);
  if (!idempotencyKey) {
    res.status(400).json(IDEMPOTENCY_KEY_ERROR_BODY);
    return;
  }

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      const { statusCode, body } = describeIdempotentReplay(replay, "contribution");
      res.status(statusCode).json(body);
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

    // Platform fee (Fee Engine) — same single-decision-layer pattern as
    // wallet.ts's external-transfer fee. The fee is charged ON TOP of the
    // contribution (total debit = amount + feeAmount); the full contribution
    // amount still flows through the untouched 97/3 pool/EF split below. No
    // active 'contribution' fee_rules row means ₦0 and this route behaves
    // exactly as it always has.
    const { feeAmount, ruleId: feeRuleId } = await calculateFee("contribution", amount);

    if (userAccount.balance < amount + feeAmount) {
      res.status(400).json({
        error: feeAmount > 0
          ? `Insufficient funds — this contribution has a ₦${feeAmount.toLocaleString()} platform fee (total ₦${(amount + feeAmount).toLocaleString()})`
          : "Insufficient funds",
      });
      return;
    }

    const poolAccount = await getGroupPoolAccount(groupId);
    if (!poolAccount) {
      res.status(404).json({ error: "Group pool account not found" });
      return;
    }
    // V1: the Emergency Fund is not part of the product, so its account is neither required nor touched while it is off.
    const efEnabled = emergencyFundEnabled();
    const emergencyFundAccount = efEnabled ? await getGroupEmergencyFundAccount(groupId) : null;
    if (efEnabled && !emergencyFundAccount) {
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
      .select("id, status, transaction_id")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .eq("member_id", member.id)
      .maybeSingle();

    // ── Duplicate-contribution protection (friendly rejection layer) ──────────
    // A member can pay each cycle exactly once. A second attempt is always an
    // accident (double-tap, retry, confusion) — it is REJECTED, never silently
    // converted into an advance payment: an advance payment is a deliberate
    // financial intention, and inventing one from a duplicate request would
    // violate §13 (no hidden financial behavior). The idempotency key already
    // guards retries of the SAME request; this guards a genuinely new second
    // request for a cycle that's already paid or already being paid.
    if (cycleContribution) {
      const PAID_STATUSES = ["paid_early", "paid_on_time", "paid_late", "recovered"];
      if (PAID_STATUSES.includes(cycleContribution.status)) {
        res.status(409).json({
          error: `You've already contributed for cycle ${currentCycle} of ${group.name}. Your next contribution opens with the next cycle.`,
          alreadyContributed: true,
        });
        return;
      }
      // transaction_id set while still pending/missed = another attempt is
      // in flight (the atomic claim below), OR a prior attempt crashed. A
      // crashed attempt's transaction ends up 'failed' (the catch below
      // records that before re-throwing) — release its stale claim so the
      // member isn't locked out of retrying. Anything not failed is either
      // genuinely in flight (pending) or a paid cycle whose status write was
      // lost — both mean "do not take money again now."
      if (cycleContribution.transaction_id) {
        const { data: claimTx } = await supabase
          .from("transactions")
          .select("id, status")
          .eq("id", cycleContribution.transaction_id)
          .maybeSingle();
        if (claimTx && claimTx.status === "failed") {
          // Releasing a dead attempt's claim is safe to repeat (it only matches while the claim is still that failed transaction's). If it still
          // cannot be released nothing has been taken yet, so say so and let the member retry, rather than carrying on as if the claim were gone
          // (which would end in a false "already contributed").
          const released = await runChecked(() => supabase
            .from("group_cycle_contributions")
            .update({ transaction_id: null, updated_at: new Date().toISOString() })
            .eq("id", cycleContribution.id)
            .eq("transaction_id", claimTx.id));
          if (!released.ok) {
            reportBookkeepingFailure({ operation: "contribution.release_stale_claim", moneyMoved: false, next: "retry_next_run", entityType: "group_cycle_contributions", entityId: cycleContribution.id, transactionId: claimTx.id, detail: released.error ?? "unknown" });
            const failure = claimFailureResponse("error", { cycle: currentCycle, groupName: group.name });
            res.status(failure.status).json(failure.body);
            return;
          }
          cycleContribution.transaction_id = null;
        } else {
          res.status(409).json({
            error: "This cycle's contribution is already being processed. Give it a moment, then check your group's history.",
            alreadyContributed: true,
          });
          return;
        }
      }
    }

    // A group with no cycle record has no claim to protect it, so the only thing standing between a member and a second movement while an earlier
    // one is UNRESOLVED (its answer was lost) is this check on the pending transaction itself. With a cycle record the claim above already does it.
    if (!cycleContribution) {
      const { data: unresolved, error: unresolvedError } = await supabase
        .from("transactions").select("id")
        .eq("initiated_by", req.userId).eq("transaction_type", "contribution").in("status", ["pending", "processing"])
        .contains("metadata", { group_id: groupId, cycle: currentCycle }).limit(1);
      if (unresolvedError) {
        const failure = claimFailureResponse("error", { cycle: currentCycle, groupName: group.name });
        res.status(failure.status).json(failure.body);
        return;
      }
      if ((unresolved ?? []).length > 0) {
        res.status(409).json({ error: "An earlier contribution for this cycle is still being confirmed. Please wait for its result before trying again.", alreadyContributed: false, processing: true });
        return;
      }
    }

    // Timing classification against the real schedule — replaces the old
    // hardcoded "always on time" behavior. Delegated to groupCalendar.ts
    // (the shared date-interpretation layer) rather than reimplemented
    // inline — see the Group Savings Scheduling Architecture audit
    // (2026-07-30). A missing cycleRow (pre-existing groups activated
    // before this schedule existed) falls back to "on time" rather than
    // guessing — never invent a due date after the fact.
    const now = new Date();
    let contributionStatus = classifyContributionTiming({
      dueDate: cycleRow?.due_date ?? null,
      wasMissed: cycleContribution?.status === "missed",
      now,
    });
    // Founder (8 December 2026): after a verified lockout, a payment inside the restarted grace period is on time. The lockout dates are recorded. Unreadable = normal rule, logged.
    if (contributionStatus === "paid_late") {
      const lockout = await restoredWithinGrace(req.userId, cycleRow?.grace_ends_at, now).catch(err => { console.error("[LOCKOUT] on-time check failed:", (err as Error).message); return null; });
      if (lockout) {
        contributionStatus = "paid_on_time";
        await writeAuditLog({ action: "contribution_on_time_after_lockout", userId: req.userId, entityId: groupId, entityType: "group", metadata: { cycle: currentCycle, ...lockout, paidAt: now.toISOString() } });
      }
    }
    const eventType: "contribution_paid_early" | "contribution_paid_on_time" | "contribution_paid_late" | "contribution_recovered" =
      contributionStatus === "paid_early" ? "contribution_paid_early"
      : contributionStatus === "paid_late" ? "contribution_paid_late"
      : contributionStatus === "recovered" ? "contribution_recovered"
      : "contribution_paid_on_time";
    const isOnTimeOrEarly = contributionStatus === "paid_early" || contributionStatus === "paid_on_time";

    // GS-41 first-contribution detection — same pre-insert count pattern as
    // MM-15/MM-28 (wallet.ts), checked before this contribution is recorded.
    const { count: priorContributionCount } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("initiated_by", req.userId)
      .eq("transaction_type", "contribution")
      .eq("status", "success");
    const isFirstContribution = (priorContributionCount ?? 0) === 0;

    const transactionId = uuidv4();
    const reference = `CON-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    // Emergency Fund skim: 3% of every contribution, computed first so
    // poolAmount + efAmount always sums exactly to amount (no rounding drift
    // between what's debited and what's credited).
    const efAmount = Math.round(amount * effectiveEmergencyFundRate());      // 0 in V1: the pool receives the whole contribution
    const poolAmount = amount - efAmount;

    // 1. Create transaction record
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "contribution", ...customerOrigin(req.userId),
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
          emergency_fund_account_id: emergencyFundAccount?.id ?? null,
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
      const { statusCode, body } = describeIdempotentReplay(txInsert.transaction, "contribution");
      res.status(statusCode).json(body);
      return;
    }

    // ── Duplicate-contribution protection (atomic claim layer) ────────────────
    // The friendly rejection above is a read-then-check — two truly
    // simultaneous requests can both pass it. This single conditional UPDATE
    // is the real referee: it claims the cycle record (transaction_id, which
    // is NULL until someone pays) for THIS transaction, and Postgres
    // guarantees only one concurrent request's UPDATE can match
    // `transaction_id IS NULL`. The loser matches zero rows and is rejected
    // before any money moves. Groups predating the cycle schedule have no
    // cycle record to claim (same fallback the timing classification above
    // already makes) — for them the idempotency key remains the only guard.
    if (cycleContribution) {
      // Zero rows from a SUCCESSFUL query is a genuine duplicate (409); a failed query is not (503, never "alreadyContributed").
      const claimOutcome = await claimCycleContribution({ contributionId: cycleContribution.id, transactionId, nowIso: now.toISOString() });
      if (claimOutcome !== "claimed") {
        await supabase.from("transactions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", transactionId);
        const failure = claimFailureResponse(claimOutcome, { cycle: currentCycle, groupName: group.name });
        res.status(failure.status).json(failure.body);
        return;
      }
    }

    // 2. Atomic split transfer: user wallet → group pool (97%) + emergency fund (3%)
    // GS-09 — contribution failed. Targeted try/catch around only the real
    // money-movement attempt (not the whole route — a 404/403 earlier in
    // this handler is a preflight rejection, not a genuine payment-attempt
    // failure, same distinction wallet.ts's transfer_failed already draws).
    // Re-throws so the outer catch below keeps producing the exact same
    // response it always has — this only adds the missing event + a clean
    // "failed" transaction status, never changes what the caller sees.
    let result: { senderBalanceBefore: number; senderBalanceAfter: number; poolBalanceBefore: number; poolBalanceAfter: number; emergencyFundBalanceBefore: number; emergencyFundBalanceAfter: number };
    try {
      if (emergencyFundAccount) {
        result = await creditAccountsSplit({
          senderAccountId: userAccount.id,
          poolAccountId: poolAccount.id,
          emergencyFundAccountId: emergencyFundAccount.id,
          transactionId,
          totalAmount: amount,
          poolAmount,
          emergencyFundAmount: efAmount,
          description: `Contribution to ${group.name}`,
        });
      } else {
        // V1: a plain two-party atomic transfer member -> pool for the whole amount (a zero-amount Emergency Fund ledger entry is not allowed by the ledger's amount > 0 rule).
        const t = await transferBetweenAccounts({ senderAccountId: userAccount.id, recipientAccountId: poolAccount.id, transactionId, amount, description: `Contribution to ${group.name}` });
        result = { senderBalanceBefore: t.senderBalanceBefore, senderBalanceAfter: t.senderBalanceAfter, poolBalanceBefore: t.recipientBalanceBefore, poolBalanceAfter: t.recipientBalanceAfter, emergencyFundBalanceBefore: 0, emergencyFundBalanceAfter: 0 };
      }
    } catch (err) {
      // A thrown ledger call does not say whether money moved (the database may have committed and the answer been lost). The immutable ledger
      // decides, never the error (lib/moneyOutcome.ts): SUCCEEDED -> carry on as completed; FAILED (no entry and a definitive database refusal)
      // -> the cleanup below; UNKNOWN -> keep the transaction pending and the claim in place, flag it, and let the reconciliation job settle it.
      const verdict = await decideMoneyOutcome(transactionId, [
        { accountId: userAccount.id, entryType: "debit" }, { accountId: poolAccount.id, entryType: "credit" }, ...(emergencyFundAccount ? [{ accountId: emergencyFundAccount.id, entryType: "credit" as const }] : []),
      ], err);
      if (verdict.kind === "succeeded") {
        console.error("[groups/contribute] split call errored but the ledger shows it posted; continuing as completed", { transactionId });
        const [debit, poolCredit, efCredit] = verdict.entries;
        result = {
          senderBalanceBefore: Number(debit.balance_before), senderBalanceAfter: Number(debit.balance_after),
          poolBalanceBefore: Number(poolCredit.balance_before), poolBalanceAfter: Number(poolCredit.balance_after),
          emergencyFundBalanceBefore: efCredit ? Number(efCredit.balance_before) : 0, emergencyFundBalanceAfter: efCredit ? Number(efCredit.balance_after) : 0,
        };
      } else if (verdict.kind === "unknown") {
        await flagLedgerStateUnknown({ transactionId, operationType: "contribution", product: "group_savings", amount, accountId: userAccount.id, reason: `contribution_ledger_state_unknown: ${verdict.reason}` });
        reportBookkeepingFailure({
          operation: "contribution.outcome_unknown", moneyMoved: "unknown", next: "needs_reconciliation",
          entityType: "transactions", entityId: transactionId, transactionId, detail: verdict.reason,
        });
        res.status(202).json({
          success: true, status: "processing", transactionId, reference, amount,
          message: "Your contribution is being checked. Please do not try again. Check your group's history for the result.",
        });
        return;
      } else {
        // CONFIRMED failure (no ledger entry, and the database itself refused): both writes below are idempotent and checked, and a persistent
        // failure to write them is reported for reconciliation.
        // Closed atomically (lib/moneyOutcome.ts closeAsFailedUnlessMoved): under the same lock the guarded movement takes, the ledger is read again. If a
        // delayed statement moved the money after our verdict, this is NOT a failure: keep the claim, flag it, and let reconciliation settle it as paid.
        const closed = await closeAsFailedUnlessMoved(transactionId);
        if (closed.kind === "moved") {
          await flagLedgerStateUnknown({ transactionId, operationType: "contribution", product: "group_savings", amount, accountId: userAccount.id, reason: "contribution_moved_after_failure_verdict: a delayed statement committed" });
          reportBookkeepingFailure({ operation: "contribution.moved_after_failure_verdict", moneyMoved: true, next: "needs_reconciliation", entityType: "transactions", entityId: transactionId, transactionId, detail: "the ledger shows the money moved after a failure verdict; claim kept" });
          res.status(202).json({ success: true, status: "processing", transactionId, reference, amount, message: "Your contribution is being checked. Please do not try again. Check your group's history for the result." });
          return;
        }
        const markedFailed = closed.kind === "error" ? { ok: false as const, error: closed.error } : { ok: true as const };
        // Release this transaction's duplicate-protection claim so the member
        // can retry — conditional on the claim still being ours, never blind.
        const released = cycleContribution
          ? await runChecked(() => supabase
            .from("group_cycle_contributions")
            .update({ transaction_id: null, updated_at: new Date().toISOString() })
            .eq("id", cycleContribution.id)
            .eq("transaction_id", transactionId))
          : { ok: true as const };
        if (!markedFailed.ok || !released.ok) {
          reportBookkeepingFailure({
            operation: "contribution.cleanup_after_failed_money_movement", moneyMoved: false, next: "needs_reconciliation",
            entityType: "group_cycle_contributions", entityId: cycleContribution?.id, transactionId,
            detail: [!markedFailed.ok && `transaction not marked failed: ${markedFailed.error}`, !released.ok && `claim not released: ${(released as { error?: string }).error}`].filter(Boolean).join("; "),
          });
        }
        await emitEvent({
          eventType: "contribution_failed",
          aggregateId: groupId,
          aggregateType: "group",
          payload: { groupId, userId: req.userId, groupName: group.name, date: cycleRow?.due_date ?? null, reason: (err as Error).message },
          amount,
          transactionId,
          initiatedBy: req.userId,
          destinationId: req.userId,
          source: "groups",
        }).catch(emitErr => console.error("[EVENTS] contribution_failed failed:", (emitErr as Error).message));
        throw err;
      }
    }

    // 3. Mark success + update contribution tracking
    // The money has moved. Each write below sets absolute values (safe to repeat), is now checked, and a persistent failure is reported with
    // the transaction id so it can be reconciled. The member is still told the contribution succeeded: it did.
    const bookkeeping = await Promise.all([
      runChecked(() => supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId)),
      runChecked(() => supabase.from("group_members").update({
        total_contributions_made: (member.total_contributions_made ?? 0) + 1,
        total_amount_contributed: (member.total_amount_contributed ?? 0) + amount,
        last_contribution_at: new Date().toISOString(),
        // Bug fix (found during Rule Engine review): this streak was only
        // ever incremented, never reset on a miss — it never actually
        // measured a streak. Now resets whenever a payment isn't early/on-time.
        consecutive_on_time: isOnTimeOrEarly ? (member.consecutive_on_time ?? 0) + 1 : 0,
        consecutive_missed_cycles: 0,
        emergency_fund_contributed: (member.emergency_fund_contributed ?? 0) + efAmount,
      }).eq("id", member.id)),
      cycleContribution
        ? runChecked(() => supabase.from("group_cycle_contributions").update({
            status: contributionStatus, paid_at: now.toISOString(), transaction_id: transactionId, updated_at: now.toISOString(),
          }).eq("id", cycleContribution.id))
        : Promise.resolve({ ok: true as const, attempts: 0 }),
      // Bug fix (found this pass): the group-level counters groupHealth.ts's
      // scoring reads (total_contributions_made/missed) were never written
      // anywhere — performance score always fell back to the neutral 0.5
      // default. Now kept in sync alongside the member-level counter above.
      runChecked(() => supabase.from("groups").update({
        total_contributions_made: (group.total_contributions_made ?? 0) + 1,
      }).eq("id", groupId)),
    ]);
    const bookkeepingLabels = ["transaction_status", "member_counters", "cycle_row_paid_status", "group_counter"];
    const bookkeepingFailed = bookkeeping.map((r, i) => (r.ok ? null : `${bookkeepingLabels[i]}: ${(r as { error?: string }).error}`)).filter(Boolean);
    if (bookkeepingFailed.length > 0) {
      // A transaction left 'pending' after its money moved is the serious one (reconciliation must settle it); a cycle row left 'pending' is repaired by
      // the missed-contribution job when it sees the claimed transaction succeeded.
      reportBookkeepingFailure({
        operation: "contribution.paid_bookkeeping", moneyMoved: true,
        next: bookkeeping[0].ok ? "retry_next_run" : "needs_reconciliation",
        entityType: "transactions", entityId: transactionId, transactionId, detail: bookkeepingFailed.join("; "),
      });
    }

    // Platform fee — a separate transaction from the contribution itself,
    // posted only once the contribution is confirmed successful (a fee is
    // never charged for a failed contribution, and a fee-posting failure
    // never rolls back the contribution that already succeeded). Routed
    // atomically into chiuba_operating (debit payer + credit operating, one
    // RPC — see ledger.ts's chargePlatformFee) instead of a one-sided debit
    // — analytics still counts 'fee' transactions as platform revenue
    // unchanged, this just gives that revenue a real ledger home too.
    let feeBalanceAfter = result.senderBalanceAfter;
    if (feeAmount > 0) {
      try {
        const operatingAccount = await getChiubaOperatingAccount();
        if (!operatingAccount) throw new Error("chiuba_operating account not found");
        // W3 Family 2 (OW-92): the fee row and its ledger posting are ONE database transaction (post_fee_charge), keyed by the contribution transaction, retried with the SAME key on a lost answer.
        // A refusal (including the frozen/closed-account guard) leaves NO fee row, and the fee still never undoes the contribution that already succeeded.
        const feeResult = await postFeeChargeResilient({
          payerAccountId: userAccount.id,
          operatingAccountId: operatingAccount.id,
          userId: req.userId,
          amount: feeAmount,
          key: atomicKeys.contributionFee(transactionId),
          description: `Platform fee for contribution to ${group.name}`,
          metadata: { originalTransactionId: transactionId, feeRuleId, reason: "contribution_fee", group_id: groupId },
        });
        if (feeResult.balanceAfter !== null) feeBalanceAfter = feeResult.balanceAfter;
      } catch (feeErr) {
        console.error("[groups/contribute] fee charge failed after successful contribution", { transactionId, feeAmount, error: feeErr });
      }
    }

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
        groupId, userId: req.userId, groupName: group.name, transactionId, amount,
        newPoolBalance: result.poolBalanceAfter,
        memberContributionsTotal: (member.total_contributions_made ?? 0) + 1,
      },
      amount,
      transactionId,
      initiatedBy: req.userId,
      destinationId: groupId,
      source: "groups",
    });

    if (emergencyFundAccount) await emitEvent({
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

    // GS-41 — first contribution made. Same "additional event alongside the
    // regular confirmation" shape as MM-15/MM-28, not a replacement for
    // GS-04/05/06/08 above.
    if (isFirstContribution) {
      await emitEvent({
        eventType: "first_contribution_completed",
        aggregateId: req.userId,
        aggregateType: "user",
        payload: { groupId, groupName: group.name, amount },
        amount,
        transactionId,
        initiatedBy: req.userId,
        source: "groups",
      }).catch(err => console.error("[EVENTS] first_contribution_completed failed:", (err as Error).message));

      // RW-05/RL-07/RW-07 — a referred user's first real contribution, not
      // signup alone, is ONE of the possible reward triggers (avoids
      // rewarding a fake/dormant referral either way). No-ops instantly for
      // the overwhelming majority of contributors (never referred), AND
      // no-ops if the active referral_reward_policies row is configured for
      // a different trigger (kyc_verified/first_payout) — see
      // referralRewardPolicy.ts.
      creditReferralRewardIfEligible(req.userId, "first_contribution", { baseAmount: amount }).catch(err =>
        console.error("[REFERRALS] creditReferralRewardIfEligible failed:", (err as Error).message)
      );
    }

    // GS-28 — fan out to other active members that someone contributed.
    // Same "one event per member" pattern already used for group_activated/
    // group_frozen/group_leadership_changed etc.
    const { data: otherActiveMembers } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", groupId)
      .eq("status", "active")
      .neq("user_id", req.userId);

    for (const other of otherActiveMembers ?? []) {
      await emitEvent({
        eventType: "group_member_contributed",
        aggregateId: other.user_id,
        aggregateType: "user",
        payload: { groupId, groupName: group.name, contributorUserId: req.userId },
        initiatedBy: req.userId,
        source: "groups",
      }).catch(err => console.error("[EVENTS] group_member_contributed failed:", (err as Error).message));
    }

    // GS-29 — group fully funded this cycle (Roadmap continuation, Feature
    // 4/9). Checked right here — the moment the real last unpaid
    // contribution for the cycle clears — not at payout time (payoutEngine.ts
    // used to re-check the same condition post-payout, which would have
    // double-fired this for the same cycle; removed in favor of this single
    // source of truth). cycleRow is only set for groups with a real schedule
    // (see the timing-classification comment above) — no schedule, no
    // "fully funded" concept to detect.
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
          }).catch(err => console.error("[EVENTS] group_fully_funded failed:", (err as Error).message));
        }
      }
    }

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
    // Immediate Trust Engine recalculation (Item 5) — don't wait for the
    // nightly batch. triggerGroupBehavior() cascades into triggerTrust()
    // itself (see groupBehavior.ts), so this one call covers both.
    triggerGroupBehavior(req.userId).catch(err => {
      console.error("[GROUP_BEHAVIOR] contribute trigger failed:", (err as Error).message);
    });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      amount,
      platformFee: feeAmount,
      totalCharged: amount + feeAmount,
      groupName: group.name,
      contributionStatus,
      newWalletBalance: feeBalanceAfter,
      groupPoolBalance: result.poolBalanceAfter,
      message: "Contribution successful",
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Contribution failed");
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /groups/payout ──────────────────────────────────────────────────────
// Payout System item 1: the backend is the SOLE authority for payouts — a
// leader may never choose a recipient, approve, execute, or trigger one, in
// any group, manual-order or not. Manual order no longer exists as a real
// behavior: activation already generates a real schedule (rankPayoutOrder +
// generateCycleSchedule) unconditionally regardless of payout_order_type,
// so runAutomaticGroupPayouts() (lib/payoutEngine.ts) now executes every
// active group's payouts, including any pre-existing group still labeled
// 'manual'. Route kept (not removed — no API changes), purely informational,
// since a leader-triggered payout is never a valid action anymore.
router.post("/payout", async (req, res) => {
  res.status(400).json({
    error: "Payouts are fully automatic — the system pays the eligible recipient the moment it's their turn. There's no leader action to take here.",
    code: "PAYOUT_IS_SYSTEM_DRIVEN",
  });
});

// ─── POST /groups/:groupId/request-early-payout ──────────────────────────────
// No longer performs a swap — early payout is now fully backend-decided
// (Trust Engine trust.ts/rules.ts's early_payout rule + the automatic
// promotion-on-default logic in payoutEngine.ts's runAutomaticGroupPayouts),
// with zero user action. Route kept (not removed — no API changes) purely
// as an informational endpoint, since there's no frontend caller today to
// migrate. Still tells the caller their real eligibility via the same
// enforceRules("early_payout") check everything else now reads.
router.post("/:groupId/request-early-payout", async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, status")
      .eq("id", groupId)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    const { data: member } = await supabase
      .from("group_members")
      .select("id, status")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!member || member.status !== "active") {
      res.status(403).json({ error: "You are not an active member of this group" });
      return;
    }

    const earlyPayoutRule = await enforceRules(req.userId, "early_payout", { groupId });

    res.json({
      success: true,
      eligible: earlyPayoutRule.allowed,
      reason: earlyPayoutRule.allowed ? undefined : earlyPayoutRule.reason,
      message: earlyPayoutRule.allowed
        ? "You're eligible for early payout. There's nothing to request — if a cycle's scheduled recipient has a missed contribution, the system automatically promotes the best-ranked eligible member, which may be you."
        : "Early payout is decided automatically by the system, not by request. " + earlyPayoutRule.reason,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to check early payout eligibility") });
  }
});

// ─── POST /groups/:groupId/early-access/mark-paid ────────────────────────────
// Infrastructure only — see docs/post-launch/paid-early-access.md. Feature-
// flagged off (ENABLE_PAID_EARLY_ACCESS). Deliberately does NOT move any
// real money — no ledger entry, no wallet debit, no fee amount charged. It
// only records that this member has "paid" for this cycle's early-access
// slot, so rankPaidEarlyAccessCandidates() (payoutEngine.ts) has real rows
// to rank against. Wiring an actual fee charge later means adding a real
// debit before this insert, not changing this route's shape.
//
// Item 6 — Early Payout Protection: the same idempotency-key + rate-limiter
// pattern real payout/contribution routes already have, so a duplicate
// request/replay/spam attempt is handled here exactly like everywhere else,
// ready the moment real payment is wired in.
router.post("/:groupId/early-access/mark-paid", blockIfPaidEarlyAccessDisabled, earlyAccessLimiter, ...sensitiveActionGuards, async (req, res) => {
  // Explicit string cast: chaining two middlewares before this handler
  // changes which Express route-typing overload TS picks, and the less
  // specific one types params as `string | string[]` even though a single
  // `:groupId` segment is always a plain string at runtime.
  const groupId = String(req.params.groupId) as string;
  const { idempotencyKey } = req.body ?? {};

  try {
    if (idempotencyKey) {
      const { data: existing } = await (supabase as any)
        .from("group_early_access_requests")
        .select("group_id, cycle_number")
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();

      if (existing) {
        res.status(200).json({
          success: true,
          groupId: existing.group_id,
          cycle: existing.cycle_number,
          message: "Paid early access was already recorded for this cycle.",
          idempotentReplay: true,
        });
        return;
      }
    }

    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status, current_cycle")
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

    // Payout System item 5: only Trusted/Respected/Elder may purchase Early
    // Access — the same trust_engine.early_payout band boolean everything
    // else reads, not the full free-tier early_payout eligibility bar
    // (which also requires group health/clean history — deliberately not
    // applied here, since paying is a different, narrower-gated path).
    const { data: trustRow } = await supabase
      .from("trust_engine")
      .select("early_payout, chiuba_trust_score, inputs_snapshot")
      .eq("user_id", req.userId)
      .maybeSingle();

    // Stage 3B T3/T5: with three-state enforcement on, the Trusted+ flag counts only when the Trust evidence is measured.
    if (!trustRow?.early_payout || (isTrustThreeStateEnforced() && trustStateFromStored(trustRow).state === "insufficient")) {
      res.status(403).json({ error: "Paid Early Access is available to Trusted, Respected, and Elder members only." });
      return;
    }

    const currentCycle = group.current_cycle ?? 1;

    const { error: insertError } = await (supabase as any)
      .from("group_early_access_requests")
      .insert({
        group_id: groupId,
        cycle_number: currentCycle,
        member_id: member.id,
        user_id: req.userId,
        idempotency_key: idempotencyKey ?? null,
      });

    if (insertError) {
      if (insertError.code === "23505") {
        res.status(400).json({ error: "You've already requested paid early access for this cycle" });
        return;
      }
      res.status(500).json({ error: `Failed to record paid early access: ${insertError.message}` });
      return;
    }

    await emitEvent({
      eventType: "early_access_purchased",
      aggregateId: groupId,
      aggregateType: "group",
      payload: { groupId, groupName: group.name, cycle: currentCycle, userId: req.userId },
      initiatedBy: req.userId,
      destinationId: req.userId,
      source: "groups",
    });

    res.status(201).json({
      success: true,
      groupId,
      cycle: currentCycle,
      message: "Paid early access recorded for this cycle (no real payment was charged — infrastructure only).",
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to record paid early access") });
  }
});

// ─── POST /groups/:groupId/activate ──────────────────────────────────────────
// Leader activates the group, opening contributions. Moves status forming → active.
router.post("/:groupId/activate", ...sensitiveActionGuards, async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: group } = await supabase
      .from("groups")
      .select("id, name, status, current_member_count, max_members, contribution_frequency, total_cycles_planned")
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
    // Activation commits a payout schedule of exactly one cycle per member, so
    // the members, the group's target size and its planned cycles must all
    // agree first. (A group short of its target used to activate anyway and
    // end with cycles that had no recipient, which the payout job skips
    // silently.) To start with fewer members, the leader first reduces the
    // target while the group is forming (PATCH max_members), which recalculates
    // the planned cycles with it.
    const { data: activeRows } = await supabase
      .from("group_members")
      .select("id, user_id, role")
      .eq("group_id", groupId)
      .eq("status", "active");
    const memberRows = activeRows ?? [];
    const target = group.max_members;
    const planned = group.total_cycles_planned ?? target;
    if (memberRows.length < MIN_GROUP_MEMBERS) {
      res.status(400).json({ error: `Need at least ${MIN_GROUP_MEMBERS} members before activating` });
      return;
    }
    if (memberRows.length !== target || planned !== target || (group.current_member_count ?? 0) !== memberRows.length) {
      const short = target - memberRows.length;
      res.status(400).json({
        code: "ACTIVATION_SIZE_MISMATCH",
        error: short > 0
          ? `Your group has ${memberRows.length} of ${target} members. Invite ${short} more, or reduce the group size to ${memberRows.length} before activating.`
          : "This group's size and member count don't match, so it can't be activated. Please contact Chiuba support.",
      });
      return;
    }
    if (memberRows.filter(m => m.role === "leader").length !== 1) {
      res.status(400).json({ code: "ACTIVATION_LEADER_MISMATCH", error: "A group needs exactly one leader to be activated. Please contact Chiuba support." });
      return;
    }

    // Group composition check — health score + min Low Risk / max High Risk members
    const activateRule = await enforceRules(req.userId, "group_activate", { groupId });
    if (!activateRule.allowed) {
      res.status(403).json({ error: activateRule.reason, decision: activateRule.decision });
      return;
    }

    // Payout order — decided once, by the Rule Engine, from Trust + Group
    // Behavioral Intelligence + this group's own history (rankPayoutOrder).
    // Neither of those systems decides the order themselves — they only
    // provide the inputs rules.ts combines. Read-only, so it runs (and is
    // validated) BEFORE anything is written: one recipient per cycle, no gaps,
    // no duplicates, only members of this group.
    // Stage 2 (docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md): with ENABLE_DECISION_SNAPSHOTS=true the order is decided from one consistent read and preserved as an
    // immutable snapshot BEFORE anything is written; if it cannot be persisted, activation stops (fail closed, nothing written). Same ranking arithmetic; off by default.
    let rankedOrder;
    if (decisionSnapshotsEnabled()) {
      try {
        rankedOrder = (await decidePayoutOrderRecorded(groupId, { purpose: "activation", responsibleProcess: "routes/groups.ts POST /:groupId/activate" })).order;
      } catch (snapErr) {
        console.error("[groups/activate] decision snapshot not recorded, nothing written:", (snapErr as Error).message);
        res.status(503).json({ code: "DECISION_SNAPSHOT_UNAVAILABLE", error: "The payout order could not be safely recorded, so the group was not activated. Please try again in a moment." });
        return;
      }
    } else {
      rankedOrder = await rankPayoutOrder(groupId);
    }
    const totalCyclesPlanned = planned;
    const scheduleProblems = validateScheduleRecipients({
      totalCycles: totalCyclesPlanned,
      recipients: rankedOrder.map(r => ({ cycleNumber: r.position, userId: r.userId })),
      memberUserIds: memberRows.map(m => m.user_id),
    });
    if (scheduleProblems.length > 0) {
      console.error("[groups/activate] invalid payout schedule, nothing written:", scheduleProblems.join("; "));
      res.status(500).json({ code: "ACTIVATION_SCHEDULE_INVALID", error: "The payout schedule couldn't be built for this group, so it was not activated. Please contact Chiuba support." });
      return;
    }

    const activatedAtDate = new Date();
    const activatedAt = activatedAtDate.toISOString();
    // A first rotation starts at cycle 1; a renewed rotation continues the numbers.
    const rotation = await getRotationInfo(groupId);
    const previousCurrentCycle = rotation.startCycle > 1 ? rotation.startCycle - 1 : null;

    // Claim the activation: only one request can move forming -> active, so a
    // double tap or two simultaneous requests cannot write two schedules.
    const { data: claimed, error: claimError } = await supabase
      .from("groups")
      .update({ status: "active", cycle_started_at: activatedAt, current_cycle: rotation.startCycle })
      .eq("id", groupId)
      .eq("status", "forming")
      .select("id");
    if (claimError) {
      res.status(500).json({ error: `Activation failed: ${claimError.message}` });
      return;
    }
    if (!claimed || claimed.length === 0) {
      res.status(409).json({ error: "This group is already being activated" });
      return;
    }

    try {
      for (const entry of rankedOrder) {
        const { error } = await supabase
          .from("group_members")
          .update({ payout_position: entry.position, position_assigned_at: activatedAt, position_assigned_by: null })
          .eq("id", entry.memberId);
        if (error) throw new Error(`Could not record a payout position: ${error.message}`);
      }
      await generateCycleSchedule({
        groupId,
        cycleStartedAt: activatedAtDate,
        frequency: group.contribution_frequency,
        totalCyclesPlanned,
        rankedOrder,
        cycleOffset: rotation.startCycle - 1,
      });
      await openCycleOrThrow(groupId, rotation.startCycle);
      await markRotationActive(groupId, rotation, totalCyclesPlanned, activatedAt);
    } catch (activationErr) {
      console.error("[groups/activate] activation failed, rolling back:", (activationErr as Error).message);
      // Nothing was contributed or paid yet, so put the group back exactly as it
      // was and let the leader try again.
      let note = "";
      try { await rollbackFailedActivation(groupId, { fromCycle: rotation.startCycle, previousCurrentCycle }); }
      catch (rollbackErr) { note = ` (it could not be reset automatically: ${(rollbackErr as Error).message})`; }
      res.status(500).json({ code: "ACTIVATION_FAILED", error: `Activation failed and nothing was started${note}. Please try again.` });
      return;
    }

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
    res.status(500).json({ error: safeClientMessage(err, "Activation failed") });
  }
});

// ─── POST /groups/:groupId/leave ─────────────────────────────────────────────
// Non-leaders: unchanged — only allowed before the cycle starts (see
// docs/GROUP_MANAGEMENT_MODEL.md §1). Leaders: a leader MAY now leave a
// forming-or-active group — the backend auto-transfers leadership to the
// highest-ranked eligible active member (same trust/behavior ranking
// rankPayoutOrder already uses for payout order) and then removes the
// departing leader, atomically. If no eligible successor exists, leaving is
// blocked with a clear error — the group is never auto-dissolved.
router.post("/:groupId/leave", ...sensitiveActionGuards, async (req, res) => {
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
      if (group.status !== "forming" && group.status !== "active") {
        res.status(400).json({ error: "This group has no active rotation to leave — contact Chiuba support." });
        return;
      }

      // The first-ranked member who is ALLOWED to lead (no Emergency Fund debt,
      // and not already at the leadership limit). Previously the top-ranked
      // member took over without either check.
      let successor: { userId: string; memberId: string; position: number } | undefined;
      try {
        successor = (await decideSuccessor({ groupId, leavingMemberId: member.id, process: "routes/groups.ts POST /:groupId/leave", requestKey: reqKey(req) })).successor ?? undefined;
      } catch (snapErr) { if (snapErr instanceof DecisionSnapshotError) { snapshotUnavailable(res); return; } throw snapErr; }

      if (!successor) {
        res.status(400).json({
          error: "Leadership cannot be transferred because no eligible successor exists.",
        });
        return;
      }

      const { data: successionStatus, error: successionRpcError } = await (supabase as any).rpc(
        "leave_group_with_succession_atomic",
        { p_group_id: groupId, p_leaving_member_id: member.id, p_successor_member_id: successor.memberId }
      );

      if (successionRpcError) {
        console.error("[groups/leave] succession RPC error:", successionRpcError.message);
        if (isLeadershipLimitError(successionRpcError)) {
          // The chosen successor reached the leadership limit after the pre-check; the leave rolled back whole, so you are still the leader.
          res.status(409).json({ error: LEADERSHIP_LIMIT_SUCCESSOR() });
          return;
        }
        res.status(500).json({ error: "Failed to leave group" });
        return;
      }
      if (successionStatus === "leaving_not_leader") {
        res.status(400).json({ error: "You are not this group's current leader" });
        return;
      }
      if (successionStatus !== "ok") {
        res.status(400).json({
          error: "Leadership cannot be transferred because no eligible successor exists.",
        });
        return;
      }
      // The departing leader's invitation link stops working with their authority.
      await revokeLinksIssuedBy(groupId, req.userId);

      const { data: remainingMembers } = await supabase
        .from("group_members")
        .select("user_id")
        .eq("group_id", groupId)
        .eq("status", "active");

      for (const m of remainingMembers ?? []) {
        await emitEvent({
          eventType: "group_leadership_changed",
          aggregateId: m.user_id,
          aggregateType: "user",
          payload: { groupId, groupName: group.name, newLeaderUserId: successor.userId },
          initiatedBy: req.userId,
          source: "groups",
        });
        await emitEvent({
          eventType: "group_left",
          aggregateId: m.user_id,
          aggregateType: "user",
          payload: { groupId, groupName: group.name, leavingMemberUserId: req.userId },
          initiatedBy: req.userId,
          source: "groups",
        });
      }

      // Recompute health — both a leave and a leadership change happened here.
      triggerGroupHealth(groupId).catch(err => {
        console.error("[GROUP_HEALTH] leader-leave trigger failed:", (err as Error).message);
      });

      res.json({
        success: true,
        groupId,
        newLeaderUserId: successor.userId,
        message: "Leadership was transferred automatically, and you have left the group",
      });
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
        payload: { groupId, groupName: group.name, leavingMemberUserId: req.userId },
        initiatedBy: req.userId,
        source: "groups",
      });
    }

    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] leave trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId, message: "You have left the group" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to leave group") });
  }
});

// ─── POST /groups/:groupId/dissolve ──────────────────────────────────────────
// Leader-only, only allowed before the cycle starts — see
// docs/GROUP_MANAGEMENT_MODEL.md §6. Dissolving an active group with real
// money and members mid-rotation is deliberately NOT a self-service action.
router.post("/:groupId/dissolve", ...sensitiveActionGuards, async (req, res) => {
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
        error: "This group has active contributions and can't be dissolved from the app. Contact Chiuba support to close it down safely.",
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
    res.status(500).json({ error: safeClientMessage(err, "Failed to dissolve group") });
  }
});

// ─── PATCH /groups/:groupId ───────────────────────────────────────────────────
// Leader-only. Financial terms (contribution amount, frequency, member cap,
// payout order) are only editable before the cycle starts — see
// docs/GROUP_MANAGEMENT_MODEL.md §4. Cosmetic fields (name, location) are
// always editable.
router.patch("/:groupId", ...sensitiveActionGuards, async (req, res) => {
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
    // payout_order_type intentionally removed — the leader never decides
    // payout order, full stop (Payout System item 1/3). Every group — new
    // or pre-existing, regardless of what this column happens to say — gets
    // its schedule from the backend's ranking and is paid out entirely by
    // runAutomaticGroupPayouts() (lib/payoutEngine.ts); there is no leader-
    // triggered fallback path anymore.
    const financialFields = [
      "contribution_amount", "contribution_frequency", "max_members", "start_date",
    ] as const;

    if (group.status !== "forming") {
      const attemptedFinancialEdit = financialFields.some(f => body[f] !== undefined);
      if (attemptedFinancialEdit) {
        res.status(400).json({
          error: "Contribution amount, frequency, and member cap are locked once the group is active. Only the name and location can be updated now.",
        });
        return;
      }
    }

    if (body.contribution_frequency !== undefined && !["daily", "weekly", "biweekly", "monthly"].includes(body.contribution_frequency)) {
      res.status(400).json({ error: "frequency must be daily, weekly, biweekly, or monthly" });
      return;
    }
    if (body.max_members !== undefined && (!Number.isInteger(body.max_members) || body.max_members < MIN_GROUP_MEMBERS || body.max_members > MAX_GROUP_MEMBERS)) {
      res.status(400).json({ error: `maxMembers must be a whole number between ${MIN_GROUP_MEMBERS} and ${MAX_GROUP_MEMBERS}` });
      return;
    }
    if (body.max_members !== undefined) {
      // The target can never drop below the people already in the group.
      const { count: presentMembers } = await supabase
        .from("group_members")
        .select("id", { count: "exact", head: true })
        .eq("group_id", groupId)
        .eq("status", "active");
      if (body.max_members < (presentMembers ?? 0)) {
        res.status(400).json({ error: `The group already has ${presentMembers} members, so its size can't be set lower than that.` });
        return;
      }
    }
    if (body.contribution_amount !== undefined && (typeof body.contribution_amount !== "number" || body.contribution_amount < MIN_GROUP_CONTRIBUTION)) {
      res.status(400).json({ error: `Minimum contribution amount is ₦${MIN_GROUP_CONTRIBUTION}` });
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
    // The planned number of cycles IS the group size (one payout per member), so
    // the two always change together, in this one statement. (Changing only
    // max_members left a group planning the old number of cycles.) Financial
    // fields are only reachable while forming (checked above), and the update is
    // conditional on the status we read, so a group that activates meanwhile is
    // never edited and a committed schedule is never rewritten.
    if (updates.max_members !== undefined) updates.total_cycles_planned = updates.max_members;
    updates.updated_at = new Date().toISOString();

    const { data: updatedRows, error: updateError } = await supabase
      .from("groups")
      .update(updates)
      .eq("id", groupId)
      .eq("status", group.status)
      .select("id");

    if (updateError) {
      res.status(500).json({ error: `Failed to update group: ${updateError.message}` });
      return;
    }
    if (!updatedRows || updatedRows.length === 0) {
      res.status(409).json({ error: "The group changed while you were editing it. Please refresh and try again." });
      return;
    }

    res.json({ success: true, groupId, updated: Object.keys(updates), message: "Group settings updated" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to update group") });
  }
});

// ─── Inviting members ─────────────────────────────────────────────────────────
// A leader invites people ONLY with the group's invitation link (see the routes below and
// lib/groupInvitationLinks.ts). There is deliberately no route that invites a person by phone number:
// it would need a lookup of who is registered, and the product does not invite that way.

// ─── POST /groups/:groupId/invite-link/regenerate ────────────────────────────
// Leader-only. Invalidates the old shareable link — plain overwrite, no
// separate revocation table needed since /groups/join looks up the current
// invite_code column directly.
router.post("/:groupId/invite-link/regenerate", ...sensitiveActionGuards, async (req, res) => {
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
    res.status(500).json({ error: safeClientMessage(err, "Failed to regenerate invite link") });
  }
});

// ─── POST /groups/:groupId/renew ─────────────────────────────────────────────
// Leader-only. Reopens a COMPLETED group for another rotation (lib/groupRenewal.ts):
// members re-confirm by accepting a pending invitation, then the ordinary
// activation ranks them on the latest trust data. Off until approved.
router.post("/:groupId/renew", ...sensitiveActionGuards, async (req, res) => {
  if (!ENABLE_GROUP_RENEWAL) {
    res.status(404).json({ error: "Renewing a group isn't available yet.", code: "GROUP_RENEWAL_DISABLED" });
    return;
  }
  const result = await renewGroup({ groupId: String(req.params.groupId), leaderUserId: req.userId });
  if (!result.ok) { res.status(result.httpStatus).json({ error: result.error, code: result.code, ...(result.problems ? { problems: result.problems } : {}) }); return; }
  res.status(result.replay ? 200 : 201).json({ success: true, rotationNumber: result.rotationNumber, startCycle: result.startCycle, invited: result.invited, replay: result.replay });
});

// ─── The group's invitation link (leader-only; see lib/groupInvitationLinks.ts) ──
// One reusable link per group, valid for 24 hours. POST generates it, and generating again
// replaces it (the old link stops working): that is how a leader "regenerates". The raw link is
// returned only here, once; only its hash is stored.
router.post("/:groupId/invitation-links", blockIfInvitationsDisabled, ...sensitiveActionGuards, async (req, res) => {
  const result = await createInvitationLink({ groupId: String(req.params.groupId), leaderUserId: req.userId });
  if (!result.ok) { res.status(result.httpStatus).json({ error: result.error, code: result.code }); return; }
  res.status(201).json({ success: true, token: result.token, path: result.path, expiresAt: result.expiresAt, maxAdmissions: result.maxAdmissions });
});

// What the leader's screen shows about the current link (never the link itself).
router.get("/:groupId/invitation-link", blockIfInvitationsDisabled, requireBoundPhoneForReads, async (req, res) => {
  const result = await getInvitationLinkStatus({ groupId: String(req.params.groupId), leaderUserId: req.userId });
  if (!result.ok) { res.status(result.httpStatus).json({ error: result.error, code: result.code }); return; }
  res.json({ success: true, state: result.state, link: result.link ?? null });
});

router.post("/:groupId/invitation-links/revoke", blockIfInvitationsDisabled, async (req, res) => {
  const result = await revokeInvitationLinks({ groupId: String(req.params.groupId), leaderUserId: req.userId });
  if (!result.ok) { res.status(result.httpStatus).json({ error: result.error, code: result.code }); return; }
  res.json({ success: true, revoked: result.revoked });
});

router.post("/:groupId/invitations/:memberId/cancel", blockIfInvitationsDisabled, async (req, res) => {
  const result = await cancelPendingInvitation({ groupId: String(req.params.groupId), memberId: String(req.params.memberId), leaderUserId: req.userId });
  if (!result.ok) { res.status(result.httpStatus).json({ error: result.error, code: result.code }); return; }
  res.json({ success: true });
});

// The signed-in user redeems a link they opened (right away, or after signing in
// or registering). Creates their PENDING invitation; they accept it explicitly.
router.post("/invite-links/redeem", blockIfInvitationsDisabled, async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  const result = await redeemInvitationLink({ token, userId: req.userId });
  if (!result.ok) { res.status(result.httpStatus).json({ error: result.error, code: result.code }); return; }
  res.status(result.replay ? 200 : 201).json({ success: true, memberId: result.memberId, groupId: result.groupId, groupName: result.groupName, replay: result.replay });
});

// ─── GET /groups/invite/:code/preview ─────────────────────────────────────────
// Any authenticated user — this is what a tapped invite link resolves to before
// joining. Deliberately minimal (not the full GET /:groupId payload, which
// 403s non-members and exposes financials).
router.get("/invite/:code/preview", async (req, res) => {
  const { code } = req.params;

  try {
    // A leader invitation link (random token). Previewing never binds the link.
    const linked = await previewInvitationLink(code);
    if (linked.ok) {
      res.json({ success: true, ...linked.preview });
      return;
    }
    if (linked.code !== "INVALID_LINK") {
      res.status(linked.httpStatus).json({ error: linked.error, code: linked.code });
      return;
    }
    // Not a link token. The old group-wide invite code only resolves while
    // self-service joining is on; otherwise it reveals nothing.
    if (!ENABLE_PUBLIC_GROUP_JOINING) {
      res.status(404).json({ error: "Invalid invitation link" });
      return;
    }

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

    let leaderName = "Chiuba group leader";
    let leaderAvatarUrl: string | null = null;
    if (leaderMember) {
      const { data: leaderProfile } = await supabase
        .from("profiles")
        .select("full_name, profile_image_url")
        .eq("user_id", leaderMember.user_id)
        .maybeSingle();
      leaderName = leaderProfile?.full_name ?? leaderName;
      leaderAvatarUrl = leaderProfile?.profile_image_url ?? null;
    }

    res.json({
      success: true,
      groupName: group.name,
      leaderName,
      leaderAvatarUrl,
      memberCount: group.current_member_count ?? 0,
      maxMembers: group.max_members,
      status: group.status,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch invitation") });
  }
});

// ─── GET /groups/invites/mine ─────────────────────────────────────────────────
// Lists the current user's pending ("invited") invitations across all groups.
router.get("/invites/mine", blockIfInvitationsDisabled, async (req, res) => {
  try {
    const { data: invites, error } = await supabase
      .from("group_members")
      .select("id, group_id, user_id, status, joined_at, migration_checkpoint_id")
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
      .select("id, name, location, contribution_amount, contribution_frequency, total_cycles_planned, start_date, payout_order_type, max_members, current_member_count")
      .in("id", groupIds);

    const groupsById = new Map((groupsData ?? []).map(g => [g.id, g]));

    // The name shown is the group's CURRENT leader (not whoever created it, who may have handed leadership on).
    const { data: leaderRows } = await supabase
      .from("group_members")
      .select("group_id, user_id")
      .in("group_id", groupIds)
      .eq("role", "leader")
      .eq("status", "active");
    const leaderUserByGroup = new Map((leaderRows ?? []).map(r => [r.group_id, r.user_id]));
    const { data: leaderProfiles } = await supabase
      .from("profiles")
      .select("user_id, full_name, profile_image_url")
      .in("user_id", [...new Set([...leaderUserByGroup.values()])]);
    const leaderById = new Map((leaderProfiles ?? []).map(p => [p.user_id, p]));

    const invitesOut = [];
    for (const invite of invites) {
      const group = groupsById.get(invite.group_id);
      const leader = leaderById.get(leaderUserByGroup.get(invite.group_id) ?? "");
      // An invitation made through a link is only acceptable while that link is open; say so rather than
      // showing an Accept button that can only fail.
      const access = await invitationAccess({ id: invite.id, group_id: invite.group_id, user_id: invite.user_id, status: invite.status, joined_at: invite.joined_at ?? null, migration_checkpoint_id: invite.migration_checkpoint_id ?? null });
      const memberCount = group?.current_member_count ?? 0;
      invitesOut.push({
        id: invite.id,
        groupId: invite.group_id,
        groupName: group?.name ?? "A Chiuba group",
        location: group?.location ?? "",
        contributionAmount: group?.contribution_amount ?? 0,
        frequency: group?.contribution_frequency ?? "",
        totalCycles: group?.total_cycles_planned ?? null,
        startDate: group?.start_date ?? null,
        payoutOrder: group?.payout_order_type ?? null,
        maxMembers: group?.max_members ?? null,
        memberCount,
        spotsLeft: group?.max_members != null ? Math.max(0, group.max_members - memberCount) : null,
        invitedByName: leader?.full_name ?? "The group leader",
        invitedByAvatarUrl: leader?.profile_image_url ?? null,
        canAccept: access.open,
        ...(access.open ? {} : { closedCode: access.code, closedReason: access.error }),
      });
    }

    res.json({ success: true, invites: invitesOut });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch invitations") });
  }
});

// ─── POST /groups/invites/:memberId/accept ───────────────────────────────────
router.post("/invites/:memberId/accept", blockIfInvitationsDisabled, ...sensitiveActionGuards, async (req, res) => {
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
      .select("id, name")
      .eq("id", member.group_id)
      .single();

    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    // Accepting is an admission like any other: group status, capacity, the
    // Emergency Fund debt gate and the membership limit are all enforced, and
    // the flip to active happens atomically (see lib/groupAdmission.ts). For an invitation
    // made through the group's link, the link must still be open and a use of it is claimed
    // first (lib/groupInvitationLinks.ts acceptInvitation).
    const admission = await acceptInvitation({ memberId: String(memberId), userId: req.userId });
    if (!admission.ok) {
      res.status(admission.httpStatus).json({ error: admission.error, code: admission.code });
      return;
    }

    await emitEvent({
      eventType: "group_joined",
      aggregateId: group.id,
      aggregateType: "group",
      payload: { groupId: group.id, userId: req.userId, memberId, groupName: group.name },
      initiatedBy: req.userId,
      source: "groups",
    });

    // GS-31 — fan out to existing active members, same as the invite-code join path.
    const { data: existingMembersOnAccept } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", group.id)
      .eq("status", "active")
      .neq("user_id", req.userId);

    for (const existing of existingMembersOnAccept ?? []) {
      await emitEvent({
        eventType: "group_member_joined",
        aggregateId: existing.user_id,
        aggregateType: "user",
        payload: { groupId: group.id, groupName: group.name, newMemberUserId: req.userId },
        initiatedBy: req.userId,
        source: "groups",
      }).catch(err => console.error("[EVENTS] group_member_joined failed:", (err as Error).message));
    }

    triggerGroupHealth(group.id).catch(err => {
      console.error("[GROUP_HEALTH] invite-accept trigger failed:", (err as Error).message);
    });
    // Immediate Trust Engine recalculation (Item 5) — same "member joins" case as POST /join.
    triggerGroupBehavior(req.userId).catch(err => {
      console.error("[GROUP_BEHAVIOR] invite-accept trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId: group.id, groupName: group.name, message: "Joined group successfully" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to accept invitation") });
  }
});

// ─── POST /groups/invites/:memberId/decline ──────────────────────────────────
router.post("/invites/:memberId/decline", blockIfInvitationsDisabled, async (req, res) => {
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
    res.status(500).json({ error: safeClientMessage(err, "Failed to decline invitation") });
  }
});

// ─── Group Join Request workflow (GS-39/GS-40) ────────────────────────────────
// Same invite-code discovery mechanism as POST /join — the difference is
// this path doesn't join immediately, it waits for the leader to approve.
// Mirrors the leader-invite/accept/decline routes above exactly (same
// leader-only check shape, same "delete the row" on decline), just with the
// approval direction reversed: here the LEADER is the one who must act, so
// group_members gets a distinct 'requested' status rather than reusing
// 'invited' (see 20260901_group_join_requests.sql for why that would have
// been ambiguous).

// ─── POST /groups/join-request ────────────────────────────────────────────────
router.post("/join-request", blockIfPublicJoiningDisabled, requireRecoveryContact, ...sensitiveActionGuards, async (req, res) => {
  const { inviteCode } = req.body;

  if (!inviteCode) {
    res.status(400).json({ error: "inviteCode is required" });
    return;
  }

  try {
    const { data: group, error: groupError } = await supabase
      .from("groups")
      .select("id, name, status, current_member_count, max_members")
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

    let joinRule;
    try { joinRule = await enforceRulesRecorded(req.userId, "group_join", { groupId: group.id }, { requestKey: reqKey(req), process: "routes/groups.ts POST /join-request", decisionType: "group_join_eligibility" }); }
    catch (snapErr) { if (snapErr instanceof DecisionSnapshotError) { snapshotUnavailable(res); return; } throw snapErr; }
    if (!joinRule.allowed) {
      res.status(403).json({ error: joinRule.reason, decision: joinRule.decision });
      return;
    }

    const { data: existingMember } = await supabase
      .from("group_members")
      .select("id, status")
      .eq("group_id", group.id)
      .eq("user_id", req.userId)
      .maybeSingle();

    if (existingMember && existingMember.status !== "left" && existingMember.status !== "removed") {
      res.status(400).json({ error: "You already have a pending request, invitation, or membership in this group" });
      return;
    }

    // (group, person) is unique in the database: someone who left or was removed earlier
    // keeps their row, so a new request reuses it rather than inserting a second.
    const memberId = existingMember ? existingMember.id : uuidv4();
    const { error: insertError } = existingMember
      ? await supabase.from("group_members").update({ status: "requested", left_at: null, removed_at: null, removal_reason: null }).eq("id", existingMember.id)
      : await supabase.from("group_members").insert({
          id: memberId,
          group_id: group.id,
          user_id: req.userId,
          role: "member",
          status: "requested",
        });
    if (insertError) {
      res.status(500).json({ error: `Failed to submit join request: ${insertError.message}` });
      return;
    }

    await emitEvent({
      eventType: "group_join_requested",
      aggregateId: req.userId,
      aggregateType: "user",
      payload: { groupId: group.id, groupName: group.name },
      initiatedBy: req.userId,
      source: "groups",
    });

    res.status(201).json({ success: true, groupId: group.id, groupName: group.name, memberId, message: "Join request sent to the group leader" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to submit join request") });
  }
});

// ─── GET /groups/:groupId/join-requests ───────────────────────────────────────
// Leader-only. No notification exists for "a request just arrived" (the
// Canonical Registry has no such event for the leader) — this list is how
// they actually find out.
router.get("/:groupId/join-requests", requireBoundPhoneForReads, async (req, res) => {
  const { groupId } = req.params;

  try {
    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .single();

    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can view join requests" });
      return;
    }

    const { data: requests, error } = await supabase
      .from("group_members")
      .select("id, user_id, created_at")
      .eq("group_id", groupId)
      .eq("status", "requested");
    if (error) throw error;

    const userIds = (requests ?? []).map(r => r.user_id);
    const { data: profiles } = userIds.length
      ? await supabase.from("profiles").select("user_id, full_name, profile_image_url").in("user_id", userIds)
      : { data: [] as { user_id: string; full_name: string | null; profile_image_url: string | null }[] };
    const profileById = new Map((profiles ?? []).map(p => [p.user_id, p]));

    res.json({
      success: true,
      requests: (requests ?? []).map(r => ({
        memberId: r.id,
        userId: r.user_id,
        fullName: profileById.get(r.user_id)?.full_name ?? "A Chiuba user",
        avatarUrl: profileById.get(r.user_id)?.profile_image_url ?? null,
        requestedAt: r.created_at,
      })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch join requests") });
  }
});

// ─── POST /groups/join-requests/:memberId/approve ─────────────────────────────
router.post("/join-requests/:memberId/approve", blockIfPublicJoiningDisabled, ...sensitiveActionGuards, async (req, res) => {
  const { memberId } = req.params;

  try {
    const { data: member } = await supabase
      .from("group_members")
      .select("id, group_id, user_id, status")
      .eq("id", memberId)
      .single();

    if (!member || member.status !== "requested") {
      res.status(404).json({ error: "Join request not found or no longer pending" });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", member.group_id)
      .eq("user_id", req.userId)
      .single();
    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can approve join requests" });
      return;
    }

    const { data: group } = await supabase
      .from("groups")
      .select("id, name")
      .eq("id", member.group_id)
      .single();
    if (!group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }

    // Same admission step as invitation-accept: the requester's rules are
    // re-checked now (their situation may have changed since they asked), and
    // status, capacity and the membership limit hold atomically.
    const admission = await admitPendingMember({ memberId: String(memberId), userId: member.user_id });
    if (!admission.ok) {
      res.status(admission.httpStatus).json({ error: admission.error, code: admission.code });
      return;
    }

    await emitEvent({
      eventType: "group_joined",
      aggregateId: group.id,
      aggregateType: "group",
      payload: { groupId: group.id, userId: member.user_id, memberId, groupName: group.name },
      initiatedBy: req.userId,
      source: "groups",
    });

    // GS-40 — resolved (approved), to the requester.
    await emitEvent({
      eventType: "group_join_request_resolved",
      aggregateId: member.user_id,
      aggregateType: "user",
      payload: { groupId: group.id, groupName: group.name, decision: "approved", followUp: "Welcome to the group!" },
      initiatedBy: req.userId,
      source: "groups",
    }).catch(err => console.error("[EVENTS] group_join_request_resolved failed:", (err as Error).message));

    // GS-31 — fan out to existing active members, same as the invite-accept path.
    const { data: existingMembersOnApprove } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("group_id", group.id)
      .eq("status", "active")
      .neq("user_id", member.user_id);

    for (const existing of existingMembersOnApprove ?? []) {
      await emitEvent({
        eventType: "group_member_joined",
        aggregateId: existing.user_id,
        aggregateType: "user",
        payload: { groupId: group.id, groupName: group.name, newMemberUserId: member.user_id },
        initiatedBy: req.userId,
        source: "groups",
      }).catch(err => console.error("[EVENTS] group_member_joined failed:", (err as Error).message));
    }

    triggerGroupHealth(group.id).catch(err => {
      console.error("[GROUP_HEALTH] join-request-approve trigger failed:", (err as Error).message);
    });
    triggerGroupBehavior(member.user_id).catch(err => {
      console.error("[GROUP_BEHAVIOR] join-request-approve trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId: group.id, groupName: group.name, message: "Join request approved" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to approve join request") });
  }
});

// ─── POST /groups/join-requests/:memberId/reject ──────────────────────────────
router.post("/join-requests/:memberId/reject", async (req, res) => {
  const { memberId } = req.params;

  try {
    const { data: member } = await supabase
      .from("group_members")
      .select("id, group_id, user_id, status")
      .eq("id", memberId)
      .single();

    if (!member || member.status !== "requested") {
      res.status(404).json({ error: "Join request not found or no longer pending" });
      return;
    }

    const { data: callerMember } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", member.group_id)
      .eq("user_id", req.userId)
      .single();
    if (!callerMember || callerMember.role !== "leader") {
      res.status(403).json({ error: "Only the group leader can reject join requests" });
      return;
    }

    const { data: group } = await supabase.from("groups").select("id, name").eq("id", member.group_id).single();

    await supabase.from("group_members").delete().eq("id", memberId);

    // GS-40 — resolved (declined), to the requester.
    await emitEvent({
      eventType: "group_join_request_resolved",
      aggregateId: member.user_id,
      aggregateType: "user",
      payload: { groupId: member.group_id, groupName: group?.name ?? "the group", decision: "declined", followUp: "Feel free to look for another group that's a good fit." },
      initiatedBy: req.userId,
      source: "groups",
    }).catch(err => console.error("[EVENTS] group_join_request_resolved failed:", (err as Error).message));

    res.json({ success: true, message: "Join request rejected" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to reject join request") });
  }
});

// ─── POST /groups/:groupId/transfer-leadership ───────────────────────────────
// Immediate, no accept/decline step — see docs/GROUP_MANAGEMENT_MODEL.md §5.
router.post("/:groupId/transfer-leadership", ...sensitiveActionGuards, async (req, res) => {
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

    // Emergency Fund Debt Attribution & Recovery — the incoming leader
    // cannot have outstanding Emergency Fund debt anywhere.
    let leadDebtRule;
    try { leadDebtRule = await enforceRulesRecorded(newLeaderUserId, "group_lead_transfer", { groupId }, { requestKey: reqKey(req), process: "routes/groups.ts POST /:groupId/transfer-leadership", decisionType: "leader_transfer_eligibility" }); }
    catch (snapErr) { if (snapErr instanceof DecisionSnapshotError) { snapshotUnavailable(res); return; } throw snapErr; }
    if (!leadDebtRule.allowed) {
      res.status(403).json({ error: leadDebtRule.reason });
      return;
    }

    // Atomic — closes a real gap: the old two-separate-UPDATE version could
    // leave a group with zero leaders if a failure landed between them.
    const { data: transferStatus, error: transferRpcError } = await (supabase as any).rpc(
      "transfer_group_leadership_atomic",
      { p_group_id: groupId, p_from_member_id: callerMember.id, p_to_member_id: targetMember.id }
    );

    if (transferRpcError) {
      console.error("[groups/transfer-leadership] RPC error:", transferRpcError.message);
      if (isLeadershipLimitError(transferRpcError)) {
        // The new leader reached the limit after the pre-check; the hand-over rolled back whole, so leadership is unchanged.
        res.status(409).json({ error: LEADERSHIP_LIMIT_SUCCESSOR() });
        return;
      }
      res.status(500).json({ error: "Failed to transfer leadership" });
      return;
    }
    if (transferStatus !== "ok") {
      res.status(400).json({ error: "Leadership transfer failed — please refresh and try again" });
      return;
    }
    // The former leader's invitation link stops working with their authority.
    await revokeLinksIssuedBy(groupId, req.userId);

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

    // Recompute health whenever group composition/leadership changes
    triggerGroupHealth(groupId).catch(err => {
      console.error("[GROUP_HEALTH] transfer-leadership trigger failed:", (err as Error).message);
    });

    res.json({ success: true, groupId, newLeaderUserId, message: "Leadership transferred" });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to transfer leadership") });
  }
});

// ─── GET /groups/contribution-fee ────────────────────────────────────────────
// Read-only fee preview for the contribution screen — the member must see the
// exact platform fee BEFORE paying (§13: no hidden financial behavior). Reads
// the same calculateFee() the POST /contribute route charges with, so the
// preview can never drift from the real charge. Registered before GET
// /:groupId for the same param-route-ordering reason as /mine and /discover.
router.get("/contribution-fee", async (req, res) => {
  const amount = Number(req.query.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: "A valid amount is required" });
    return;
  }
  try {
    const { feeAmount } = await calculateFee("contribution", amount);
    res.json({ success: true, amount, feeAmount, totalCharge: amount + feeAmount });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to compute fee") });
  }
});

// ─── GET /groups/mine ─────────────────────────────────────────────────────────
// The caller's own active/forming group memberships — resolves "which group
// am I in" for the frontend instead of a hardcoded groupId. Registered
// before GET /:groupId for the same param-route-ordering reason as /discover.
router.get("/mine", requireBoundPhoneForReads, async (req, res) => {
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
    // After a renewal the stored cycle number keeps counting; members see it as
    // "cycle N of M" within the current rotation.
    const rotationInfos = await getRotationInfos(groupIds);

    res.json({
      success: true,
      groups: memberships.map(m => {
        const g = groupsById.get(m.group_id);
        const rot = rotationInfos.get(m.group_id);
        return {
          rotationNumber: rot?.rotationNumber ?? 1,
          cycleInRotation: Math.max(0, (g?.current_cycle ?? 0) - (rot?.startCycle ?? 1) + 1),
          groupId: m.group_id,
          role: m.role,
          membershipStatus: m.status,
          name: g?.name ?? "Chiuba group",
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
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch your groups") });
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
      .select("id, name, location, contribution_amount, contribution_frequency, max_members, current_member_count, start_date, group_health_score, status", { count: "exact" })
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
        // payoutOrderType intentionally not returned here — legacy field,
        // no longer influences any payout decision, and this response's
        // consumer (AvailableGroupsScreen.tsx's DiscoverGroup type) never
        // declared or read it.
        healthScore: g.group_health_score ?? 0,
        status: g.status,
        startDate: g.start_date,
      })),
      pagination: { page, limit, total: count ?? 0, totalPages: Math.ceil((count ?? 0) / limit) },
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch groups") });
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
      .select("user_id, full_name, profile_image_url")
      .in("user_id", memberIds.length > 0 ? memberIds : ["00000000-0000-0000-0000-000000000000"]);
    const profileByUserId = new Map((profiles ?? []).map(p => [p.user_id, p]));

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
        // payoutOrderType: legacy compatibility field only — kept here
        // because GroupDetailsScreen.tsx still renders a "Payout order" row
        // from it. The value no longer influences any payout decision
        // (Payout System item 3); this is display metadata only, and the
        // "Manual (leader assigns)" copy that screen shows for a legacy
        // 'manual' group is no longer literally true — worth a frontend
        // copy fix or removing the row entirely when that screen is next
        // touched, not done here since it wasn't asked for this pass.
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
        fullName: profileByUserId.get(m.user_id)?.full_name ?? "Chiuba member",
        avatarUrl: profileByUserId.get(m.user_id)?.profile_image_url ?? null,
        contributionsMade: m.total_contributions_made ?? 0,
      })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch group preview") });
  }
});

// ─── GET /groups/:groupId/schedule ────────────────────────────────────────────
// Full calendar/payout-schedule view — powers both the payout-schedule list
// and a calendar UI. Member-only, same gate as GET /:groupId.
router.get("/:groupId/schedule", requireBoundPhoneForReads, async (req, res) => {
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

    // Emergency Fund Debt Attribution & Recovery — a cycle is "EF covered"
    // iff at least one debt row was attributed to it (the same real
    // condition reconcileEmergencyFundDebtsForCycle uses to create debt).
    const { data: coveredCycles } = await supabase
      .from("group_emergency_fund_debts")
      .select("cycle_number")
      .eq("group_id", groupId);
    const coveredCycleNumbers = new Set((coveredCycles ?? []).map(d => d.cycle_number));

    res.json({
      success: true,
      groupId,
      schedule: (cycles ?? []).map(c => ({
        cycle: c.cycle_number,
        dueDate: c.due_date,
        graceEndsAt: c.grace_ends_at,
        payoutRecipientUserId: c.payout_recipient_user_id,
        payoutRecipientName: c.payout_recipient_user_id ? (nameByUserId.get(c.payout_recipient_user_id) ?? "Chiuba member") : null,
        payoutPosition: c.payout_position,
        status: c.status,
        isCurrentUser: c.payout_recipient_user_id === req.userId,
        efCovered: coveredCycleNumbers.has(c.cycle_number),
      })),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch schedule") });
  }
});

// ─── GET /groups/:groupId/follow-ups ──────────────────────────────────────────
// Leader-only. The real "who needs my attention" queue — members with
// consecutive_missed_cycles > 0 (Phase 5's missed-contribution detection),
// replacing the mock ACTION_QUEUE. daysOverdue is computed from the current
// cycle's due_date so it stays accurate without a separate counter.
router.get("/:groupId/follow-ups", requireBoundPhoneForReads, async (req, res) => {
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
      .select("user_id, full_name, phone_number, profile_image_url")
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
          name: profile?.full_name ?? "Chiuba member",
          avatarUrl: profile?.profile_image_url ?? null,
          phoneNumber: profile?.phone_number ?? null,
          consecutiveMissed: m.consecutive_missed_cycles,
          daysOverdue,
        };
      }),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch follow-ups") });
  }
});

// ─── GET /groups/:groupId/members/:memberId/history ──────────────────────────
// Cycle-by-cycle contribution history for one member — powers the Follow-Ups
// history modal. Leader-only (same audience as the queue above).
router.get("/:groupId/members/:memberId/history", requireBoundPhoneForReads, async (req, res) => {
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
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch member history") });
  }
});

// ─── GET /groups/:groupId/my-reputation ──────────────────────────────────────
// Group Reputation — strictly (user_id, group_id) scoped member × group
// relationship intelligence. Self-access: any active/former member can see
// their own standing in a group they belong (or belonged) to. Computed live
// from group_cycle_contributions/group_cycles/group_emergency_fund_debts —
// no new table, nothing cached. See lib/groupReputation.ts for the full
// component definitions.
router.get("/:groupId/my-reputation", requireBoundPhoneForReads, async (req, res) => {
  const { groupId } = req.params;

  try {
    const result = await computeGroupReputation(groupId, req.userId);
    if (!result) {
      res.status(404).json({ error: "You are not a member of this group" });
      return;
    }
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to compute group reputation") });
  }
});

// ─── GET /groups/:groupId/members/:memberId/reputation ──────────────────────
// Same computation as /my-reputation, addressable by memberId — for the
// group leader viewing any member's standing (same audience as the
// /history endpoint above), or a member re-confirming their own via their
// own memberId. Never exposes another member's reputation to a non-leader.
router.get("/:groupId/members/:memberId/reputation", requireBoundPhoneForReads, async (req, res) => {
  const { groupId, memberId } = req.params;

  try {
    const { data: targetMember } = await supabase
      .from("group_members")
      .select("user_id")
      .eq("id", memberId)
      .eq("group_id", groupId)
      .single();

    if (!targetMember) {
      res.status(404).json({ error: "Member not found in this group" });
      return;
    }

    const isSelf = targetMember.user_id === req.userId;
    if (!isSelf) {
      const { data: callerMember } = await supabase
        .from("group_members")
        .select("role")
        .eq("group_id", groupId)
        .eq("user_id", req.userId)
        .single();

      if (!callerMember || callerMember.role !== "leader") {
        res.status(403).json({ error: "Only the group leader can view another member's reputation" });
        return;
      }
    }

    const result = await computeGroupReputation(groupId, targetMember.user_id);
    if (!result) {
      res.status(404).json({ error: "Member not found in this group" });
      return;
    }
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to compute group reputation") });
  }
});

// ─── GET /groups/:groupId/emergency-fund ─────────────────────────────────────
// Real fund balance + real ledger history — replaces the "auto-growing pool
// with cycle bonuses" mock concept. This fund exists to cover payout
// shortfalls caused by defaulting members (3% of every contribution funds
// it automatically); there is no member-facing request/bonus mechanism.
router.get("/:groupId/emergency-fund", requireBoundPhoneForReads, async (req, res) => {
  // V1 scope: the Emergency Fund is not part of the product, so its customer view is unavailable while it is off (history and tables are untouched).
  if (!emergencyFundEnabled()) { res.status(404).json({ error: "The Emergency Fund is not available.", code: "EMERGENCY_FUND_NOT_AVAILABLE" }); return; }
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

    // Emergency Fund Debt Attribution & Recovery — additive fields only,
    // everything above this line is unchanged. Every member's debt in this
    // group (leader/all-members view, same "flat aggregate" convention this
    // route already uses for contributions/disbursements), plus the
    // caller's own for a one-round-trip repay flow.
    const { data: debtRows } = await supabase
      .from("group_emergency_fund_debts")
      .select("id, user_id, cycle_number, original_amount, remaining_amount, status, created_at, repaid_at")
      .eq("group_id", groupId)
      .order("created_at", { ascending: false });

    const debtorIds = [...new Set((debtRows ?? []).map(d => d.user_id))];
    const { data: debtorProfiles } = debtorIds.length > 0
      ? await supabase.from("profiles").select("user_id, full_name").in("user_id", debtorIds)
      : { data: [] as { user_id: string; full_name: string | null }[] };
    const nameByUser = new Map((debtorProfiles ?? []).map(p => [p.user_id, p.full_name ?? "Member"]));

    const debts = (debtRows ?? []).map(d => ({
      debtId: d.id,
      userId: d.user_id,
      memberName: nameByUser.get(d.user_id) ?? "Member",
      cycleNumber: d.cycle_number,
      originalAmount: d.original_amount,
      remainingAmount: d.remaining_amount,
      status: d.status,
      createdAt: d.created_at,
      repaidAt: d.repaid_at,
    }));

    // Ownership audit (2026-09-26) — the real, first-class pro-rata
    // attribution (getGroupEmergencyFundOwnership) wired into a real surface
    // for the first time. Additive only: every field above this point is
    // unchanged. Member names resolved the same way `debts` already does
    // above, reusing that same profile lookup rather than a second query.
    const ownershipResult = await getGroupEmergencyFundOwnership(groupId);
    const ownerIds = ownershipResult.members.map(m => m.userId);
    const namesNeeded = ownerIds.filter(id => !nameByUser.has(id));
    if (namesNeeded.length > 0) {
      const { data: extraProfiles } = await supabase.from("profiles").select("user_id, full_name").in("user_id", namesNeeded);
      for (const p of extraProfiles ?? []) nameByUser.set(p.user_id, p.full_name ?? "Member");
    }
    const ownership = {
      efBalance: ownershipResult.efBalance,
      members: ownershipResult.members.map(m => ({
        userId: m.userId,
        memberName: nameByUser.get(m.userId) ?? "Member",
        lifetimeContribution: m.lifetimeContribution,
        shareAmount: m.shareAmount,
        outstandingDebt: m.outstandingDebt,
        isActiveMember: m.isActiveMember,
      })),
      invariantHolds: ownershipResult.invariantHolds,
    };

    res.json({
      success: true,
      groupId,
      balance: efAccount.balance,
      totalContributed: credits.reduce((sum, e) => sum + e.amount, 0),
      totalDisbursed: debits.reduce((sum, e) => sum + e.amount, 0),
      contributions: credits.map(e => ({ amount: e.amount, description: e.description, createdAt: e.created_at })),
      disbursements: debits.map(e => ({ amount: e.amount, description: e.description, createdAt: e.created_at })),
      debts,
      myOutstandingDebts: debts.filter(d => d.userId === req.userId && d.status !== "repaid"),
      ownership,
      myOwnership: ownership.members.find(m => m.userId === req.userId) ?? null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch emergency fund") });
  }
});

// ─── POST /groups/:groupId/emergency-fund/repay ──────────────────────────────
// Member-initiated only, never automatic — settling Emergency Fund debt
// early, before it would otherwise be deducted from a future payout.
//
// Deliberately has no active-group-membership check (confirmed 2026-09-26
// audit, unchanged here) — voluntarilyRepayDebt() below only verifies
// debt.user_id === the caller. This is intentional, not an oversight: a
// removed/former member's debt survives their exit untouched (ownership
// forfeits on exit, debt never does — see groupOwnership.ts), and automatic
// payout-deduction recovery structurally can never reach them again once
// they're excluded from payout ranking. Voluntary repayment via this route
// is the only recovery path left open to them, so it must keep working
// after removal — do not add a membership gate here.
router.post("/:groupId/emergency-fund/repay", auditMoneyMovement("emergency_fund_repayment"), blockDuringMaintenance, requireBoundDevice, requirePinVerified, requireDeviceSignature, async (req, res) => {
  const { debtId, amount, idempotencyKey: clientIdempotencyKey } = req.body;

  if (!debtId || !amount || typeof amount !== "number" || amount <= 0) {
    res.status(400).json({ error: "debtId and a valid amount are required" });
    return;
  }

  const idempotencyKey = resolveIdempotencyKey({ clientKey: clientIdempotencyKey, route: "groups.emergencyFundRepay", userId: req.userId });
  const result = await voluntarilyRepayDebt({ userId: req.userId, debtId, amount, idempotencyKey });

  if (!result.ok) {
    if (result.httpStatus === 202) {
      // Outcome not yet known (the answer was lost): nothing was repeated, the ledger will decide.
      res.status(202).json({ success: true, status: "processing", message: result.error });
      return;
    }
    res.status(result.httpStatus).json({ error: result.error });
    return;
  }

  res.json({
    success: true,
    transactionId: result.transactionId,
    reference: result.reference,
    idempotentReplay: result.idempotentReplay,
    appliedAmount: result.appliedAmount,
    remainingAmount: result.remainingAmount,
    status: result.status,
  });
});

// ─── GET /groups/:groupId ─────────────────────────────────────────────────────
router.get("/:groupId", requireBoundPhoneForReads, async (req, res) => {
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
      .select("id, user_id, role, status, payout_position, total_contributions_made, total_amount_contributed, payout_collected, joined_at")
      .eq("group_id", groupId)
      .neq("status", "left");

    const memberUserIds = (members ?? []).map(m => m.user_id);
    const { data: memberProfiles } = await supabase
      .from("profiles")
      .select("user_id, full_name, profile_image_url")
      .in("user_id", memberUserIds.length > 0 ? memberUserIds : ["00000000-0000-0000-0000-000000000000"]);
    const profileByUserId = new Map((memberProfiles ?? []).map(p => [p.user_id, p]));

    const poolAccount = await getGroupPoolAccount(groupId);
    const efAccountForBalance = await getGroupEmergencyFundAccount(groupId);

    // Emergency Fund Debt Attribution & Recovery — per-member outstanding
    // debt in this group, the direct parallel to poolBalance above.
    const { data: memberDebtRows } = await supabase
      .from("group_emergency_fund_debts")
      .select("user_id, remaining_amount")
      .eq("group_id", groupId)
      .neq("status", "repaid");
    const outstandingByUser = new Map<string, number>();
    for (const d of memberDebtRows ?? []) {
      outstandingByUser.set(d.user_id, (outstandingByUser.get(d.user_id) ?? 0) + (d.remaining_amount ?? 0));
    }
    const totalOutstandingEfDebt = [...outstandingByUser.values()].reduce((sum, v) => sum + v, 0);

    const rotationInfo = (await getRotationInfos([groupId])).get(groupId);
    res.json({
      success: true,
      group: {
        ...group,
        rotationNumber: rotationInfo?.rotationNumber ?? 1,
        cycleInRotation: Math.max(0, (group.current_cycle ?? 0) - (rotationInfo?.startCycle ?? 1) + 1),
        poolBalance: poolAccount?.balance ?? 0,
        efBalance: efAccountForBalance?.balance ?? 0,
        efOutstandingDebt: totalOutstandingEfDebt,
      },
      members: (members ?? []).map(m => ({
        ...m,
        fullName: profileByUserId.get(m.user_id)?.full_name ?? "Chiuba member",
        avatarUrl: profileByUserId.get(m.user_id)?.profile_image_url ?? null,
        outstandingEfDebt: outstandingByUser.get(m.user_id) ?? 0,
      })),
      yourRole: callerMember.role,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch group") });
  }
});

// ── EXISTING-GROUP MIGRATION — member confirmation (Phase 2/4) ───────────────
// docs/MIGRATION_MEMBER_WORKFLOW.md. Every query below is scoped by
// req.userId, the authenticated caller — never a client-supplied id — so a
// member can only ever read or act on their own claim, never another
// member's or the leader's. No admin override exists on this path.

router.get("/migration-confirmation/:checkpointId", async (req, res) => {
  try {
    const claim = await getOwnClaim(req.userId, req.params.checkpointId);
    if (!claim) {
      res.status(404).json({ error: "No migration claim found for you on this group" });
      return;
    }
    res.json({ success: true, claim });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch migration claim") });
  }
});

// W33 (founder-approved): confirming a migrated claim activates the member and commits them to the group's obligations, so it carries the same sensitive-action guards as join and accept (bound phone, server PIN, signature, 15-minute PIN).
router.post("/migration-confirmation/:checkpointId/confirm", ...sensitiveActionGuards, async (req, res) => {
  const result = await confirmOwnClaim(req.userId, req.params.checkpointId);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ success: true });
});

router.post("/migration-confirmation/:checkpointId/dispute", async (req, res) => {
  const { note } = req.body as { note?: string };
  if (!note) {
    res.status(400).json({ error: "note is required to explain the dispute" });
    return;
  }
  const result = await disputeOwnClaim(req.userId, req.params.checkpointId, note);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ success: true });
});

export default router;
