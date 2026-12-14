import { evaluateMigrationKycEligibility } from "./kycEligibility";
import { newAuditKey, auditBestEffort } from "./auditReliable";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { generateGroupAccountNumber } from "./groupAccounts";
import { MIN_GROUP_CONTRIBUTION, MIN_GROUP_MEMBERS, MAX_GROUP_MEMBERS } from "../config/groupSavingsConfig";
import { generateCycleSchedule, openCycleOrThrow, rollbackFailedActivation } from "./groupCycles";
import { admitPendingMember } from "./groupAdmission";
import { enforceRulesRecorded, DecisionSnapshotError } from "./decisionSnapshots";
import { isLeadershipLimitError, LEADERSHIP_LIMIT_SUCCESSOR } from "./groupLimits";
import { planMigrationActivation, validateScheduleRecipients, type MigrationActivationFacts } from "./migrationActivationPlan";
import { triggerGroupHealth } from "./groupHealth";
import { emitEvent } from "./events";

// ── Existing-Group Migration — Phase 2 backend engine ────────────────────────
//
// Business logic for group_migration_checkpoints / group_migration_members
// (supabase/migrations/20260926_group_migration_checkpoints.sql). Route
// handlers in admin.ts / groups.ts stay thin and call into this file,
// mirroring the existing lib/emergencyFundDebt.ts pattern (business logic
// centralized in lib/, not scattered across route files).
//
// Absolute rule (docs/MIGRATION_HISTORICAL_BOUNDARY.md): nothing in this
// file ever writes to transactions, ledger_entries, group_emergency_fund_debts,
// group_cycle_contributions, behavioral_metrics, or any other CHiUBA-observed
// table. It only ever writes to group_migration_checkpoints,
// group_migration_members, and — once a checkpoint's leader is resolved —
// the same groups/group_members rows an organic group would have, via the
// same create_migrated_group_with_pool RPC and 'invited' member-linking
// path documented in docs/MIGRATION_ARCHITECTURE.md.

export type CheckpointStatus = "draft" | "pending_member_confirmation" | "confirmed" | "activated" | "rejected" | "expired";
export type EvidenceSource = "leader_attestation_only" | "leader_attestation_plus_member_confirmation" | "bank_reference_attached";

export type CreateCheckpointParams = {
  initiatedByAdminId: string;
  idempotencyKey: string;
  name: string;
  contributionAmount: number;
  contributionFrequency: "daily" | "weekly" | "biweekly" | "monthly";
  totalMembers: number;
  externalStartDate?: string | null;
  externalCycleCountCompleted: number;
  evidenceSource?: EvidenceSource;
};

export type CreateCheckpointResult =
  | { ok: true; checkpointId: string; isReplay: boolean }
  | { ok: false; error: string };

// Mirrors idempotency.ts's find-then-insert-with-unique-violation-fallback
// pattern (backend/src/lib/idempotency.ts), scoped to
// group_migration_checkpoints.idempotency_key instead of
// transactions.idempotency_key — that helper is hardcoded to the
// transactions table, so it can't be reused directly here, but the same
// shape (check first, handle 23505 as "someone else's concurrent identical
// request won the race") is deliberately preserved rather than inventing a
// different pattern.
const UNIQUE_VIOLATION = "23505";

export async function createCheckpoint(params: CreateCheckpointParams): Promise<CreateCheckpointResult> {
  const { data: existing } = await supabase
    .from("group_migration_checkpoints")
    .select("id")
    .eq("idempotency_key", params.idempotencyKey)
    .maybeSingle();
  if (existing) return { ok: true, checkpointId: existing.id, isReplay: true };

  // Mirrors the real groups_valid_member_range / groups_min_contribution_amount
  // CHECK constraints (confirmed live) — validated here, in the library
  // function itself, not just the admin route, so every caller gets the
  // same safe defaults rather than a raw constraint-violation error surfacing
  // deep inside resolveLeader() at group-creation time.
  if (params.totalMembers < MIN_GROUP_MEMBERS || params.totalMembers > MAX_GROUP_MEMBERS) {
    return { ok: false, error: `totalMembers must be between ${MIN_GROUP_MEMBERS} and ${MAX_GROUP_MEMBERS}` };
  }
  if (params.contributionAmount < MIN_GROUP_CONTRIBUTION) {
    return { ok: false, error: `Minimum contribution amount is ₦${MIN_GROUP_CONTRIBUTION}` };
  }
  if (params.externalCycleCountCompleted < 0) return { ok: false, error: "externalCycleCountCompleted cannot be negative" };
  // A fully-completed external rotation is not a migration target — see
  // docs/MIGRATION_PAYOUT_SCHEDULING.md §1. That group's next rotation
  // should be created as a normal new CHiUBA group, not migrated.
  if (params.externalCycleCountCompleted >= params.totalMembers) {
    return { ok: false, error: "This rotation is already fully complete — it cannot be migrated. Create a fresh group for its next rotation instead." };
  }

  const checkpointId = uuidv4();
  const { error } = await supabase.from("group_migration_checkpoints").insert({
    id: checkpointId,
    status: "draft",
    evidence_source: params.evidenceSource ?? "leader_attestation_only",
    name: params.name,
    contribution_amount: params.contributionAmount,
    contribution_frequency: params.contributionFrequency,
    external_start_date: params.externalStartDate ?? null,
    external_cycle_count_completed: params.externalCycleCountCompleted,
    total_members: params.totalMembers,
    initiated_by_admin_id: params.initiatedByAdminId,
    idempotency_key: params.idempotencyKey,
  });

  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      const { data: replay } = await supabase
        .from("group_migration_checkpoints")
        .select("id")
        .eq("idempotency_key", params.idempotencyKey)
        .maybeSingle();
      if (replay) return { ok: true, checkpointId: replay.id, isReplay: true };
    }
    return { ok: false, error: error.message };
  }

  await auditBestEffort({ key: newAuditKey(), 
    actorId: params.initiatedByAdminId,
    actionType: "migrate_group_checkpoint_created",
    targetEntityType: "group_migration_checkpoint",
    targetEntityId: checkpointId,
    afterState: { name: params.name, contributionAmount: params.contributionAmount, totalMembers: params.totalMembers, externalCycleCountCompleted: params.externalCycleCountCompleted },
    reason: "Admin started a new existing-group migration",
  });

  return { ok: true, checkpointId, isReplay: false };
}

