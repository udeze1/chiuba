import { describe, it, expect } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { processPendingEvents as processPendingEventsOnce } from "../../src/lib/eventProcessor";

// The real processor takes the OLDEST `limit` pending events per call (strict FIFO), so on a shared database that already holds older pending events a single call never reaches the event this test just
// created (found 2026-11-12 in the marked full regression; the same class as roadmap-phase1). The subject here is what the real linkMember()/resolveDispute() events become, not the queue depth, so keep calling
// the REAL processor until it reports nothing left, and return the summed result so the assertions below are unchanged. No event is deleted or skipped.
async function processPendingEvents(limit = 100): ReturnType<typeof processPendingEventsOnce> {
  const total = { processed: 0, failed: 0, skipped: 0, notificationsGenerated: 0, notificationsSuppressed: 0 };
  for (let i = 0; i < 100; i++) {
    const r = await processPendingEventsOnce(limit);
    total.processed += r.processed; total.failed += r.failed; total.skipped += r.skipped; total.notificationsGenerated += r.notificationsGenerated; total.notificationsSuppressed += r.notificationsSuppressed;
    if (r.processed + r.failed + r.skipped === 0) return total;
  }
  throw new Error("pending-event backlog did not drain within 100 batches");
}
import {
  createCheckpoint, addMemberClaim, submitForConfirmation, resolveLeader,
  linkMember, disputeOwnClaim, resolveDispute,
} from "../../src/lib/groupMigration";

// Existing-Group Migration — Phase 6 notification tests. Two layers:
// 1. Direct mapping-layer unit tests for GS-49/50, matching the exact
//    established pattern in tests/notification/event-mapping.test.ts.
// 2. A real, live, end-to-end test: real linkMember()/resolveDispute()
//    calls -> real pending `events` rows -> the real processPendingEvents()
//    (the same function the scheduled job calls in production) -> real
//    `notifications` rows with correctly rendered copy. Not mocked at any
//    layer.

