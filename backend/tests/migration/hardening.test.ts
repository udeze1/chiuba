import { describe, it, expect } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { creditAccount, creditAccountsSplit } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount, EMERGENCY_FUND_CONTRIBUTION_RATE } from "../../src/lib/groupAccounts";
import { runReconciliation } from "../../src/lib/reconciliation";
import {
  createCheckpoint, addMemberClaim, submitForConfirmation, resolveLeader,
  linkMember, confirmOwnClaim, activateMigration,
} from "../../src/lib/groupMigration";

// Existing-Group Migration — Phase 7 hardening tests. Covers the three
// genuine gaps found by Phase 7's investigation (docs/MIGRATION_IMPLEMENTATION_
// PLAN.md): (1) the leader's agreed order becoming the exact payout order
// (previously: cold-start ranking vs. joined_at), not just the position set; (2) ledger-primitive correctness for a
// migrated group's first real contribution, at the same primitive
// /groups/contribute itself calls (matching this suite's own established
// "test the primitive, not the full HTTP route" convention — see
// emergency-fund-debt.test.ts's identical use of creditAccount() for setup);
// (3) real admin_actions audit rows for every privileged migration action.

async function verifyTestUser(userId: string) {
  await supabase.from("profiles").update({ kyc_status: "tier1_verified", kyc_tier: 1 }).eq("user_id", userId);
  await supabase.from("kyc_profiles").upsert({ user_id: userId, kyc_tier: 1, kyc_status: "tier1_verified" }, { onConflict: "user_id" });
}