export type AddMemberClaimParams = {
  checkpointId: string;
  actorAdminId: string;
  phone: string;
  displayName?: string | null;
  assignedPayoutPosition: number;
  claimedContributionsMade?: number;
  claimedContributionsMissed?: number;
  claimedPayoutReceived?: boolean;
  claimedPayoutCycle?: number | null;
  claimedPayoutAmount?: number | null;
};

export async function addMemberClaim(params: AddMemberClaimParams): Promise<{ ok: true; memberId: string } | { ok: false; error: string }> {
  const { data: checkpoint } = await supabase
    .from("group_migration_checkpoints")
    .select("id, status, total_members, external_cycle_count_completed")
    .eq("id", params.checkpointId)
    .maybeSingle();
  if (!checkpoint) return { ok: false, error: "Migration checkpoint not found" };
  if (checkpoint.status !== "draft") return { ok: false, error: `Cannot add members — checkpoint is already ${checkpoint.status}` };
  if (params.assignedPayoutPosition < 1 || params.assignedPayoutPosition > checkpoint.total_members) {
    return { ok: false, error: `assignedPayoutPosition must be between 1 and ${checkpoint.total_members}` };
  }
  if (params.claimedPayoutReceived && params.claimedPayoutCycle != null && params.claimedPayoutCycle > checkpoint.external_cycle_count_completed) {
    return { ok: false, error: `claimedPayoutCycle cannot exceed the checkpoint's externalCycleCountCompleted (${checkpoint.external_cycle_count_completed})` };
  }

  const memberId = uuidv4();
  const { error } = await supabase.from("group_migration_members").insert({
    id: memberId,
    checkpoint_id: params.checkpointId,
    phone: params.phone,
    display_name: params.displayName ?? null,
    assigned_payout_position: params.assignedPayoutPosition,
    claimed_contributions_made: params.claimedContributionsMade ?? 0,
    claimed_contributions_missed: params.claimedContributionsMissed ?? 0,
    claimed_payout_received: params.claimedPayoutReceived ?? false,
    claimed_payout_cycle: params.claimedPayoutCycle ?? null,
    claimed_payout_amount: params.claimedPayoutAmount ?? null,
  });

  if (error) {
    // UNIQUE(checkpoint_id, assigned_payout_position) / UNIQUE(checkpoint_id, phone)
    // — let the database be the referee, same principle already used
    // elsewhere in this codebase for contribution duplicate-protection.
    if (error.code === UNIQUE_VIOLATION) return { ok: false, error: "That payout position or phone number is already claimed in this migration" };
    return { ok: false, error: error.message };
  }

  await auditBestEffort({ key: newAuditKey(), 
    actorId: params.actorAdminId,
    actionType: "migrate_group_member_claim_added",
    targetEntityType: "group_migration_checkpoint",
    targetEntityId: params.checkpointId,
    afterState: { memberId, phone: params.phone, assignedPayoutPosition: params.assignedPayoutPosition, claimedPayoutReceived: params.claimedPayoutReceived ?? false },
  });

  return { ok: true, memberId };
}

// Submits the checkpoint for member confirmation — the admin has finished
// Steps 1-8 of the wizard (docs/MIGRATION_ADMIN_WORKFLOW.md). Requires at
// least one member claim to exist. Does not require the leader to be
// resolved yet (docs/MIGRATION_MEMBER_WORKFLOW.md — the leader may not have
// registered when this happens; that's checked at the CONFIRMED gate, not here).
export async function submitForConfirmation(checkpointId: string, actorAdminId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: checkpoint } = await supabase
    .from("group_migration_checkpoints")
    .select("id, status")
    .eq("id", checkpointId)
    .maybeSingle();
  if (!checkpoint) return { ok: false, error: "Migration checkpoint not found" };
  if (checkpoint.status !== "draft") return { ok: false, error: `Checkpoint is already ${checkpoint.status}` };

  const { count } = await supabase.from("group_migration_members").select("id", { count: "exact", head: true }).eq("checkpoint_id", checkpointId);
  if (!count || count === 0) return { ok: false, error: "Add at least one member before submitting for confirmation" };

  const { error } = await supabase
    .from("group_migration_checkpoints")
    .update({ status: "pending_member_confirmation", updated_at: new Date().toISOString() })
    .eq("id", checkpointId)
    .eq("status", "draft");
  if (error) return { ok: false, error: error.message };

  await auditBestEffort({ key: newAuditKey(), 
    actorId: actorAdminId, actionType: "migrate_group_submitted_for_confirmation",
    targetEntityType: "group_migration_checkpoint", targetEntityId: checkpointId,
  });

  return { ok: true };
}