describe("Existing-Group Migration — notifications (Phase 6)", () => {
  it("GS-49: mapEventToNotification resolves migration_confirmation_requested directly to the aggregate user", async () => {
    const userId = uuidv4();
    const mapped = await mapEventToNotification({
      id: "zz-test-event-id-gs49",
      event_type: "migration_confirmation_requested",
      aggregate_id: userId,
      payload: { checkpointId: "zz-test-checkpoint", groupId: "zz-test-group", groupName: "ZZ_TEST_MAPPING_GROUP" },
      amount: null,
      initiated_by: null,
    });
    expect(mapped).not.toBeNull();
    expect(mapped?.userId).toBe(userId);
    expect(mapped?.canonicalEventId).toBe("GS-49");
    expect(mapped?.templateVariables.group_name).toBe("ZZ_TEST_MAPPING_GROUP");
  });

  it("GS-50: mapEventToNotification resolves migration_dispute_resolved directly to the aggregate user", async () => {
    const userId = uuidv4();
    const mapped = await mapEventToNotification({
      id: "zz-test-event-id-gs50",
      event_type: "migration_dispute_resolved",
      aggregate_id: userId,
      payload: { checkpointId: "zz-test-checkpoint", action: "clear", groupName: "ZZ_TEST_MAPPING_GROUP" },
      amount: null,
      initiated_by: null,
    });
    expect(mapped).not.toBeNull();
    expect(mapped?.userId).toBe(userId);
    expect(mapped?.canonicalEventId).toBe("GS-50");
  });

  it("generateNotification renders real GS-49/GS-50 copy with the group_name substituted", async () => {
    const user = await createTestUser(`migration-notif-render-${Date.now()}`);

    const gs49 = await generateNotification({
      userId: user.userId, canonicalEventId: "GS-49",
      occurrenceKey: `gs49-e2e-${Date.now()}`,
      templateVariables: { group_name: "ZZ_TEST_RENDER_GROUP" },
    });
    expect(gs49.outcome).toBe("generated");
    if (gs49.outcome === "generated") {
      const { data: row } = await supabase.from("notifications").select("rendered_copy, category, priority").eq("id", gs49.notificationId).maybeSingle();
      expect(row?.rendered_copy).toContain("ZZ_TEST_RENDER_GROUP");
      expect(row?.category).toBe("group_activity");
      expect(row?.priority).toBe("normal");
    }

    const gs50 = await generateNotification({
      userId: user.userId, canonicalEventId: "GS-50",
      occurrenceKey: `gs50-e2e-${Date.now()}`,
      templateVariables: { group_name: "ZZ_TEST_RENDER_GROUP" },
    });
    expect(gs50.outcome).toBe("generated");
    if (gs50.outcome === "generated") {
      const { data: row } = await supabase.from("notifications").select("rendered_copy").eq("id", gs50.notificationId).maybeSingle();
      expect(row?.rendered_copy).toContain("ZZ_TEST_RENDER_GROUP");
    }
  });

  it("real linkMember()/resolveDispute() calls produce real pending events that the real event processor turns into real notifications", async () => {
    const leader = await createTestUser(`migration-notif-e2e-leader-${Date.now()}`);
    const member = await createTestUser(`migration-notif-e2e-member-${Date.now()}`);
    await Promise.all([
      supabase.from("profiles").update({ kyc_status: "tier1_verified", kyc_tier: 1 }).eq("user_id", leader.userId),
      supabase.from("profiles").update({ kyc_status: "tier1_verified", kyc_tier: 1 }).eq("user_id", member.userId),
      supabase.from("kyc_profiles").upsert({ user_id: leader.userId, kyc_tier: 1, kyc_status: "tier1_verified" }, { onConflict: "user_id" }),
      supabase.from("kyc_profiles").upsert({ user_id: member.userId, kyc_tier: 1, kyc_status: "tier1_verified" }, { onConflict: "user_id" }),
    ]);

    const cp = await createCheckpoint({
      initiatedByAdminId: leader.userId, idempotencyKey: `notif-e2e-${uuidv4()}`,
      name: `ZZ_TEST_NOTIF_E2E_GROUP_${Date.now()}`, contributionAmount: 50000,
      contributionFrequency: "monthly", totalMembers: 5, externalCycleCountCompleted: 0,
    });
    expect(cp.ok).toBe(true);
    if (!cp.ok) return;

    const leaderClaim = await addMemberClaim({ checkpointId: cp.checkpointId, actorAdminId: leader.userId, phone: leader.phone, assignedPayoutPosition: 1 });
    const memberClaim = await addMemberClaim({ checkpointId: cp.checkpointId, actorAdminId: leader.userId, phone: member.phone, assignedPayoutPosition: 2 });
    expect(leaderClaim.ok).toBe(true);
    expect(memberClaim.ok).toBe(true);
    if (!leaderClaim.ok || !memberClaim.ok) return;

    await submitForConfirmation(cp.checkpointId, leader.userId);
    const leaderResolved = await resolveLeader(cp.checkpointId, leader.userId, leader.userId);
    expect(leaderResolved.ok).toBe(true);
    if (!leaderResolved.ok) return;

    // Real call — this is the actual code path under test, not a synthetic event.
    const linkResult = await linkMember(cp.checkpointId, memberClaim.memberId, member.userId, leader.userId);
    expect(linkResult.ok).toBe(true);

    // Confirm the real, pending events row exists before processing it —
    // proves emitEvent() itself fired correctly from linkMember(), not just
    // that "no error was thrown."
    // Same fire-and-forget reasoning as the dispute-resolution assertion
    // below — poll briefly rather than assume synchronous consistency.
    type PendingEventRow = { id: string; event_type: string; aggregate_id: string; status: string; payload: Record<string, unknown> | null };
    let pendingEvent: PendingEventRow | null = null;
    for (let attempt = 0; attempt < 10 && !pendingEvent; attempt++) {
      const { data } = await supabase
        .from("events")
        .select("id, event_type, aggregate_id, status, payload")
        .eq("event_type", "migration_confirmation_requested")
        .eq("aggregate_id", member.userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      pendingEvent = data;
      if (!pendingEvent) await new Promise(r => setTimeout(r, 300));
    }
    expect(pendingEvent).not.toBeNull();
    expect(pendingEvent?.status).toBe("pending");
    expect((pendingEvent?.payload as Record<string, unknown>)?.checkpointId).toBe(cp.checkpointId);

    // Run the exact same processor the scheduled job runs in production.
    const processResult = await processPendingEvents(200);
    expect(processResult.processed).toBeGreaterThan(0);

    const { data: eventAfter } = await supabase.from("events").select("status").eq("id", pendingEvent!.id).maybeSingle();
    expect(eventAfter?.status).toBe("processed");

    const { data: notification } = await supabase
      .from("notifications")
      .select("rendered_copy, event_type, user_id")
      .eq("user_id", member.userId)
      .eq("event_type", "GS-49")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    expect(notification).not.toBeNull();
    expect(notification?.rendered_copy).toContain("Open the app");

    // Now the dispute-resolution path, same real end-to-end proof.
    await disputeOwnClaim(member.userId, cp.checkpointId, "test dispute for notification verification");
    const detail = await import("../../src/lib/groupMigration").then(m => m.getCheckpointDetail(cp.checkpointId));
    const disputedClaim = detail?.members.find(m => m.user_id === member.userId);
    expect(disputedClaim?.dispute_flag).toBe(true);

    const resolveResult = await resolveDispute(cp.checkpointId, disputedClaim!.id, "clear", leader.userId);
    expect(resolveResult.ok).toBe(true);

    // emitEvent() inside resolveDispute() is deliberately fire-and-forget
    // (never awaited by production code, matching every other notification
    // call site in this codebase — a notification write must never block
    // the real state change it's reporting on, which has already committed
    // by the time resolveDispute() returns). A test asserting on it must
    // therefore poll briefly rather than assume synchronous consistency.
    let pendingDisputeEvent: { id: string; status: string } | null = null;
    for (let attempt = 0; attempt < 10 && !pendingDisputeEvent; attempt++) {
      const { data } = await supabase
        .from("events").select("id, status")
        .eq("event_type", "migration_dispute_resolved").eq("aggregate_id", member.userId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      pendingDisputeEvent = data;
      if (!pendingDisputeEvent) await new Promise(r => setTimeout(r, 300));
    }
    expect(pendingDisputeEvent).not.toBeNull();

    await processPendingEvents(200);

    const { data: disputeNotification } = await supabase
      .from("notifications").select("rendered_copy, event_type")
      .eq("user_id", member.userId).eq("event_type", "GS-50")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    expect(disputeNotification).not.toBeNull();
    expect(disputeNotification?.rendered_copy).toContain("reviewed");
  }, 120000);
});
