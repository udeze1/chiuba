import { describe, it, expect, beforeAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { createTestUser, type TestUser } from "../helpers/testUser";

// Notification Audit Phase 2 ("Needs Wiring") — 2026-07-29/30. Covers every
// newly-wired mapping case, plus a genuine bug found and fixed while wiring
// GS-09: contribution_paid_early/on_time/late/recovered (GS-04/05/06/08) and
// emergency_fund_credited/disbursed (GS-22/23) were emitted with
// aggregateType "group" but the mapping read userId straight from
// event.aggregate_id (the group's id) — the exact GS-01/GS-02 bug class
// already fixed elsewhere in this file, never caught for these. Every real
// occurrence would have failed the notifications.user_id FK silently.

describe("Phase 2 — RL-01 welcome message", () => {
  it("maps account_created to RL-01 with a resolved first name", async () => {
    const user = await createTestUser("phase2-rl01");
    const mapped = await mapEventToNotification({
      id: "zz-p2-rl01", event_type: "account_created", aggregate_id: user.userId,
      payload: { userId: user.userId }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-01");
    expect(mapped?.userId).toBe(user.userId);
    expect(mapped?.templateVariables.first_name).toBe("ZZ_TEST_FIXTURE"); // first word of "ZZ_TEST_FIXTURE (phase2-rl01)"
  });
});

describe("Phase 2 — SR-13 PIN changed", () => {
  it("maps pin_changed to SR-13", async () => {
    const user = await createTestUser("phase2-sr13");
    const mapped = await mapEventToNotification({
      id: "zz-p2-sr13", event_type: "pin_changed", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("SR-13");
    expect(mapped?.userId).toBe(user.userId);
  });

  it("generates a real SR-13 notification end-to-end", async () => {
    const user = await createTestUser("phase2-sr13-e2e");
    const result = await generateNotification({
      userId: user.userId, canonicalEventId: "SR-13",
      occurrenceKey: `sr13-e2e-${Date.now()}`, templateVariables: {},
    });
    expect(result.outcome).toBe("generated");
  });
});

describe("Phase 2 — IG-01 KYC submitted, IG-06 identity verification completed", () => {
  it("maps kyc_submitted to IG-01 and identity_verification_completed to IG-06", async () => {
    const user = await createTestUser("phase2-ig01-06");
    const submitted = await mapEventToNotification({
      id: "zz-p2-ig01", event_type: "kyc_submitted", aggregate_id: user.userId,
      payload: { type: "BVN" }, amount: null, initiated_by: null,
    });
    expect(submitted?.canonicalEventId).toBe("IG-01");

    const completed = await mapEventToNotification({
      id: "zz-p2-ig06", event_type: "identity_verification_completed", aggregate_id: user.userId,
      payload: { type: "BVN" }, amount: null, initiated_by: null,
    });
    expect(completed?.canonicalEventId).toBe("IG-06");
  });
});

describe("Phase 2 — GS-41/GS-42/IG-11 first-time milestones", () => {
  it("maps first_contribution_completed, first_payout_completed, first_savings_cycle_completed", async () => {
    const user = await createTestUser("phase2-firsts");

    const gs41 = await mapEventToNotification({
      id: "zz-p2-gs41", event_type: "first_contribution_completed", aggregate_id: user.userId,
      payload: { groupName: "Test Circle" }, amount: 5000, initiated_by: null,
    });
    expect(gs41?.canonicalEventId).toBe("GS-41");
    expect(gs41?.templateVariables.group_name).toBe("Test Circle");
    expect(gs41?.templateVariables.amount).toBe("5,000");

    const gs42 = await mapEventToNotification({
      id: "zz-p2-gs42", event_type: "first_payout_completed", aggregate_id: user.userId,
      payload: {}, amount: 20000, initiated_by: null,
    });
    expect(gs42?.canonicalEventId).toBe("GS-42");
    expect(gs42?.templateVariables.amount).toBe("20,000");

    const ig11 = await mapEventToNotification({
      id: "zz-p2-ig11", event_type: "first_savings_cycle_completed", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(ig11?.canonicalEventId).toBe("IG-11");
  });
});

describe("Phase 2 — GS-28/GS-31 fan-out to other members", () => {
  let contributor: TestUser;
  let newMember: TestUser;
  let observer: TestUser;

  beforeAll(async () => {
    contributor = await createTestUser("phase2-fanout-contrib");
    newMember = await createTestUser("phase2-fanout-newmember");
    observer = await createTestUser("phase2-fanout-observer");
  });

  it("maps group_member_contributed to GS-28 with the contributor's resolved name", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-gs28", event_type: "group_member_contributed", aggregate_id: observer.userId,
      payload: { groupName: "Test Circle", contributorUserId: contributor.userId }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-28");
    expect(mapped?.userId).toBe(observer.userId);
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
    expect(mapped?.templateVariables.member_name).toBeTruthy();
    expect(mapped?.templateVariables.member_name).not.toBe("Someone"); // resolved from a real profile, not the fallback
  });

  it("maps group_member_joined to GS-31 with the new member's resolved name", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-gs31", event_type: "group_member_joined", aggregate_id: observer.userId,
      payload: { groupName: "Test Circle", newMemberUserId: newMember.userId }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-31");
    expect(mapped?.templateVariables.member_name).toBeTruthy();
    expect(mapped?.templateVariables.member_name).not.toBe("Someone");
  });
});

describe("Phase 2 — GS-26 first-cycle reminder, and the GS-35/36/37 date/amount fix", () => {
  it("maps contribution_due with reminderType group_starting to GS-26 with group_name/date/amount", async () => {
    const user = await createTestUser("phase2-gs26");
    const mapped = await mapEventToNotification({
      id: "zz-p2-gs26", event_type: "contribution_due", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", reminderType: "group_starting", amount: 1000, date: "2026-08-01T00:00:00.000Z" },
      amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-26");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
    expect(mapped?.templateVariables.amount).toBe("1,000");
    expect(mapped?.templateVariables.date).not.toBe("");
  });

  it("real bug fix: GS-35/36/37 now carry a real date instead of an empty fallback", async () => {
    const user = await createTestUser("phase2-gs3537");
    const dueSoon = await mapEventToNotification({
      id: "zz-p2-gs35", event_type: "contribution_due", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", reminderType: "due_soon", amount: 2000, date: "2026-08-05T00:00:00.000Z" },
      amount: null, initiated_by: null,
    });
    expect(dueSoon?.canonicalEventId).toBe("GS-35");
    expect(dueSoon?.templateVariables.date).toBeTruthy();
    expect(dueSoon?.templateVariables.amount).toBe("2,000");

    const overdue = await mapEventToNotification({
      id: "zz-p2-gs36", event_type: "contribution_due", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", reminderType: "overdue_nudge", date: "2026-08-06T00:00:00.000Z" },
      amount: null, initiated_by: null,
    });
    expect(overdue?.canonicalEventId).toBe("GS-36");
    expect(overdue?.templateVariables.date).toBeTruthy();

    const grace = await mapEventToNotification({
      id: "zz-p2-gs37", event_type: "contribution_due", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", reminderType: "grace_period", date: "2026-08-07T00:00:00.000Z" },
      amount: null, initiated_by: null,
    });
    expect(grace?.canonicalEventId).toBe("GS-37");
    expect(grace?.templateVariables.date).toBeTruthy();
  });
});

describe("Phase 2 — MM-12 utility reversed (MM-27 deliberately left unwired)", () => {
  it("maps utility_reversed to MM-12 with the biller label", async () => {
    const user = await createTestUser("phase2-mm12");
    const mapped = await mapEventToNotification({
      id: "zz-p2-mm12", event_type: "utility_reversed", aggregate_id: user.userId,
      payload: { biller_name: "airtime" }, amount: 500, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("MM-12");
    expect(mapped?.templateVariables.biller_name).toBe("airtime");
    expect(mapped?.templateVariables.amount).toBe("500");
  });
});

describe("Phase 2 — GS-09 contribution failed, GS-12 payout failed, GS-13 pool insufficient", () => {
  let user: TestUser;
  let groupId: string;
  const groupName = `ZZ_TEST_GROUP_P2_${Date.now()}`;

  beforeAll(async () => {
    user = await createTestUser("phase2-failures");
    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: user.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);
    groupId = group.id;
  });

  it("maps contribution_failed to GS-09, resolving userId from payload.userId (not aggregate_id, which is the group)", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-gs09", event_type: "contribution_failed", aggregate_id: groupId, // group aggregate, same as GS-04/05/06/08
      payload: { userId: user.userId, groupName, date: "2026-08-01T00:00:00.000Z" }, amount: 1000, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-09");
    expect(mapped?.userId).toBe(user.userId); // NOT groupId
    expect(mapped?.templateVariables.group_name).toBe(groupName);
    expect(mapped?.templateVariables.amount).toBe("1,000");
  });

  it("returns null for contribution_failed rather than guessing when payload.userId is missing", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-gs09-null", event_type: "contribution_failed", aggregate_id: groupId,
      payload: { groupName }, amount: 1000, initiated_by: null,
    });
    expect(mapped).toBeNull();
  });

  it("maps payout_failed to GS-12 with the real recipient resolved from payload", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-gs12", event_type: "payout_failed", aggregate_id: groupId,
      payload: { groupId, recipientUserId: user.userId, reason: "Insufficient pool balance" }, amount: 15000, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-12");
    expect(mapped?.userId).toBe(user.userId);
    expect(mapped?.templateVariables.amount).toBe("15,000");
  });

  it("maps payout_pool_insufficient to GS-13 (one event per recipient — recipient and leader each get their own)", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-gs13", event_type: "payout_pool_insufficient", aggregate_id: user.userId, // per-recipient emit, aggregate_id already correct
      payload: { groupName }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-13");
    expect(mapped?.userId).toBe(user.userId);
    expect(mapped?.templateVariables.group_name).toBe(groupName);
  });
});

describe("Phase 2 — MM-23 chargeback opened", () => {
  it("maps chargeback_opened to MM-23 with the transaction description", async () => {
    const user = await createTestUser("phase2-mm23");
    const mapped = await mapEventToNotification({
      id: "zz-p2-mm23", event_type: "chargeback_opened", aggregate_id: user.userId,
      payload: { transactionDescription: "Double debit" }, amount: 5000, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("MM-23");
    expect(mapped?.templateVariables.transaction_description).toBe("Double debit");
  });
});

describe("Phase 2 — real bug fix regression: GS-04/05/06/08/22/23 userId resolution", () => {
  let user: TestUser;
  let groupId: string;
  const groupName = `ZZ_TEST_GROUP_P2FIX_${Date.now()}`;

  beforeAll(async () => {
    user = await createTestUser("phase2-fkfix");
    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: user.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);
    groupId = group.id;
  });

  it("resolves contribution_paid_early/on_time/late/recovered userId from payload.userId, not the group's aggregate_id", async () => {
    for (const [eventType, canonicalId] of [
      ["contribution_paid_early", "GS-04"], ["contribution_paid_on_time", "GS-05"],
      ["contribution_paid_late", "GS-06"], ["contribution_recovered", "GS-08"],
    ] as const) {
      const mapped = await mapEventToNotification({
        id: `zz-p2-fix-${eventType}`, event_type: eventType, aggregate_id: groupId,
        payload: { userId: user.userId, groupName }, amount: 1000, initiated_by: null,
      });
      expect(mapped?.canonicalEventId).toBe(canonicalId);
      expect(mapped?.userId).toBe(user.userId); // NOT groupId — this is the bug that was fixed
      expect(mapped?.templateVariables.group_name).toBe(groupName); // camelCase payload field now actually read
    }
  });

  it("resolves emergency_fund_credited userId from payload.userId, not the group's aggregate_id", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-fix-efc", event_type: "emergency_fund_credited", aggregate_id: groupId,
      payload: { userId: user.userId }, amount: 30, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-22");
    expect(mapped?.userId).toBe(user.userId);
  });

  it("resolves emergency_fund_disbursed userId from payload.recipientUserId, not the group's aggregate_id", async () => {
    const mapped = await mapEventToNotification({
      id: "zz-p2-fix-efd", event_type: "emergency_fund_disbursed", aggregate_id: groupId,
      payload: { recipientUserId: user.userId }, amount: 500, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-23");
    expect(mapped?.userId).toBe(user.userId);
  });
});