// Resolves the designated leader once they're a real, KYC-verified CHiUBA
// user, and — the first time this succeeds for a checkpoint — atomically
// creates the real groups row via create_migrated_group_with_pool.
// groups.created_by is NOT NULL (confirmed live before writing this), so
// group creation cannot happen before a real leader identity exists; this
// is the one place group creation is triggered, deliberately not at
// checkpoint-draft time. Idempotent: if the group already exists for this
// checkpoint, this only updates designated_leader_user_id.
export async function resolveLeader(checkpointId: string, leaderUserId: string, actorAdminId: string): Promise<{ ok: true; groupId: string } | { ok: false; error: string }> {
  const { data: checkpoint } = await supabase
    .from("group_migration_checkpoints")
    .select("id, status, group_id, name, contribution_amount, contribution_frequency, external_start_date, total_members, designated_leader_user_id")
    .eq("id", checkpointId)
    .maybeSingle();
  if (!checkpoint) return { ok: false, error: "Migration checkpoint not found" };
  if (checkpoint.status !== "pending_member_confirmation" && checkpoint.status !== "draft") {
    return { ok: false, error: `Cannot resolve leader — checkpoint is already ${checkpoint.status}` };
  }

  const { data: leaderProfile } = await supabase
    .from("profiles")
    .select("user_id, kyc_status")
    .eq("user_id", leaderUserId)
    .maybeSingle();
  if (!leaderProfile) return { ok: false, error: "No CHiUBA user found for that leader id" };
  if (leaderProfile.kyc_status !== "tier1_verified") {
    return { ok: false, error: "The designated leader has not completed KYC verification yet" };
  }

  // Becoming a leader is subject to the same rules however it happens: the
  // Emergency Fund debt gate and the limit on groups led.
  let leadRule;
  try { leadRule = await enforceRulesRecorded(leaderUserId, "group_lead_transfer", { groupId: checkpoint.group_id ?? undefined }, { requestKey: `migration-leader:${checkpointId}`, process: "lib/groupMigration.ts resolveLeader", decisionType: "leader_transfer_eligibility" }); }
  catch (e) { if (e instanceof DecisionSnapshotError) return { ok: false, error: "The decision could not be safely recorded, so nothing was changed. Please try again in a moment." }; throw e; }
  if (!leadRule.allowed) return { ok: false, error: leadRule.reason };

  await supabase.from("group_migration_checkpoints").update({ designated_leader_user_id: leaderUserId, updated_at: new Date().toISOString() }).eq("id", checkpointId);

  if (checkpoint.group_id) {
    // Re-designating after members were linked: exactly one leader row. Both writes are checked: the database's leadership-cap
    // trigger can refuse the promotion when this request raced another one that made the same person a leader elsewhere, and a
    // refused promotion after the demotion would otherwise leave the group with no leader while reporting success. On any failure
    // the previous leader (and the previous designation) are put back and the caller is told, so nothing is half-done.
    const { data: demoted, error: demoteError } = await supabase.from("group_members").update({ role: "member" }).eq("group_id", checkpoint.group_id).eq("migration_checkpoint_id", checkpointId).eq("role", "leader").neq("user_id", leaderUserId).select("id");
    if (demoteError) {
      await supabase.from("group_migration_checkpoints").update({ designated_leader_user_id: checkpoint.designated_leader_user_id ?? null, updated_at: new Date().toISOString() }).eq("id", checkpointId);
      return { ok: false, error: "Could not change the group's leader. Nothing was changed; please try again." };
    }
    const { error: promoteError } = await supabase.from("group_members").update({ role: "leader" }).eq("group_id", checkpoint.group_id).eq("user_id", leaderUserId);
    if (promoteError) {
      const demotedIds = (demoted ?? []).map(d => d.id as string);
      let restored = true;
      if (demotedIds.length > 0) {
        const { error: restoreError } = await supabase.from("group_members").update({ role: "leader" }).in("id", demotedIds);
        if (restoreError) {
          restored = false;
          console.error("[MIGRATION] could not restore the previous leader after a refused promotion; needs manual attention:", restoreError.message, { checkpointId, groupId: checkpoint.group_id });
        }
      }
      await supabase.from("group_migration_checkpoints").update({ designated_leader_user_id: checkpoint.designated_leader_user_id ?? null, updated_at: new Date().toISOString() }).eq("id", checkpointId);
      if (!restored) {
        // The one case where the group really is left without a leader: say so, and leave a durable record rather than only a log line.
        await auditBestEffort({ key: newAuditKey(), 
          actorId: actorAdminId, actionType: "migrate_group_leader_restore_failed",
          targetEntityType: "group_migration_checkpoint", targetEntityId: checkpointId,
          afterState: { groupId: checkpoint.group_id, attemptedLeaderUserId: leaderUserId, previousLeaderUserId: checkpoint.designated_leader_user_id ?? null, demotedMemberIds: demotedIds },
        });
        return { ok: false, error: "The leader change could not be completed, and the previous leader could not be put back automatically. This group may have no leader right now; it needs to be put right by hand." };
      }
      return { ok: false, error: isLeadershipLimitError(promoteError) ? LEADERSHIP_LIMIT_SUCCESSOR() : "Could not assign the leader role. Nothing was changed; please try again." };
    }
    return { ok: true, groupId: checkpoint.group_id };
  }

  const groupId = uuidv4();
  const poolAccountNumber = generateGroupAccountNumber();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_migrated_group_with_pool", {
    p_group_id: groupId,
    p_checkpoint_id: checkpointId,
    p_created_by: leaderUserId,
    p_name: checkpoint.name,
    p_contribution_amount: checkpoint.contribution_amount,
    p_frequency: checkpoint.contribution_frequency,
    p_max_members: checkpoint.total_members,
    p_start_date: checkpoint.external_start_date ?? new Date().toISOString().slice(0, 10),
    p_pool_account_number: poolAccountNumber,
  });
  if (rpcError) return { ok: false, error: `Failed to create migrated group: ${rpcError.message}` };

  await auditBestEffort({ key: newAuditKey(), 
    actorId: actorAdminId, actionType: "migrate_group_leader_resolved",
    targetEntityType: "group_migration_checkpoint", targetEntityId: checkpointId,
    afterState: { leaderUserId, groupId },
  });

  return { ok: true, groupId };
}

