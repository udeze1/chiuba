import { describe, it, expect, beforeAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { mapEventToNotification, safeStatusWord } from "../../src/lib/notificationEventMapping";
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
