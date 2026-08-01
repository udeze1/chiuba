import { describe, it, expect, beforeAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { mapEventToNotification, safeStatusWord } from "../../src/lib/notificationEventMapping";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { createTestUser, type TestUser } from "../helpers/testUser";

// Covers the two real fixes made in this pass to the raw-event → canonical
// mapping layer:
//  1. payout_completed/failed/rejected/requested are group-aggregate events
//     (aggregate_id is the GROUP's id) — the original mapping passed
//     aggregate_id straight through as the notification's userId, which
//     would fail the notifications.user_id FK on every real payout.
//  2. utility_confirmed now disambiguates airtime/data/bill via
//     payload.utilityType, verified against utilities.ts's real call sites.
describe("Event mapping — payout aggregate fix and utility disambiguation", () => {
  let recipient: TestUser;
  let groupId: string;
  const groupName = `ZZ_TEST_GROUP_${Date.now()}`;

  beforeAll(async () => {
    recipient = await createTestUser("mapping-payout");

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName,
        created_by: recipient.userId,
        contribution_amount: 1000,
        contribution_frequency: "weekly",
        start_date: new Date().toISOString().slice(0, 10),
      })
      .select("id")
      .single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);
    groupId = group.id;
  });

  it("resolves the real recipient (not the group) as userId for payout_completed, and a real group name", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-event-id",
      event_type: "payout_completed",
      aggregate_id: groupId, // this is what a real payout_completed event's aggregate_id looks like — the group, not the user
      payload: { groupId, recipientUserId: recipient.userId },
      amount: 5000,
      initiated_by: null,
    });

    expect(mapped).not.toBeNull();
    expect(mapped?.userId).toBe(recipient.userId); // NOT groupId
    expect(mapped?.canonicalEventId).toBe("GS-11");
    expect(mapped?.templateVariables.group_name).toBe(groupName);
    expect(mapped?.templateVariables.amount).toBe("5,000");
  });

  it("returns null (safe no-op) rather than guessing when recipientUserId is missing from the payload", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-event-id-2",
      event_type: "payout_completed",
      aggregate_id: groupId,
      payload: { groupId }, // no recipientUserId
      amount: 5000,
      initiated_by: null,
    });
    expect(mapped).toBeNull();
  });

  it("maps utility_confirmed to the right one of MM-09/10/11 based on payload.utilityType", async () => {
    const airtime = await mapEventToNotification({
      id: "zz-test-airtime",
      event_type: "utility_confirmed",
      aggregate_id: recipient.userId,
      payload: { utilityType: "airtime", phone: "08012345678" },
      amount: 500,
      initiated_by: null,
    });
    expect(airtime?.canonicalEventId).toBe("MM-09");
    expect(airtime?.userId).toBe(recipient.userId);

    const data = await mapEventToNotification({
      id: "zz-test-data",
      event_type: "utility_confirmed",
      aggregate_id: recipient.userId,
      payload: { utilityType: "data", phone: "08012345678", planName: "1GB Daily" },
      amount: 300,
      initiated_by: null,
    });
    expect(data?.canonicalEventId).toBe("MM-10");
    expect(data?.templateVariables.data_plan).toBe("1GB Daily");

    const bill = await mapEventToNotification({
      id: "zz-test-bill",
      event_type: "utility_confirmed",
      aggregate_id: recipient.userId,
      payload: { utilityType: "bill", billType: "electricity" },
      amount: 2000,
      initiated_by: null,
    });
    expect(bill?.canonicalEventId).toBe("MM-11");
    expect(bill?.templateVariables.biller_name).toBe("electricity");
  });
});