// Links a real, registered, KYC-verified member to their claim row — the
// step that creates their real group_members row, status='invited'
// (docs/MIGRATION_ARCHITECTURE.md Correction 3: reuses the existing enum
// value, already excluded from Group Behaviour's active-member queries).
// The group must already exist (i.e. the leader must already be resolved) —
// group_members.group_id is NOT NULL, confirmed live.
export async function linkMember(checkpointId: string, memberClaimId: string, userId: string, actorAdminId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: checkpoint } = await supabase
    .from("group_migration_checkpoints")
    .select("id, group_id, status, name, designated_leader_user_id")
    .eq("id", checkpointId)
    .maybeSingle();
  if (!checkpoint) return { ok: false, error: "Migration checkpoint not found" };
  if (!checkpoint.group_id) return { ok: false, error: "Cannot link members until the designated leader is resolved (this creates the real group)" };
  if (checkpoint.status !== "pending_member_confirmation" && checkpoint.status !== "draft") {
    return { ok: false, error: `Cannot link members — checkpoint is already ${checkpoint.status}` };
  }

  const { data: member } = await supabase
    .from("group_migration_members")
    .select("id, checkpoint_id, user_id, excluded")
    .eq("id", memberClaimId)
    .maybeSingle();
  if (!member || member.checkpoint_id !== checkpointId) return { ok: false, error: "Member claim not found on this checkpoint" };
  if (member.excluded) return { ok: false, error: "This member has been excluded from the migration" };
  if (member.user_id) return { ok: false, error: "This member claim is already linked" };

  const { data: profile } = await supabase.from("profiles").select("user_id, kyc_tier, kyc_status").eq("user_id", userId).maybeSingle();
  if (!profile) return { ok: false, error: "No CHiUBA user found for that id" };
  // KYC-24 / D-K13: eligibility comes from the canonical kyc_profiles record, not the profiles copy.
  const { data: kycRecord } = await supabase.from("kyc_profiles").select("kyc_tier, kyc_status").eq("user_id", userId).maybeSingle();
  if (!evaluateMigrationKycEligibility(kycRecord, profile).eligible) return { ok: false, error: "This user has not completed KYC verification yet" };

  const { data: existingMembership } = await supabase
    .from("group_members")
    .select("id")
    .eq("group_id", checkpoint.group_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (existingMembership) return { ok: false, error: "This user is already linked to this migrated group" };

  // The same admission rules apply to a migrated member (Emergency Fund debt,
  // the membership limit). Checked now so the admin learns early instead of
  // after the member is stuck at confirmation. Confirming re-checks atomically.
  let joinRule;
  try { joinRule = await enforceRulesRecorded(userId, "group_join", { groupId: checkpoint.group_id }, { requestKey: `migration-member:${checkpointId}:${userId}`, process: "lib/groupMigration.ts addMemberClaim", decisionType: "group_join_eligibility" }); }
  catch (e) { if (e instanceof DecisionSnapshotError) return { ok: false, error: "The decision could not be safely recorded, so nothing was changed. Please try again in a moment." }; throw e; }
  if (!joinRule.allowed) return { ok: false, error: joinRule.reason };

  const groupMemberId = uuidv4();
  // Sequential, single-row inserts only — never batched — is a hard
  // requirement here (docs/MIGRATION_PAYOUT_SCHEDULING.md §3): join_group_atomic's
  // NOW() is evaluated per-call for real joins, giving every migrated
  // member a genuinely distinct joined_at the same way. A batched insert
  // with one shared timestamp would collapse the cold-start ranking's only
  // working tie-breaker for the whole cohort at once.
  const joinedAt = new Date().toISOString();
  const { error: memberInsertError } = await supabase.from("group_members").insert({
    id: groupMemberId,
    group_id: checkpoint.group_id,
    user_id: userId,
    // The designated leader joins as the leader, so the existing leader-only
    // routes and dashboard recognise them. No new power: same role an
    // organic group's creator gets. The leader is still 'invited' until they
    // confirm their own claim like everyone else.
    role: checkpoint.designated_leader_user_id === userId ? "leader" : "member",
    status: "invited",
    joined_at: joinedAt,
    migration_checkpoint_id: checkpointId,
  });
  if (memberInsertError) return { ok: false, error: memberInsertError.message };

  const { error: claimUpdateError } = await supabase
    .from("group_migration_members")
    .update({ user_id: userId, updated_at: new Date().toISOString() })
    .eq("id", memberClaimId);
  if (claimUpdateError) return { ok: false, error: claimUpdateError.message };

  // Simple read-then-write increment — no RPC needed for a single integer
  // bump under admin-mediated, non-concurrent migration linking, unlike
  // join_group_atomic, which guards a genuine multi-user race on a public
  // invite-code join.
  const { data: groupRow } = await supabase.from("groups").select("current_member_count").eq("id", checkpoint.group_id).maybeSingle();
  await supabase.from("groups").update({ current_member_count: (groupRow?.current_member_count ?? 0) + 1 }).eq("id", checkpoint.group_id);

  await auditBestEffort({ key: newAuditKey(), 
    actorId: actorAdminId, actionType: "migrate_group_member_linked",
    targetEntityType: "group_migration_checkpoint", targetEntityId: checkpointId,
    afterState: { memberClaimId, userId, groupMemberId },
  });

  // GS-49 — fire-and-forget-with-catch, same posture as every other
  // notification call site in this codebase (e.g. groups.ts's
  // group_member_joined fan-out): a notification failure must never roll
  // back or block the real state change it's reporting on, which has
  // already fully committed above.
  emitEvent({
    eventType: "migration_confirmation_requested",
    aggregateId: userId,
    aggregateType: "user",
    payload: { checkpointId, groupId: checkpoint.group_id, groupName: checkpoint.name },
    initiatedBy: actorAdminId,
    source: "groupMigration",
  }).catch(err => console.error("[EVENTS] migration_confirmation_requested failed:", (err as Error).message));

  return { ok: true };
}