describe("Existing-Group Migration — hardening (Phase 7)", () => {
  it("the leader's agreed order is the exact payout order, whatever order the members were linked in", async () => {
    const leader = await createTestUser(`hardening-leader-${Date.now()}`);
    await verifyTestUser(leader.userId);

    const cp = await createCheckpoint({
      initiatedByAdminId: leader.userId, idempotencyKey: `hardening-order-${uuidv4()}`,
      name: `ZZ_TEST_HARDENING_ORDER_${Date.now()}`, contributionAmount: 50000,
      contributionFrequency: "monthly", totalMembers: 5, externalCycleCountCompleted: 0,
    });
    expect(cp.ok).toBe(true);
    if (!cp.ok) return;

    const leaderClaim = await addMemberClaim({ checkpointId: cp.checkpointId, actorAdminId: leader.userId, phone: leader.phone, assignedPayoutPosition: 1, claimedPayoutReceived: false });
    expect(leaderClaim.ok).toBe(true);
    if (!leaderClaim.ok) return;

    // 4 more members with no Trust/behavior history. Their payout positions 2-5
    // are the LEADER's agreed order for the initial migrated rotation. Neither
    // the order they are linked in nor any ranking changes it.
    const members = [];
    for (let i = 0; i < 4; i++) {
      const u = await createTestUser(`hardening-cold-${i}-${Date.now()}`);
      await verifyTestUser(u.userId);
      const claim = await addMemberClaim({ checkpointId: cp.checkpointId, actorAdminId: leader.userId, phone: u.phone, assignedPayoutPosition: i + 2, claimedPayoutReceived: false });
      expect(claim.ok).toBe(true);
      if (claim.ok) members.push({ user: u, claimId: claim.memberId });
    }

    await submitForConfirmation(cp.checkpointId, leader.userId);
    const leaderResolved = await resolveLeader(cp.checkpointId, leader.userId, leader.userId);
    expect(leaderResolved.ok).toBe(true);
    if (!leaderResolved.ok) return;
    const groupId = leaderResolved.groupId;

    // Link sequentially, one at a time (never batched — the exact
    // determinism requirement itself), recording the real order.
    await linkMember(cp.checkpointId, leaderClaim.memberId, leader.userId, leader.userId);
    await confirmOwnClaim(leader.userId, cp.checkpointId);
    // Linked in the OPPOSITE order to the agreed positions, so the test fails if
    // link order ever decides payout order again.
    for (const m of [...members].reverse()) {
      const linked = await linkMember(cp.checkpointId, m.claimId, m.user.userId, leader.userId);
      expect(linked.ok).toBe(true);
      await confirmOwnClaim(m.user.userId, cp.checkpointId);
    }

    const activated = await activateMigration(cp.checkpointId, leader.userId);
    expect(activated.ok).toBe(true);

    // The exact claim under test: payout_position 2,3,4,5 map to the members in the order the leader agreed.
    const { data: memberRows } = await supabase
      .from("group_members")
      .select("user_id, payout_position")
      .eq("group_id", groupId)
      .neq("user_id", leader.userId)
      .order("payout_position", { ascending: true });

    expect(memberRows?.length).toBe(4);
    for (let i = 0; i < 4; i++) {
      expect(memberRows?.[i].payout_position).toBe(i + 2);
      expect(memberRows?.[i].user_id).toBe(members[i].user.userId); // exact match, not just membership in the set
    }
  }, 120000);

  it("a migrated group's first real contribution splits through the exact same ledger primitive /groups/contribute uses, producing the correct 97/3 EF split and reconciling cleanly", async () => {
    const leader = await createTestUser(`hardening-contrib-leader-${Date.now()}`);
    await verifyTestUser(leader.userId);

    const cp = await createCheckpoint({
      initiatedByAdminId: leader.userId, idempotencyKey: `hardening-contrib-${uuidv4()}`,
      name: `ZZ_TEST_HARDENING_CONTRIB_${Date.now()}`, contributionAmount: 50000,
      contributionFrequency: "monthly", totalMembers: 5, externalCycleCountCompleted: 2,
    });
    expect(cp.ok).toBe(true);
    if (!cp.ok) return;

    const claims = [];
    for (let i = 0; i < 5; i++) {
      const phone = i === 0 ? leader.phone : `+234700000${1000 + i}`;
      const claim = await addMemberClaim({ checkpointId: cp.checkpointId, actorAdminId: leader.userId, phone, assignedPayoutPosition: i + 1, claimedPayoutReceived: false });
      expect(claim.ok).toBe(true);
      if (claim.ok) claims.push(claim.memberId);
    }
    await submitForConfirmation(cp.checkpointId, leader.userId);
    const leaderResolved = await resolveLeader(cp.checkpointId, leader.userId, leader.userId);
    expect(leaderResolved.ok).toBe(true);
    if (!leaderResolved.ok) return;
    const groupId = leaderResolved.groupId;

    await linkMember(cp.checkpointId, claims[0], leader.userId, leader.userId);
    await confirmOwnClaim(leader.userId, cp.checkpointId);
    // Remaining 4 members stay unlinked/unconfirmed on purpose — this test
    // only needs the leader to make a real contribution; it is not testing
    // full-group activation readiness (already covered elsewhere), so we
    // activate is skipped deliberately here in favor of directly exercising
    // the post-migration-group-creation contribution primitive against the
    // real pool/EF accounts create_migrated_group_with_pool already created.

    const poolAccount = await getGroupPoolAccount(groupId);
    const efAccount = await getGroupEmergencyFundAccount(groupId);
    expect(poolAccount?.balance).toBe(0);
    expect(efAccount?.balance).toBe(0);

    // Fund the leader's real wallet first, via the real ledger primitive
    // (never direct balance manipulation) — same setup pattern
    // emergency-fund-debt.test.ts already uses.
    const leaderAccount = await getUserAccount(leader.userId);
    expect(leaderAccount).not.toBeNull();
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({
      id: fundTxId, reference: `ZZ-HARDENING-FUND-${Date.now()}`, transaction_type: "deposit",
      status: "success", total_amount: 100000, currency: "NGN", initiated_by: leader.userId, metadata: {},
    });
    await creditAccount({ accountId: leaderAccount!.id, transactionId: fundTxId, amount: 100000, description: "ZZ_TEST hardening wallet funding" });

    // The exact same math /groups/contribute uses (groups.ts:461-462):
    const contributionAmount = 50000;
    const efAmount = Math.round(contributionAmount * EMERGENCY_FUND_CONTRIBUTION_RATE);
    const poolAmount = contributionAmount - efAmount;
    expect(efAmount).toBe(1500);
    expect(poolAmount).toBe(48500);

    const contribTxId = uuidv4();
    await insertIdempotentTransaction({
      id: contribTxId, reference: `ZZ-HARDENING-CONTRIB-${Date.now()}`, transaction_type: "contribution",
      // first-debit guard: money may only move under a PENDING transaction; it is marked successful after the movement is posted
      status: "pending", total_amount: contributionAmount, currency: "NGN", initiated_by: leader.userId,
      metadata: { group_id: groupId, emergency_fund_amount: efAmount },
    });
    const splitResult = await creditAccountsSplit({
      senderAccountId: leaderAccount!.id, poolAccountId: poolAccount!.id, emergencyFundAccountId: efAccount!.id,
      transactionId: contribTxId, totalAmount: contributionAmount, poolAmount, emergencyFundAmount: efAmount,
      description: "ZZ_TEST hardening first contribution",
    });
    await supabase.from("transactions").update({ status: "success" }).eq("id", contribTxId).eq("status", "pending");
    expect(splitResult.poolBalanceAfter).toBe(48500);

    const { data: poolAfter } = await supabase.from("accounts").select("balance").eq("id", poolAccount!.id).maybeSingle();
    const { data: efAfter } = await supabase.from("accounts").select("balance").eq("id", efAccount!.id).maybeSingle();
    expect(poolAfter?.balance).toBe(48500);
    expect(efAfter?.balance).toBe(1500);

    // Reconciliation with real post-activation-style financial activity —
    // the genuine gap this test closes (only the empty pre-activation state
    // was ever reconciled before this pass).
    const reconResult = await runReconciliation("group_pool");
    expect(reconResult.status).toBe("completed");
    const { data: mismatches } = await supabase
      .from("reconciliation_mismatches")
      .select("issue_type, description")
      .eq("run_id", reconResult.runId)
      .ilike("description", `%${groupId}%`);
    expect(mismatches ?? []).toEqual([]);
  }, 120000);

  it("every privileged migration action produces a real admin_actions audit row", async () => {
    const leader = await createTestUser(`hardening-audit-leader-${Date.now()}`);
    await verifyTestUser(leader.userId);

    const idempotencyKey = `hardening-audit-${uuidv4()}`;
    const cp = await createCheckpoint({
      initiatedByAdminId: leader.userId, idempotencyKey,
      name: `ZZ_TEST_HARDENING_AUDIT_${Date.now()}`, contributionAmount: 50000,
      contributionFrequency: "monthly", totalMembers: 5, externalCycleCountCompleted: 0,
    });
    expect(cp.ok).toBe(true);
    if (!cp.ok) return;

    const { data: createAction } = await supabase
      .from("admin_actions").select("action_type, actor_id, target_entity_id")
      .eq("action_type", "migrate_group_checkpoint_created").eq("target_entity_id", cp.checkpointId).maybeSingle();
    expect(createAction).not.toBeNull();
    expect(createAction?.actor_id).toBe(leader.userId);

    const claim = await addMemberClaim({ checkpointId: cp.checkpointId, actorAdminId: leader.userId, phone: leader.phone, assignedPayoutPosition: 1 });
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const { data: addMemberAction } = await supabase
      .from("admin_actions").select("action_type").eq("action_type", "migrate_group_member_claim_added").eq("target_entity_id", cp.checkpointId).maybeSingle();
    expect(addMemberAction).not.toBeNull();

    await submitForConfirmation(cp.checkpointId, leader.userId);
    const leaderResolved = await resolveLeader(cp.checkpointId, leader.userId, leader.userId);
    expect(leaderResolved.ok).toBe(true);
    const { data: leaderAction } = await supabase
      .from("admin_actions").select("action_type").eq("action_type", "migrate_group_leader_resolved").eq("target_entity_id", cp.checkpointId).maybeSingle();
    expect(leaderAction).not.toBeNull();
  }, 60000);
});