// Covers the Emotional Communication Layer follow-up fixes (2026-07-10):
// IG-03 now carries a real rejection reason instead of shipping a copy stub,
// and safeStatusWord() guards GS-40/SC-04 against ever leaking a raw
// internal status value into user-facing copy.
describe("Event mapping — KYC rejection reason and status-word safety check", () => {
  it("maps kyc_rejected to IG-03 with the real reason from the payload", async () => {
    const user = await createTestUser("mapping-kyc-reject");

    const mapped = await mapEventToNotification({
      id: "zz-test-kyc-reject",
      event_type: "kyc_rejected",
      aggregate_id: user.userId,
      payload: { reason: "the ID photo was blurry" },
      amount: null,
      initiated_by: null,
    });

    expect(mapped?.canonicalEventId).toBe("IG-03");
    expect(mapped?.userId).toBe(user.userId);
    expect(mapped?.templateVariables.reason).toBe("the ID photo was blurry");
  });

  it("falls back to a safe generic reason rather than an empty one when the payload is missing it", async () => {
    const user = await createTestUser("mapping-kyc-reject-fallback");

    const mapped = await mapEventToNotification({
      id: "zz-test-kyc-reject-fallback",
      event_type: "kyc_rejected",
      aggregate_id: user.userId,
      payload: {},
      amount: null,
      initiated_by: null,
    });

    expect(mapped?.templateVariables.reason).toBeTruthy();
    expect(mapped?.templateVariables.reason).not.toBe("");
  });

  it("normalizes known status words and falls back safely for anything unrecognized", () => {
    expect(safeStatusWord("approved")).toBe("approved");
    expect(safeStatusWord("REJECTED")).toBe("declined");
    expect(safeStatusWord("in_progress")).toBe("in progress");
    expect(safeStatusWord("  Resolved  ")).toBe("resolved");
    // The exact case this exists to prevent: a raw internal enum value must
    // never pass through unchanged into user-facing copy.
    expect(safeStatusWord("pending_customer_response")).toBe("updated");
    expect(safeStatusWord("")).toBe("updated");
  });
});

// Covers the 3 "quick win" events wired 2026-07-11 — real business logic that
// already ran in production (group activation, group health scoring,
// lifetime streak computation) but never had an event type to emit through.
describe("Event mapping — group_activated, group_health_degraded, streak_milestone", () => {
  let member: TestUser;
  let groupId: string;
  const groupName = `ZZ_TEST_GROUP_QUICKWIN_${Date.now()}`;

  beforeAll(async () => {
    member = await createTestUser("mapping-quickwin");

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName,
        created_by: member.userId,
        contribution_amount: 1000,
        contribution_frequency: "weekly",
        start_date: new Date().toISOString().slice(0, 10),
      })
      .select("id")
      .single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);
    groupId = group.id;
  });

  it("maps group_activated to GS-03 with the real group name and a formatted date, one event per member", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-group-activated",
      event_type: "group_activated",
      aggregate_id: member.userId, // emitted per-member — aggregate_id IS the recipient already
      payload: { groupId, groupName, activatedAt: "2026-07-11T00:00:00.000Z" },
      amount: null,
      initiated_by: null,
    });

    expect(mapped?.canonicalEventId).toBe("GS-03");
    expect(mapped?.userId).toBe(member.userId);
    expect(mapped?.templateVariables.group_name).toBe(groupName);
    expect(mapped?.templateVariables.date).toBe("11 Jul");
  });

  it("maps group_health_degraded to GS-14 targeting the leader (aggregate_id is already the leader)", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-group-health",
      event_type: "group_health_degraded",
      aggregate_id: member.userId,
      payload: { groupId, groupName, healthScore: 28, band: "unhealthy" },
      amount: null,
      initiated_by: null,
    });

    expect(mapped?.canonicalEventId).toBe("GS-14");
    expect(mapped?.userId).toBe(member.userId);
    expect(mapped?.templateVariables.group_name).toBe(groupName);
  });

  it("maps streak_milestone to IG-10 with the real streak count", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-streak",
      event_type: "streak_milestone",
      aggregate_id: member.userId,
      payload: { count: 10 },
      amount: null,
      initiated_by: null,
    });

    expect(mapped?.canonicalEventId).toBe("IG-10");
    expect(mapped?.userId).toBe(member.userId);
    expect(mapped?.templateVariables.count).toBe("10");
  });
});