// ── Member-facing: confirm / dispute their own claim only ────────────────────

export async function getOwnClaim(userId: string, checkpointId: string) {
  const { data } = await supabase
    .from("group_migration_members")
    .select("id, checkpoint_id, assigned_payout_position, claimed_contributions_made, claimed_contributions_missed, claimed_payout_received, claimed_payout_cycle, claimed_payout_amount, member_confirmed, dispute_flag, dispute_note, excluded")
    .eq("checkpoint_id", checkpointId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

// Members and admins may only change a claim while the checkpoint is still
// open. After activation, expiry or rejection the history is closed.
async function checkpointIsOpen(checkpointId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: checkpoint } = await supabase.from("group_migration_checkpoints").select("status").eq("id", checkpointId).maybeSingle();
  if (!checkpoint) return { ok: false, error: "Migration checkpoint not found" };
  if (checkpoint.status !== "draft" && checkpoint.status !== "pending_member_confirmation") {
    return { ok: false, error: `This migration is ${checkpoint.status} and can no longer be changed` };
  }
  return { ok: true };
}

export async function confirmOwnClaim(userId: string, checkpointId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const open = await checkpointIsOpen(checkpointId);
  if (!open.ok) return open;

  const { data: member } = await supabase
    .from("group_migration_members")
    .select("id, user_id, excluded, dispute_flag")
    .eq("checkpoint_id", checkpointId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!member) return { ok: false, error: "No migration claim found for you on this group" };
  if (member.excluded) return { ok: false, error: "This claim has been excluded from the migration" };

  // Becoming an active member is an admission like any other: the Emergency Fund
  // debt gate, the membership limit and the group-status check all apply, and the
  // flip to active is atomic. The member count already includes this person
  // (linkMember counted them), so it is not raised again.
  const { data: membership } = await supabase
    .from("group_members")
    .select("id, status")
    .eq("user_id", userId)
    .eq("migration_checkpoint_id", checkpointId)
    .maybeSingle();
  if (!membership) return { ok: false, error: "You have not been added to this group yet" };
  if (membership.status === "invited") {
    const admission = await admitPendingMember({ memberId: membership.id, userId, incrementCount: false });
    if (!admission.ok) return { ok: false, error: admission.error };
  } else if (membership.status !== "active") {
    return { ok: false, error: "Your place in this group is no longer available" };
  }

  await supabase.from("group_migration_members").update({ member_confirmed: true, member_confirmed_at: new Date().toISOString(), dispute_flag: false, dispute_note: null, updated_at: new Date().toISOString() }).eq("id", member.id);

  return { ok: true };
}

export async function disputeOwnClaim(userId: string, checkpointId: string, note: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const open = await checkpointIsOpen(checkpointId);
  if (!open.ok) return open;

  const { data: member } = await supabase
    .from("group_migration_members")
    .select("id, user_id, excluded")
    .eq("checkpoint_id", checkpointId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!member) return { ok: false, error: "No migration claim found for you on this group" };
  if (member.excluded) return { ok: false, error: "This claim has been excluded from the migration" };

  await supabase.from("group_migration_members").update({ dispute_flag: true, dispute_note: note, member_confirmed: false, member_confirmed_at: null, updated_at: new Date().toISOString() }).eq("id", member.id);

  return { ok: true };
}

// ── Admin: dispute resolution ─────────────────────────────────────────────────

export async function resolveDispute(checkpointId: string, memberClaimId: string, action: "clear" | "exclude", actorAdminId: string, reason?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const open = await checkpointIsOpen(checkpointId);
  if (!open.ok) return open;

  const { data: member } = await supabase
    .from("group_migration_members")
    .select("id, checkpoint_id, dispute_flag, user_id")
    .eq("id", memberClaimId)
    .maybeSingle();
  if (!member || member.checkpoint_id !== checkpointId) return { ok: false, error: "Member claim not found on this checkpoint" };
  if (!member.dispute_flag) return { ok: false, error: "This claim is not currently disputed" };

  if (action === "clear") {
    await supabase.from("group_migration_members").update({ dispute_flag: false, dispute_note: null, updated_at: new Date().toISOString() }).eq("id", memberClaimId);
  } else {
    await supabase.from("group_migration_members").update({ excluded: true, excluded_at: new Date().toISOString(), excluded_reason: reason ?? null, dispute_flag: false, updated_at: new Date().toISOString() }).eq("id", memberClaimId);
    if (member.user_id) {
      await supabase.from("group_members").update({ status: "removed", removed_at: new Date().toISOString(), removal_reason: reason ?? "Excluded from migration" }).eq("user_id", member.user_id).eq("migration_checkpoint_id", checkpointId);
      // linkMember counted this member; the count must follow them out so it
      // keeps matching the people who can actually take part.
      const { data: cp } = await supabase.from("group_migration_checkpoints").select("group_id").eq("id", checkpointId).maybeSingle();
      if (cp?.group_id) {
        const { data: g } = await supabase.from("groups").select("current_member_count").eq("id", cp.group_id).maybeSingle();
        await supabase.from("groups").update({ current_member_count: Math.max(0, (g?.current_member_count ?? 0) - 1) }).eq("id", cp.group_id);
      }
    }
  }

  await auditBestEffort({ key: newAuditKey(), 
    actorId: actorAdminId, actionType: action === "clear" ? "migrate_group_dispute_cleared" : "migrate_group_member_excluded",
    targetEntityType: "group_migration_checkpoint", targetEntityId: checkpointId,
    afterState: { memberClaimId, action, reason: reason ?? null },
  });

  // GS-50 — same fire-and-forget-with-catch posture as everywhere else in
  // this file. member.user_id is expected non-null here (a claim can only
  // be disputed after the member has linked and confirmed-then-disputed),
  // guarded anyway rather than assumed.
  if (member.user_id) {
    const { data: checkpointForName } = await supabase.from("group_migration_checkpoints").select("name").eq("id", checkpointId).maybeSingle();
    emitEvent({
      eventType: "migration_dispute_resolved",
      aggregateId: member.user_id,
      aggregateType: "user",
      payload: { checkpointId, action, groupName: checkpointForName?.name },
      initiatedBy: actorAdminId,
      source: "groupMigration",
    }).catch(err => console.error("[EVENTS] migration_dispute_resolved failed:", (err as Error).message));
  }

  return { ok: true };
}

// ── Readiness gate — used by Phase 3's activation endpoint ────────────────────
// Returns why a checkpoint is NOT ready, or null if it is. Deliberately
// read-only / side-effect-free so it's safe to call repeatedly from a
// dashboard "why is Activate disabled" display (docs/MIGRATION_ADMIN_WORKFLOW.md
// Step 13).
export async function checkpointBlockingReason(checkpointId: string): Promise<string | null> {
  const { data: checkpoint } = await supabase
    .from("group_migration_checkpoints")
    .select("id, status, designated_leader_user_id, group_id")
    .eq("id", checkpointId)
    .maybeSingle();
  if (!checkpoint) return "Migration checkpoint not found";
  if (checkpoint.status === "activated") return "Already activated";
  if (checkpoint.status === "rejected") return "This migration was rejected";
  if (checkpoint.status === "expired") return "This migration has expired";
  if (!checkpoint.designated_leader_user_id || !checkpoint.group_id) return "Designated leader has not registered and completed KYC yet";

  const { data: members } = await supabase
    .from("group_migration_members")
    .select("id, user_id, member_confirmed, dispute_flag, excluded")
    .eq("checkpoint_id", checkpointId);

  const active = (members ?? []).filter(m => !m.excluded);
  if (active.length === 0) return "No members remain in this migration";
  const disputed = active.filter(m => m.dispute_flag);
  if (disputed.length > 0) return `${disputed.length} member(s) have an unresolved dispute`;
  const unlinked = active.filter(m => !m.user_id);
  if (unlinked.length > 0) return `${unlinked.length} member(s) have not registered yet`;
  const unconfirmed = active.filter(m => !m.member_confirmed);
  if (unconfirmed.length > 0) return `${unconfirmed.length} member(s) have not confirmed their history yet`;

  // Everything above says "people have responded". This says the history they
  // confirmed is internally consistent and yields a complete schedule: counts,
  // positions, paid claims vs completed cycles, leader, confirmed membership.
  const facts = await loadActivationFacts(checkpointId);
  if (!facts) return "Migration checkpoint or its group not found";
  const planned = planMigrationActivation(facts);
  if (!planned.ok) return `The migration history is inconsistent: ${planned.problems.join("; ")}`;

  return null;
}

// Loads exactly what planMigrationActivation judges. Read-only.
async function loadActivationFacts(checkpointId: string): Promise<MigrationActivationFacts | null> {
  const { data: checkpoint } = await supabase
    .from("group_migration_checkpoints")
    .select("id, group_id, total_members, external_cycle_count_completed, designated_leader_user_id")
    .eq("id", checkpointId)
    .maybeSingle();
  if (!checkpoint || !checkpoint.group_id) return null;

  const [claimsRes, groupRes, membersRes] = await Promise.all([
    supabase.from("group_migration_members")
      .select("user_id, assigned_payout_position, claimed_payout_received, claimed_payout_cycle")
      .eq("checkpoint_id", checkpointId).eq("excluded", false),
    supabase.from("groups").select("total_cycles_planned").eq("id", checkpoint.group_id).maybeSingle(),
    supabase.from("group_members").select("user_id").eq("group_id", checkpoint.group_id).eq("status", "active"),
  ]);

  return {
    totalMembers: checkpoint.total_members,
    externalCyclesCompleted: checkpoint.external_cycle_count_completed,
    plannedCycles: groupRes.data?.total_cycles_planned ?? null,
    leaderUserId: checkpoint.designated_leader_user_id ?? null,
    claims: (claimsRes.data ?? []).map(c => ({
      userId: c.user_id ?? null,
      assignedPosition: c.assigned_payout_position,
      paid: c.claimed_payout_received === true,
      paidCycle: c.claimed_payout_cycle ?? null,
    })),
    activeMemberUserIds: (membersRes.data ?? []).map(m => m.user_id),
  };
}

// ── Scheduled job: expire stale checkpoints ───────────────────────────────────
// group_migration_checkpoints.expires_at has always been a real, populated
// column (DEFAULT now() + 14 days, set since the table was created) — this
// is the first code anywhere that ever reads it. Found during a Phase 9
// production-readiness sweep: the runbook promised auto-expiry that no code
// implemented. A single idempotent conditional UPDATE, same distributed-lock
// scheduled-job pattern every other job in scheduler.ts already uses — no
// new architecture. Only the two real, reachable, non-terminal statuses are
// eligible ('confirmed' is declared in the type but never set by any code,
// so excluding it is a documentation nicety, not a defect it could hit).
// 'activated'/'rejected'/'expired' are already terminal and correctly
// excluded by the WHERE clause. Touches only group_migration_checkpoints.status —
// never groups/group_members/group_cycles, never any ledger/transaction/account
// table, so a normal (non-migrated) group is structurally unreachable by this
// job, and an activated migrated group (status='activated') is excluded by
// the same WHERE clause that protects any other terminal state.
export async function expireStaleCheckpoints(): Promise<{ success: boolean; errors: string[]; expiredCount: number }> {
  const { data: expired, error } = await supabase
    .from("group_migration_checkpoints")
    .update({ status: "expired", updated_at: new Date().toISOString() })
    .in("status", ["draft", "pending_member_confirmation"])
    .lt("expires_at", new Date().toISOString())
    .select("id, name");

  if (error) {
    console.error("[MIGRATION] expireStaleCheckpoints failed:", error.message);
    return { success: false, errors: [error.message], expiredCount: 0 };
  }

  const expiredCount = expired?.length ?? 0;
  if (expiredCount > 0) {
    console.log(`[MIGRATION] expireStaleCheckpoints — expired ${expiredCount} stale checkpoint(s): ${expired!.map(c => c.name).join(", ")}`);
  }
  return { success: true, errors: [], expiredCount };
}

export async function getCheckpointDetail(checkpointId: string) {
  const [checkpointRes, membersRes] = await Promise.all([
    supabase.from("group_migration_checkpoints").select("*").eq("id", checkpointId).maybeSingle(),
    supabase.from("group_migration_members").select("*").eq("checkpoint_id", checkpointId).order("assigned_payout_position", { ascending: true }),
  ]);
  if (!checkpointRes.data) return null;
  return { checkpoint: checkpointRes.data, members: membersRes.data ?? [] };
}

export async function listCheckpoints(status?: CheckpointStatus) {
  let query = supabase.from("group_migration_checkpoints").select("id, name, status, total_members, external_cycle_count_completed, designated_leader_user_id, group_id, created_at").order("created_at", { ascending: false });
  if (status) query = query.eq("status", status);
  const { data } = await query;
  return data ?? [];
}

// ── Activation — the one-way step (Phase 3) ───────────────────────────────────
// Same generateCycleSchedule()/openCycle() calls, group_activated fan-out and
// triggerGroupHealth() baseline call POST /groups/:groupId/activate uses. The
// one difference is deliberate: the INITIAL migrated rotation follows the
// leader's agreed order (migrationActivationPlan.ts), it is not ranked. Trust
// ranking applies to later rotations. All validation happens before the first
// write, and an inconsistent checkpoint is refused, never repaired.
//
// Design simplification from docs/MIGRATION_STATE_MACHINE.md: the
// checkpoint's own status field is not separately advanced to 'confirmed'
// as a precondition here — checkpointBlockingReason() already re-derives
// full readiness (leader resolved, no disputes, everyone linked and
// confirmed) directly from live data every time it's called, which is the
// property that actually matters; gating on it directly, rather than a
// separate status flag that would need to be kept in sync with it, is
// simpler and cannot drift out of sync.
export async function activateMigration(checkpointId: string, actorAdminId: string): Promise<{ ok: true; groupId: string } | { ok: false; error: string }> {
  const blockingReason = await checkpointBlockingReason(checkpointId);
  if (blockingReason) return { ok: false, error: blockingReason };

  const { data: checkpoint } = await supabase
    .from("group_migration_checkpoints")
    .select("id, status, group_id, external_cycle_count_completed, total_members")
    .eq("id", checkpointId)
    .maybeSingle();
  if (!checkpoint || !checkpoint.group_id) return { ok: false, error: "Migration checkpoint or its group not found" };
  if (checkpoint.status === "activated") return { ok: false, error: "Already activated" };
  const groupId = checkpoint.group_id;

  const { data: group } = await supabase
    .from("groups")
    .select("id, name, status, contribution_frequency, total_cycles_planned")
    .eq("id", groupId)
    .maybeSingle();
  if (!group) return { ok: false, error: "Group not found" };
  if (group.status !== "forming") return { ok: false, error: `Group is already ${group.status} — cannot activate again` };

  // The whole decision is made BEFORE the first write: the same invariants
  // checkpointBlockingReason already enforced, re-read now so a change between
  // the two calls cannot slip through, plus the final schedule check below.
  const facts = await loadActivationFacts(checkpointId);
  if (!facts) return { ok: false, error: "Migration checkpoint or its group not found" };
  const planned = planMigrationActivation(facts);
  if (!planned.ok) return { ok: false, error: `The migration history is inconsistent: ${planned.problems.join("; ")}` };
  const { plan } = planned;

  const scheduleProblems = validateScheduleRecipients({
    totalCycles: plan.totalCycles,
    recipients: [
      ...plan.historical.map(h => ({ cycleNumber: h.cycleNumber, userId: h.userId })),
      ...plan.live.map(l => ({ cycleNumber: plan.firstLiveCycleNumber - 1 + l.position, userId: l.userId })),
    ],
    memberUserIds: facts.activeMemberUserIds,
  });
  if (scheduleProblems.length > 0) return { ok: false, error: `The payout schedule is not valid: ${scheduleProblems.join("; ")}` };

  const firstLiveCycleNumber = plan.firstLiveCycleNumber;
  const activatedAtDate = new Date();
  const activatedAt = activatedAtDate.toISOString();

  // Claim the activation. Only one caller can move the group forming -> active,
  // so a duplicate or concurrent activation stops here instead of writing a
  // second schedule.
  const { data: claimed, error: claimError } = await supabase
    .from("groups")
    .update({ status: "active", cycle_started_at: activatedAt, current_cycle: firstLiveCycleNumber })
    .eq("id", groupId)
    .eq("status", "forming")
    .select("id");
  if (claimError) return { ok: false, error: claimError.message };
  if (!claimed || claimed.length === 0) return { ok: false, error: "This group is already being activated" };

  // Undo of the claim above, used only if a later step fails: removes whatever
  // this attempt wrote and puts the group back to 'forming' so the next attempt
  // starts clean (refuses if money has somehow moved). A database-side single
  // transaction would make this unnecessary and is tracked as a hardening item.
  const rollback = async (message: string) => {
    try { await rollbackFailedActivation(groupId); }
    catch (err) { return { ok: false as const, error: `${message}. The group could not be reset automatically: ${(err as Error).message}` }; }
    return { ok: false as const, error: message };
  };

  // The leader's agreed order for the INITIAL rotation, written as the
  // operative schedule — never computed by ranking, and never read by trust or
  // behaviour (see lib/migrationTrustBoundary.ts). Members who were already paid
  // before Chiuba are recorded with their attested turn; payout_collected here
  // is leader-attested history, which the trust boundary excludes from scoring.
  for (const h of plan.historical) {
    const { error } = await supabase
      .from("group_members")
      .update({ payout_position: h.cycleNumber, payout_collected: true, payout_collected_at: activatedAt, position_assigned_at: activatedAt })
      .eq("group_id", groupId).eq("user_id", h.userId);
    if (error) return rollback(`Could not record a historical position: ${error.message}`);
  }
  for (const entry of plan.live) {
    const { error } = await supabase
      .from("group_members")
      .update({ payout_position: entry.absolutePosition, position_assigned_at: activatedAt, position_assigned_by: null })
      .eq("group_id", groupId).eq("user_id", entry.userId);
    if (error) return rollback(`Could not record a payout position: ${error.message}`);
  }

  // The designated leader gets the leader role (idempotent).
  if (facts.leaderUserId) {
    const { error } = await supabase.from("group_members").update({ role: "leader" }).eq("group_id", groupId).eq("user_id", facts.leaderUserId);
    if (error) return rollback(isLeadershipLimitError(error) ? LEADERSHIP_LIMIT_SUCCESSOR() : `Could not assign the leader role: ${error.message}`);
  }

  const totalCyclesPlanned = plan.totalCycles;
  try {
    await generateCycleSchedule({
      groupId,
      cycleStartedAt: activatedAtDate,
      frequency: group.contribution_frequency,
      totalCyclesPlanned,
      rankedOrder: plan.live.map(l => ({ userId: l.userId, position: l.position })),
      historicalAssignments: plan.historical,
      firstLiveCycleNumber,
      migrationCheckpointId: checkpointId,
    });
  } catch (err) {
    return rollback(`Could not write the payout schedule: ${(err as Error).message}`);
  }
  try { await openCycleOrThrow(groupId, firstLiveCycleNumber); }
  catch (err) { return rollback((err as Error).message); }

  const { error: checkpointError } = await supabase.from("group_migration_checkpoints").update({ status: "activated", activated_at: activatedAt, updated_at: activatedAt }).eq("id", checkpointId);
  if (checkpointError) return rollback(`Could not mark the migration activated: ${checkpointError.message}`);

  // Same GS-03 fan-out organic activation already does — a real event about
  // a real activation happening now, sent to every real, confirmed member.
  const { data: activeMembers } = await supabase.from("group_members").select("user_id").eq("group_id", groupId).eq("status", "active");
  for (const member of activeMembers ?? []) {
    await emitEvent({
      eventType: "group_activated",
      aggregateId: member.user_id,
      aggregateType: "user",
      payload: { groupId, groupName: group.name, activatedAt },
      initiatedBy: actorAdminId,
      source: "groups",
    }).catch(err => console.error("[EVENTS] group_activated (migration) failed:", (err as Error).message));
  }

  triggerGroupHealth(groupId).catch(err => console.error("[GROUP_HEALTH] migration activate trigger failed:", (err as Error).message));

  await auditBestEffort({ key: newAuditKey(), 
    actorId: actorAdminId, actionType: "migrate_group_activated",
    targetEntityType: "group_migration_checkpoint", targetEntityId: checkpointId,
    afterState: { groupId, firstLiveCycleNumber, totalCyclesPlanned },
  });

  return { ok: true, groupId };
}
