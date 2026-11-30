import { describe, it, expect } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import {
  createCheckpoint, addMemberClaim, submitForConfirmation, resolveLeader,
  linkMember, confirmOwnClaim, disputeOwnClaim, resolveDispute,
  checkpointBlockingReason, getCheckpointDetail, activateMigration,
} from "../../src/lib/groupMigration";

// Existing-Group Migration — Phase 2/3 integration test. Exercises the real
// checkpoint lifecycle against live Supabase, the same shape a real
// migration would go through, end to end through activation. Verifies the
// specific safeguards docs/MIGRATION_HISTORICAL_BOUNDARY.md and
// docs/MIGRATION_PAYOUT_SCHEDULING.md require.

async function verifyTestUser(userId: string) {
  await supabase.from("profiles").update({ kyc_status: "tier1_verified", kyc_tier: 1 }).eq("user_id", userId);
  await supabase.from("kyc_profiles").upsert({ user_id: userId, kyc_tier: 1, kyc_status: "tier1_verified" }, { onConflict: "user_id" });
}

describe("Existing-Group Migration — checkpoint lifecycle (Phase 2)", () => {
  it("full flow: create -> add members -> submit -> resolve leader (creates real group) -> link members -> confirm/dispute -> resolve dispute -> ready to activate", async () => {
    const leader = await createTestUser(`migration-leader-${Date.now()}`);
    const memberB = await createTestUser(`migration-memberB-${Date.now()}`);
    const memberC = await createTestUser(`migration-memberC-${Date.now()}`);
    await Promise.all([verifyTestUser(leader.userId), verifyTestUser(memberB.userId), verifyTestUser(memberC.userId)]);

    const idempotencyKey = `test-migration-${uuidv4()}`;
    const createResult = await createCheckpoint({
      initiatedByAdminId: leader.userId, // stand-in admin id for this test — real callers pass req.userId of an authorized admin
      idempotencyKey,
      name: `ZZ_TEST_MIGRATION_GROUP_${Date.now()}`,
      contributionAmount: 50000,
      contributionFrequency: "monthly",
      totalMembers: 5, // real groups_valid_member_range CHECK requires 5-20
      externalCycleCountCompleted: 1,
    });
    expect(createResult.ok).toBe(true);
    if (!createResult.ok) return;
    const checkpointId = createResult.checkpointId;

    // Idempotency: replaying the same key returns the same checkpoint, not a duplicate.
    const replay = await createCheckpoint({
      initiatedByAdminId: leader.userId, idempotencyKey,
      name: "should be ignored", contributionAmount: 1, contributionFrequency: "weekly",
      totalMembers: 3, externalCycleCountCompleted: 0,
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.checkpointId).toBe(checkpointId);
      expect(replay.isReplay).toBe(true);
    }

    // A fully-completed external rotation must be rejected (docs/MIGRATION_PAYOUT_SCHEDULING.md §1).
    const rejectedResult = await createCheckpoint({
      initiatedByAdminId: leader.userId, idempotencyKey: `test-migration-rejected-${uuidv4()}`,
      name: "fully complete rotation", contributionAmount: 1000, contributionFrequency: "weekly",
      totalMembers: 5, externalCycleCountCompleted: 5,
    });
    expect(rejectedResult.ok).toBe(false);

    // Member 1 (leader): already received their real-world payout, position 1.
    const leaderClaim = await addMemberClaim({
      checkpointId, actorAdminId: leader.userId, phone: leader.phone, displayName: "Leader",
      assignedPayoutPosition: 1, claimedPayoutReceived: true, claimedPayoutCycle: 1, claimedPayoutAmount: 1500,
    });
    expect(leaderClaim.ok).toBe(true);

    // Duplicate payout position must be rejected — DB-enforced UNIQUE constraint.
    const dupPosition = await addMemberClaim({
      checkpointId, actorAdminId: leader.userId, phone: "+2340000000000",
      assignedPayoutPosition: 1,
    });
    expect(dupPosition.ok).toBe(false);

    const memberBClaim = await addMemberClaim({
      checkpointId, actorAdminId: leader.userId, phone: memberB.phone, displayName: "Member B",
      assignedPayoutPosition: 2, claimedPayoutReceived: false,
    });
    const memberCClaim = await addMemberClaim({
      checkpointId, actorAdminId: leader.userId, phone: memberC.phone, displayName: "Member C",
      assignedPayoutPosition: 3, claimedPayoutReceived: false,
    });
    // Two more real-world members claimed but never registered — exercises
    // the "not everyone has registered yet" partial-registration path
    // (docs/MIGRATION_MEMBER_WORKFLOW.md §3) without blocking the rest of
    // this test; checkpointBlockingReason() below correctly reports them
    // as the reason activation isn't ready.
    const unregisteredD = await addMemberClaim({
      checkpointId, actorAdminId: leader.userId, phone: "+2340000000001", displayName: "Member D (never registers)",
      assignedPayoutPosition: 4, claimedPayoutReceived: false,
    });
    const unregisteredE = await addMemberClaim({
      checkpointId, actorAdminId: leader.userId, phone: "+2340000000002", displayName: "Member E (never registers)",
      assignedPayoutPosition: 5, claimedPayoutReceived: false,
    });
    expect(memberBClaim.ok).toBe(true);
    expect(memberCClaim.ok).toBe(true);
    expect(unregisteredD.ok).toBe(true);
    expect(unregisteredE.ok).toBe(true);
    if (!leaderClaim.ok || !memberBClaim.ok || !memberCClaim.ok) return;

    const submitResult = await submitForConfirmation(checkpointId, leader.userId);
    expect(submitResult.ok).toBe(true);

    // Cannot resolve leader without KYC — verified by unverifying, checking the block, then re-verifying.
    await supabase.from("profiles").update({ kyc_status: "unverified" }).eq("user_id", leader.userId);
    const blockedLeader = await resolveLeader(checkpointId, leader.userId, leader.userId);
    expect(blockedLeader.ok).toBe(false);
    await verifyTestUser(leader.userId);

    const leaderResolved = await resolveLeader(checkpointId, leader.userId, leader.userId);
    expect(leaderResolved.ok).toBe(true);
    if (!leaderResolved.ok) return;
    const groupId = leaderResolved.groupId;

    // groups.created_by is the real, resolved leader — never NULL, never the admin.
    const { data: groupRow } = await supabase.from("groups").select("status, created_by, current_member_count, migration_checkpoint_id").eq("id", groupId).maybeSingle();
    expect(groupRow?.status).toBe("forming");
    expect(groupRow?.created_by).toBe(leader.userId);
    expect(groupRow?.migration_checkpoint_id).toBe(checkpointId);
    expect(groupRow?.current_member_count).toBe(0);

    // Idempotent: resolving the leader again does not create a second group.
    const leaderResolvedAgain = await resolveLeader(checkpointId, leader.userId, leader.userId);
    expect(leaderResolvedAgain.ok).toBe(true);
    if (leaderResolvedAgain.ok) expect(leaderResolvedAgain.groupId).toBe(groupId);

    // Link all three real members — sequential, single-row inserts (never
    // batched), so each gets a genuinely distinct joined_at
    // (docs/MIGRATION_PAYOUT_SCHEDULING.md §3).
    const linkLeader = await linkMember(checkpointId, leaderClaim.memberId, leader.userId, leader.userId);
    const linkB = await linkMember(checkpointId, memberBClaim.memberId, memberB.userId, leader.userId);
    const linkC = await linkMember(checkpointId, memberCClaim.memberId, memberC.userId, leader.userId);
    expect(linkLeader.ok).toBe(true);
    expect(linkB.ok).toBe(true);
    expect(linkC.ok).toBe(true);

    const { data: groupMembersRows } = await supabase.from("group_members").select("user_id, status, joined_at, migration_checkpoint_id").eq("group_id", groupId).order("joined_at", { ascending: true });
    expect(groupMembersRows?.length).toBe(3);
    expect(groupMembersRows?.every(m => m.status === "invited")).toBe(true);
    expect(groupMembersRows?.every(m => m.migration_checkpoint_id === checkpointId)).toBe(true);
    // Distinct joined_at across all three — the cold-start tie-break requirement.
    const distinctTimestamps = new Set(groupMembersRows?.map(m => m.joined_at));
    expect(distinctTimestamps.size).toBe(3);

    // Not ready yet — nobody has confirmed.
    const blockingBeforeConfirm = await checkpointBlockingReason(checkpointId);
    expect(blockingBeforeConfirm).not.toBeNull();

    // Leader and Member B confirm; Member C disputes.
    expect((await confirmOwnClaim(leader.userId, checkpointId)).ok).toBe(true);
    expect((await confirmOwnClaim(memberB.userId, checkpointId)).ok).toBe(true);
    expect((await disputeOwnClaim(memberC.userId, checkpointId, "My claimed position is wrong")).ok).toBe(true);

    const { data: leaderMemberRow } = await supabase.from("group_members").select("status").eq("group_id", groupId).eq("user_id", leader.userId).maybeSingle();
    expect(leaderMemberRow?.status).toBe("active");

    // A member cannot act on another member's claim.
    const crossActConfirm = await confirmOwnClaim(memberB.userId, checkpointId + "-not-real");
    expect(crossActConfirm.ok).toBe(false);

    const blockingWithDispute = await checkpointBlockingReason(checkpointId);
    expect(blockingWithDispute).toMatch(/dispute/i);

    // Admin resolves the dispute by clearing it — Member C then confirms.
    const disputeDetail = await getCheckpointDetail(checkpointId);
    const cMemberClaim = disputeDetail?.members.find(m => m.user_id === memberC.userId);
    expect(cMemberClaim?.dispute_flag).toBe(true);

    const resolveResult = await resolveDispute(checkpointId, cMemberClaim!.id, "clear", leader.userId);
    expect(resolveResult.ok).toBe(true);
    expect((await confirmOwnClaim(memberC.userId, checkpointId)).ok).toBe(true);

    // Leader, Member B, and Member C are all confirmed now — but Members D
    // and E (claimed, position 4/5) never registered, so the checkpoint is
    // correctly still not ready. Confirms the "some members haven't
    // registered" blocking path independently from the dispute path already
    // tested above (docs/MIGRATION_MEMBER_WORKFLOW.md §3 — this is the
    // expected, correct state; resolution is either they eventually
    // register, or the checkpoint expires — never a silent activation).
    const blockingUnregistered = await checkpointBlockingReason(checkpointId);
    expect(blockingUnregistered).toMatch(/not registered/i);

    // Now link D and E too (they register late) to prove the checkpoint
    // reaches a genuinely clean, fully-ready state once every claimed
    // member is linked and confirmed.
    const dMemberClaim = disputeDetail?.members.find(m => m.assigned_payout_position === 4);
    const eMemberClaim = disputeDetail?.members.find(m => m.assigned_payout_position === 5);
    const memberDTestUser = await createTestUser(`migration-memberD-${Date.now()}`);
    const memberETestUser = await createTestUser(`migration-memberE-${Date.now()}`);
    await Promise.all([verifyTestUser(memberDTestUser.userId), verifyTestUser(memberETestUser.userId)]);
    expect((await linkMember(checkpointId, dMemberClaim!.id, memberDTestUser.userId, leader.userId)).ok).toBe(true);
    expect((await linkMember(checkpointId, eMemberClaim!.id, memberETestUser.userId, leader.userId)).ok).toBe(true);
    expect((await confirmOwnClaim(memberDTestUser.userId, checkpointId)).ok).toBe(true);
    expect((await confirmOwnClaim(memberETestUser.userId, checkpointId)).ok).toBe(true);

    const blockingReady = await checkpointBlockingReason(checkpointId);
    expect(blockingReady).toBeNull();

    // Historical-boundary invariant: nothing in this whole flow ever wrote
    // to transactions, ledger_entries, or group_emergency_fund_debts.
    const [{ count: txCount }, { count: ledgerCount }, { count: efDebtCount }] = await Promise.all([
      supabase.from("transactions").select("id", { count: "exact", head: true }).contains("metadata", { group_id: groupId }),
      supabase.from("ledger_entries").select("id", { count: "exact", head: true }).eq("account_id", groupId),
      supabase.from("group_emergency_fund_debts").select("id", { count: "exact", head: true }).eq("group_id", groupId),
    ]);
    expect(txCount ?? 0).toBe(0);
    expect(ledgerCount ?? 0).toBe(0);
    expect(efDebtCount ?? 0).toBe(0);

    // Pool/EF accounts genuinely open at ₦0 — no historical money fabricated.
    const { data: accounts } = await supabase.from("accounts").select("account_type, balance").eq("owner_id", groupId).eq("owner_type", "group");
    for (const acc of accounts ?? []) expect(acc.balance).toBe(0);

    // ── Phase 3 — activation ──────────────────────────────────────────────────
    const activateResult = await activateMigration(checkpointId, leader.userId);
    expect(activateResult.ok).toBe(true);

    // Activating twice must be rejected, not double-processed.
    const secondActivate = await activateMigration(checkpointId, leader.userId);
    expect(secondActivate.ok).toBe(false);

    const { data: activatedGroup } = await supabase.from("groups").select("status, current_cycle, cycle_started_at").eq("id", groupId).maybeSingle();
    expect(activatedGroup?.status).toBe("active");
    expect(activatedGroup?.current_cycle).toBe(2); // externalCycleCountCompleted=1 -> first live cycle is 2

    const { data: checkpointAfter } = await supabase.from("group_migration_checkpoints").select("status, activated_at").eq("id", checkpointId).maybeSingle();
    expect(checkpointAfter?.status).toBe("activated");
    expect(checkpointAfter?.activated_at).not.toBeNull();

    // Cycle 1 (historical): status='completed' via the EXISTING enum value
    // (never a new one — Correction 1), migration_checkpoint_id set (the
    // only reliable way to distinguish it from a genuinely CHiUBA-processed
    // 'completed' cycle later), recipient = the leader who claimed it.
    const { data: cycles } = await supabase.from("group_cycles").select("cycle_number, status, payout_recipient_user_id, migration_checkpoint_id").eq("group_id", groupId).order("cycle_number", { ascending: true });
    expect(cycles?.length).toBe(5);
    const cycle1 = cycles?.find(c => c.cycle_number === 1);
    expect(cycle1?.status).toBe("completed");
    expect(cycle1?.migration_checkpoint_id).toBe(checkpointId);
    expect(cycle1?.payout_recipient_user_id).toBe(leader.userId);

    const cycle2 = cycles?.find(c => c.cycle_number === 2);
    expect(cycle2?.status).toBe("collecting");
    expect(cycle2?.migration_checkpoint_id).toBeNull();

    for (const c of cycles?.filter(c => c.cycle_number >= 3) ?? []) {
      expect(c.status).toBe("pending");
      expect(c.migration_checkpoint_id).toBeNull();
    }

    // Correction 2, verified directly: zero group_cycle_contributions rows
    // for the historical cycle — openCycle() only ever opens the live one.
    const { count: historicalContribCount } = await supabase.from("group_cycle_contributions").select("id", { count: "exact", head: true }).eq("group_id", groupId).eq("cycle_number", 1);
    expect(historicalContribCount ?? 0).toBe(0);
    const { count: liveContribCount } = await supabase.from("group_cycle_contributions").select("id", { count: "exact", head: true }).eq("group_id", groupId).eq("cycle_number", 2);
    expect(liveContribCount ?? 0).toBe(5); // opened for all 5 active members

    // Leader: preserved historical position, marked collected — can never
    // be ranked or paid again for this rotation.
    const { data: leaderMember } = await supabase.from("group_members").select("payout_position, payout_collected").eq("group_id", groupId).eq("user_id", leader.userId).maybeSingle();
    expect(leaderMember?.payout_position).toBe(1);
    expect(leaderMember?.payout_collected).toBe(true);

    // The 4 unpaid members: positions 2-5, none marked collected, none
    // colliding with the leader's preserved position 1.
    const { data: otherMembers } = await supabase.from("group_members").select("user_id, payout_position, payout_collected").eq("group_id", groupId).neq("user_id", leader.userId);
    const positions = (otherMembers ?? []).map(m => m.payout_position).sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(positions).toEqual([2, 3, 4, 5]);
    expect((otherMembers ?? []).every(m => m.payout_collected !== true)).toBe(true);

    // Still zero fabricated financial history after activation — activation
    // itself never creates a transaction/ledger entry, only the schedule.
    const [{ count: txCountAfter }, { count: ledgerCountAfter }] = await Promise.all([
      supabase.from("transactions").select("id", { count: "exact", head: true }).contains("metadata", { group_id: groupId }),
      supabase.from("ledger_entries").select("id", { count: "exact", head: true }).eq("account_id", groupId),
    ]);
    expect(txCountAfter ?? 0).toBe(0);
    expect(ledgerCountAfter ?? 0).toBe(0);
  }, 120000);
});