// Covers the 11 "Type 3" events wired 2026-07-13 — real business logic
// (admin freeze/unfreeze, trust scoring, support tickets) that already ran
// in production but never had an event type to emit through.
describe("Event mapping — group/account freeze, trust band, support tickets", () => {
  let user: TestUser;
  let agent: TestUser;

  beforeAll(async () => {
    user = await createTestUser("mapping-type3");
    agent = await createTestUser("mapping-type3-agent");
  });

  it("maps group_frozen and group_unfrozen to GS-17/GS-18 (aggregate_id already the recipient)", async () => {
    const frozen = await mapEventToNotification({
      id: "zz-test-group-frozen", event_type: "group_frozen", aggregate_id: user.userId,
      payload: { groupId: "zz-group", groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(frozen?.canonicalEventId).toBe("GS-17");
    expect(frozen?.templateVariables.group_name).toBe("Test Circle");

    const unfrozen = await mapEventToNotification({
      id: "zz-test-group-unfrozen", event_type: "group_unfrozen", aggregate_id: user.userId,
      payload: { groupId: "zz-group", groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(unfrozen?.canonicalEventId).toBe("GS-18");
  });

  it("maps account_frozen, account_unfrozen, and fraud_flag_resolved to SR-05/06/07", async () => {
    const frozen = await mapEventToNotification({
      id: "zz-test-account-frozen", event_type: "account_frozen", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(frozen?.canonicalEventId).toBe("SR-05");
    expect(frozen?.userId).toBe(user.userId);

    const unfrozen = await mapEventToNotification({
      id: "zz-test-account-unfrozen", event_type: "account_unfrozen", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(unfrozen?.canonicalEventId).toBe("SR-06");

    const fraudResolved = await mapEventToNotification({
      id: "zz-test-fraud-resolved", event_type: "fraud_flag_resolved", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(fraudResolved?.canonicalEventId).toBe("SR-07");
  });

  it("maps trust_band_changed to IG-08 with the real band name", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-trust-band", event_type: "trust_band_changed", aggregate_id: user.userId,
      payload: { band: "Trusted" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("IG-08");
    expect(mapped?.templateVariables.band).toBe("Trusted");
  });

  it("maps trust_score_declining to IG-09", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-trust-declining", event_type: "trust_score_declining", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("IG-09");
  });

  it("maps support_ticket_created to SC-01 with the human ticket reference", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-ticket-created", event_type: "support_ticket_created", aggregate_id: user.userId,
      payload: { ticketRef: "TK-2026-A1B2C3" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("SC-01");
    expect(mapped?.templateVariables.ticket_id).toBe("TK-2026-A1B2C3");
  });

  it("maps support_ticket_replied to SC-02 with the real agent name resolved from initiated_by", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-ticket-replied", event_type: "support_ticket_replied", aggregate_id: user.userId,
      payload: { ticketRef: "TK-2026-A1B2C3" }, amount: null, initiated_by: agent.userId,
    });
    expect(mapped?.canonicalEventId).toBe("SC-02");
    expect(mapped?.templateVariables.ticket_id).toBe("TK-2026-A1B2C3");
    // agent_name resolves via getAccountHolderName(initiated_by) — just confirm it's populated, not "Someone"
    expect(mapped?.templateVariables.agent_name).toBeTruthy();
  });

  it("maps support_ticket_status_updated to SC-04 with the status normalized through safeStatusWord", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-ticket-status", event_type: "support_ticket_status_updated", aggregate_id: user.userId,
      payload: { ticketRef: "TK-2026-A1B2C3", status: "in_progress" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("SC-04");
    expect(mapped?.templateVariables.status).toBe("in progress"); // normalized, not the raw "in_progress"
  });

  it("maps support_ticket_resolved to SC-05", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-ticket-resolved", event_type: "support_ticket_resolved", aggregate_id: user.userId,
      payload: { ticketRef: "TK-2026-A1B2C3" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("SC-05");
    expect(mapped?.templateVariables.ticket_id).toBe("TK-2026-A1B2C3");
  });
});

describe("Event mapping — group management (leave/invite/removal/leadership/dissolve)", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser("mapping-group-mgmt");
  });

  // Regression test for the real bug found while building this: group_created
  // and group_joined are emitted with aggregateType "group" (aggregate_id =
  // the group's id), so the mapping must resolve the recipient from the
  // payload (createdBy / userId), not from aggregate_id directly.
  it("resolves group_created's real recipient from payload.createdBy, not the group's aggregate_id", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-group-created", event_type: "group_created", aggregate_id: "zz-group-id",
      payload: { groupId: "zz-group-id", name: "Test Circle", createdBy: user.userId }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-01");
    expect(mapped?.userId).toBe(user.userId);
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("resolves group_joined's real recipient from payload.userId, not the group's aggregate_id", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-group-joined", event_type: "group_joined", aggregate_id: "zz-group-id",
      payload: { groupId: "zz-group-id", userId: user.userId, groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-02");
    expect(mapped?.userId).toBe(user.userId);
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("maps group_left and member_removed to GS-15 (aggregate_id already the recipient)", async () => {
    const left = await mapEventToNotification({
      id: "zz-test-group-left", event_type: "group_left", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(left?.canonicalEventId).toBe("GS-15");
    expect(left?.templateVariables.group_name).toBe("Test Circle");

    const removed = await mapEventToNotification({
      id: "zz-test-member-removed", event_type: "member_removed", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(removed?.canonicalEventId).toBe("GS-15");
  });

  it("maps member_invited to GS-25", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-member-invited", event_type: "member_invited", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-25");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("maps group_leadership_changed to GS-32", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-leadership-changed", event_type: "group_leadership_changed", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle", newLeaderUserId: "zz-new-leader" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-32");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("maps group_dissolved to GS-16", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-group-dissolved", event_type: "group_dissolved", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-16");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });
});

// Regression coverage for the Notification Audit's GS-43 finding (2026-07-29):
// group_milestone_earned was genuinely emitted (groupCycles.ts's
// awardMilestone(), called from payoutEngine.ts and groups.ts) and had a real
// mapping case, but NOTIFICATION_TEMPLATES had no "GS-43" entry at all —
// generateNotification("GS-43", ...) would have thrown the first time a real
// user crossed a streak/completion threshold. Covers both layers: the mapping
// humanizes the raw milestone_type slug (never leak "contribution_streak_5"
// or similar straight into user-facing copy, same principle as
// safeStatusWord()), and the decision engine proves the full path — registry
// lookup, template lookup, and rendering — no longer throws.
describe("Event mapping — group_milestone_earned (GS-43)", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser("mapping-milestone");
  });

  it("maps group_milestone_earned to GS-43 and humanizes a contribution-streak slug", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-milestone-streak", event_type: "group_milestone_earned", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle", milestoneType: "contribution_streak_5" },
      amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-43");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
    expect(mapped?.templateVariables.milestone).toBe("a 5-contribution streak");
  });

  it("humanizes group_completed and perfect_record the same way", async () => {
    const completed = await mapEventToNotification({
      id: "zz-test-milestone-completed", event_type: "group_milestone_earned", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle", milestoneType: "group_completed" },
      amount: null, initiated_by: null,
    });
    expect(completed?.templateVariables.milestone).toBe("completing this group's full cycle");

    const perfect = await mapEventToNotification({
      id: "zz-test-milestone-perfect", event_type: "group_milestone_earned", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle", milestoneType: "perfect_record" },
      amount: null, initiated_by: null,
    });
    expect(perfect?.templateVariables.milestone).toBe("a perfect contribution record");
  });

  it("never leaks an unrecognized raw milestone slug into user-facing copy", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-test-milestone-unknown", event_type: "group_milestone_earned", aggregate_id: user.userId,
      payload: { groupId: "zz-group-id", groupName: "Test Circle", milestoneType: "some_future_badge_type" },
      amount: null, initiated_by: null,
    });
    expect(mapped?.templateVariables.milestone).toBe("a new milestone");
  });

  it("generates a real GS-43 notification end-to-end without throwing — the exact path that was broken", async () => {
    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "GS-43",
      occurrenceKey: `gs43-e2e-${Date.now()}`,
      templateVariables: { group_name: "Test Circle", milestone: "a 5-contribution streak" },
    });

    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: row } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("id", result.notificationId)
      .maybeSingle();

    expect(row?.rendered_copy).toBe("New badge in Test Circle: a 5-contribution streak. Keep it up.");
  });
});
