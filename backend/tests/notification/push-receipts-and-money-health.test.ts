import { describe, it, expect, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { processPushReceipts } from "../../src/lib/notificationQueue";
import { notificationProviders } from "../../src/lib/notificationProviders";
import { randomUUID } from "crypto";
import { runMoneyNotificationHealthCheck, SPIKE_THRESHOLD, MONEY_PIPELINE_ENTITY_ID } from "../../src/lib/notificationDeliveryHealth";
import { createTestUser } from "../helpers/testUser";
import { drainUntilProcessed, DAYTIME_WAT } from "../helpers/drainQueue";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

// A High-tier money notification (push -> sms), sent through the real queue
// with the provider seam mocked to return a real-looking Expo ticket per token.
async function sendMoneyPush(label: string, tokens: string[]) {
  const user = await createTestUser(label, { withDeviceToken: false, withPhone: true });
  for (const t of tokens) {
    await supabase.from("device_tokens").insert({ user_id: user.userId, token: t, platform: "android", active: true });
  }
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(DAYTIME_WAT);
  const push = vi.spyOn(notificationProviders, "sendPush").mockImplementation(async (p) => ({
    success: true, providerReference: `TICKET-${p.deviceToken}`, status: "sent", failedReason: null,
  }));
  const r = await generateNotification({
    userId: user.userId, canonicalEventId: "MM-01", occurrenceKey: `receipts-${tag}`, templateVariables: { amount: "1,000" },
  });
  if (r.outcome !== "generated") throw new Error("not generated");
  await drainUntilProcessed(r.deliveryIds[0]);
  vi.useRealTimers();
  push.mockRestore();
  // Production only polls a receipt once it is at least 15 minutes old (RECEIPT_MIN_AGE_MS).
  // These tests poll with a minimum age of 0, which compares the database's created_at with this
  // machine's clock. The database clock runs a second or more ahead, so a receipt created a
  // moment ago looked like it was in the future and was skipped, depending on how fast the test
  // ran. Model "old enough to poll" explicitly instead of racing two clocks.
  await db.from("notification_push_receipts").update({ created_at: new Date(Date.now() - 60_000).toISOString() }).eq("delivery_id", r.deliveryIds[0]);
  return { user, notificationId: r.notificationId, deliveryId: r.deliveryIds[0] };
}

const tok = (n: string) => `ExponentPushToken[zz-${n}-${Date.now()}${Math.floor(Math.random() * 1e6)}]`;

describe("R-2 push receipts — provider-level delivery truth", () => {
  it("records one pending ticket per device when Expo accepts a push, and 'sent' is not yet 'delivered'", async () => {
    const [a, b] = [tok("a"), tok("b")];
    const { deliveryId } = await sendMoneyPush("rcpt-record", [a, b]);

    const { data: tickets } = await db.from("notification_push_receipts").select("device_token, expo_ticket_id, status").eq("delivery_id", deliveryId);
    expect(tickets).toHaveLength(2);
    expect(tickets.every((t: { status: string }) => t.status === "pending")).toBe(true);
    expect(tickets.map((t: { expo_ticket_id: string }) => t.expo_ticket_id).sort()).toEqual([`TICKET-${a}`, `TICKET-${b}`].sort());

    const { data: d } = await supabase.from("notification_deliveries").select("status, delivered_at").eq("id", deliveryId).maybeSingle();
    expect(d?.status).toBe("sent");        // accepted by Expo — nothing more is claimed
    expect(d?.delivered_at).toBeNull();
  }, 180_000);

  it("mock-mode tickets are never recorded (nothing real to ask Expo about)", async () => {
    const user = await createTestUser("rcpt-mock", { withDeviceToken: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAYTIME_WAT);
    const r = await generateNotification({ userId: user.userId, canonicalEventId: "MM-01", occurrenceKey: `rcpt-mock-${Date.now()}`, templateVariables: { amount: "5" } });
    if (r.outcome !== "generated") throw new Error("not generated");
    await drainUntilProcessed(r.deliveryIds[0]); // PUSH_MOCK_MODE=true -> reference "PUSH-MOCK-..."
    const { count } = await db.from("notification_push_receipts").select("id", { count: "exact", head: true }).eq("delivery_id", r.deliveryIds[0]);
    expect(count).toBe(0);
  }, 180_000);

  it("a receipt 'ok' on any device marks the delivery delivered (provider-confirmed); a dead device's token is switched off", async () => {
    const [good, dead] = [tok("good"), tok("dead")];
    const { deliveryId } = await sendMoneyPush("rcpt-mixed", [good, dead]);

    vi.spyOn(notificationProviders, "getPushReceipts").mockImplementation(async (ids) => {
      const out: Record<string, { status: "ok" | "error"; error?: string; message?: string }> = {};
      for (const id of ids) {
        if (id === `TICKET-${good}`) out[id] = { status: "ok" };
        if (id === `TICKET-${dead}`) out[id] = { status: "error", error: "DeviceNotRegistered", message: "gone" };
      }
      return out;
    });
    const res = await processPushReceipts(500, 0);
    expect(res.ok).toBeGreaterThanOrEqual(1);
    expect(res.errored).toBeGreaterThanOrEqual(1);

    const { data: d } = await supabase.from("notification_deliveries").select("status, delivered_at").eq("id", deliveryId).maybeSingle();
    expect(d?.status).toBe("delivered");
    expect(d?.delivered_at).not.toBeNull();
    const { data: deadRow } = await supabase.from("device_tokens").select("active").eq("token", dead).maybeSingle();
    const { data: goodRow } = await supabase.from("device_tokens").select("active").eq("token", good).maybeSingle();
    expect(deadRow?.active).toBe(false);
    expect(goodRow?.active).toBe(true);
    const { data: rows } = await db.from("notification_push_receipts").select("status, error_code").eq("delivery_id", deliveryId);
    expect(rows.map((r: { status: string }) => r.status).sort()).toEqual(["error", "ok"]);
    expect(rows.find((r: { status: string }) => r.status === "error").error_code).toBe("DeviceNotRegistered");
  }, 180_000);

  it("when every device rejects the push, the delivery fails permanently and escalates to SMS", async () => {
    const only = tok("only");
    const { deliveryId, notificationId } = await sendMoneyPush("rcpt-allfail", [only]);

    vi.spyOn(notificationProviders, "getPushReceipts").mockImplementation(async (ids) =>
      Object.fromEntries(ids.filter((i) => i === `TICKET-${only}`).map((i) => [i, { status: "error" as const, error: "DeviceNotRegistered" }])));
    const res = await processPushReceipts(500, 0);
    expect(res.escalated).toBeGreaterThanOrEqual(1);

    const { data: d } = await supabase.from("notification_deliveries").select("status, failed_reason").eq("id", deliveryId).maybeSingle();
    expect(d?.status).toBe("failed");
    expect(d?.failed_reason).toMatch(/rejected by provider/);
    const { data: all } = await supabase.from("notification_deliveries").select("channel, channel_role").eq("notification_id", notificationId);
    expect(all?.some((x) => x.channel === "sms" && x.channel_role === "secondary")).toBe(true); // the next channel was queued
  }, 180_000);

  it("a ticket with no receipt yet stays pending; one older than Expo keeps receipts is expired and treated as failed", async () => {
    const only = tok("noreceipt");
    const { deliveryId } = await sendMoneyPush("rcpt-none", [only]);
    vi.spyOn(notificationProviders, "getPushReceipts").mockResolvedValue({});

    await processPushReceipts(500, 0);
    const { data: still } = await db.from("notification_push_receipts").select("status").eq("delivery_id", deliveryId);
    expect(still[0].status).toBe("pending");
    const { data: d1 } = await supabase.from("notification_deliveries").select("status").eq("id", deliveryId).maybeSingle();
    expect(d1?.status).toBe("sent");

    await db.from("notification_push_receipts").update({ created_at: new Date(Date.now() - 27 * 3600_000).toISOString() }).eq("delivery_id", deliveryId);
    await processPushReceipts(500, 0);
    const { data: gone } = await db.from("notification_push_receipts").select("status").eq("delivery_id", deliveryId);
    expect(gone[0].status).toBe("expired");
    const { data: d2 } = await supabase.from("notification_deliveries").select("status").eq("id", deliveryId).maybeSingle();
    expect(d2?.status).toBe("failed");
  }, 180_000);
});

describe("R-3 failed money notifications are visible to ops", () => {
  async function openAlertsFor(entityId: string, eventType = "money_notification_undelivered") {
    const { data } = await supabase.from("system_events_aggregated").select("id, severity, metadata, status")
      .eq("event_type", eventType).eq("entity_id", entityId).eq("status", "open");
    return data ?? [];
  }

  it("a High-tier money notification that runs out of channels raises exactly one open alert; a transient failure raises none", async () => {
    // Transient: first push attempt fails but a retry is scheduled -> nothing raised.
    const retry = await createTestUser("moneyhealth-transient", { withDeviceToken: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAYTIME_WAT);
    vi.spyOn(notificationProviders, "sendPush").mockResolvedValue({ success: false, providerReference: null, status: "failed", failedReason: "provider blip" });
    const t = await generateNotification({ userId: retry.userId, canonicalEventId: "MM-01", occurrenceKey: `mh-transient-${Date.now()}`, templateVariables: { amount: "5" } });
    if (t.outcome !== "generated") throw new Error("not generated");
    await drainUntilProcessed(t.deliveryIds[0]);
    expect(await openAlertsFor(t.notificationId)).toHaveLength(0);
    vi.restoreAllMocks(); vi.useRealTimers();

    // Permanent: no device token and no phone -> push has no target, SMS has no target.
    const stranded = await createTestUser("moneyhealth-stranded", { withDeviceToken: false, withPhone: false });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAYTIME_WAT);
    const r = await generateNotification({ userId: stranded.userId, canonicalEventId: "MM-01", occurrenceKey: `mh-stranded-${Date.now()}`, templateVariables: { amount: "5" } });
    if (r.outcome !== "generated") throw new Error("not generated");
    await drainUntilProcessed(r.deliveryIds[0]);
    // the escalated SMS delivery is a second row — drain it too
    const { data: all } = await supabase.from("notification_deliveries").select("id").eq("notification_id", r.notificationId);
    for (const d of all ?? []) await drainUntilProcessed(d.id);
    vi.useRealTimers();

    const alerts = await openAlertsFor(r.notificationId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe("medium");
    expect((alerts[0].metadata as { canonicalEventId: string }).canonicalEventId).toBe("MM-01");

    // the health job sees the same notification but never duplicates the alert
    const before = await openAlertsFor(r.notificationId);
    await runMoneyNotificationHealthCheck();
    expect(await openAlertsFor(r.notificationId)).toHaveLength(before.length);
  }, 240_000);

  it("the health job catches a money notification stuck unsent after 30 minutes, once", async () => {
    const user = await createTestUser("moneyhealth-stuck", { withDeviceToken: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAYTIME_WAT);
    const r = await generateNotification({ userId: user.userId, canonicalEventId: "MM-01", occurrenceKey: `mh-stuck-${Date.now()}`, templateVariables: { amount: "5" } });
    vi.useRealTimers();
    if (r.outcome !== "generated") throw new Error("not generated");
    // Nothing processes it (worker down); it ages past the threshold.
    await supabase.from("notifications").update({ created_at: new Date(Date.now() - 2 * 3600_000).toISOString() }).eq("id", r.notificationId);

    const first = await runMoneyNotificationHealthCheck();
    expect(first.success).toBe(true);
    const alerts = await openAlertsFor(r.notificationId);
    expect(alerts).toHaveLength(1);
    expect(JSON.stringify(alerts[0].metadata)).toMatch(/still queued/);
    await runMoneyNotificationHealthCheck();
    expect(await openAlertsFor(r.notificationId)).toHaveLength(1);
    // park the delivery so it can't be sent later by another test's queue pass
    await supabase.from("notification_deliveries").update({ status: "failed", failed_reason: "test cleanup", next_retry_at: null }).eq("notification_id", r.notificationId);
  }, 120_000);

  it("a burst of undelivered money notifications escalates to one high-severity systemic alert", async () => {
    // Clear any open spike alert so this test controls the state, then create the burst.
    await supabase.from("system_events_aggregated").update({ status: "resolved" }).eq("event_type", "money_notification_failure_spike").eq("status", "open");
    const ids: string[] = [];
    for (let i = 0; i < SPIKE_THRESHOLD; i++) {
      const id = randomUUID();
      ids.push(id);
      await supabase.from("system_events_aggregated").insert({
        event_type: "money_notification_undelivered", source_layer: 14, source_table: "notifications",
        entity_type: "notification", entity_id: id, severity: "medium", status: "open", metadata: { synthetic: true },
      });
    }
    await runMoneyNotificationHealthCheck();
    const spike = await openAlertsFor(MONEY_PIPELINE_ENTITY_ID, "money_notification_failure_spike");
    expect(spike).toHaveLength(1);
    expect(spike[0].severity).toBe("high");

    // leave no synthetic noise open on the ops dashboard
    await supabase.from("system_events_aggregated").update({ status: "resolved" }).in("entity_id", [...ids, MONEY_PIPELINE_ENTITY_ID]).eq("status", "open");
  }, 120_000);
});
